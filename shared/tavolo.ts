// Burraco in tre e in quattro. Le regole di combinazioni, chiusura e punti sono quelle di engine.ts;
// qui cambiano i posti a tavola e le squadre, che nel gioco con alleanza nascono durante la mano.
import { isWild, sumPoints, type Card } from './cards';
import type { ClientMsg, ServerMsg } from './protocol';
import { arrange, discardProblem, extend, finishProblem, grade, modeLabel, parseOptions, RuleError, type GameEvent, type Match, type Meld, type Mode, type Move, type Options, type Rng } from './engine';

/** solo: in tre, ognuno per sé. ally: in tre, chi prende il pozzetto da 18 gioca contro gli altri due. pairs: in quattro, a coppie. */
export type Kind = 'solo' | 'ally' | 'pairs';
export interface TableOptions extends Options {
  kind: Kind;
  /** Solo con alleanza e a punti: nel finale si gioca tutti contro tutti. */
  finale?: boolean;
}
export const SEATS: Record<Kind, number> = { solo: 3, ally: 3, pairs: 4 };
/** Nei codici ufficiali il finale comincia a 1500 su 2005. */
export const FINALE_GAP = 505;
export const FINALE_MIN = 1005;

export interface TableHand {
  stock: Card[];
  pile: Card[];
  /** Si prendono dall'ultimo: nell'alleanza quello da 18 è il primo a uscire. */
  pozzetti: Card[][];
  hands: Card[][];
  /** Squadra di ogni posto: chi ha lo stesso numero gioca insieme. */
  side: number[];
  /** Combinazioni e pozzetto preso, per squadra. */
  melds: Meld[][];
  took: boolean[];
  /** Mano con alleanza: chi ha preso il pozzetto da 18, -1 se nessuno. Assente se in questa mano non ci si allea. */
  alone?: number;
  turn: number;
  phase: 'draw' | 'play';
  forbidden: Card | null;
  drawn: Card[];
  nextMeld: number;
  laid: Card[];
  base: Meld[];
}
export interface SideResult {
  seats: number[];
  cards: number; puro: number; semipuro: number; sporco: number;
  close: number; pozzetto: number; left: number; total: number;
  /** Punti segnati da ciascuno: la metà nell'alleanza, tutto negli altri casi. */
  each: number;
}
export interface TableResult { closer: number | null; sides: SideResult[] }
export type TableEvent = Omit<GameEvent, 'seat'> & { seat: number;
  /** Con questa mossa è nata l'alleanza contro chi l'ha fatta. */
  ally?: boolean };
export interface TableMatch {
  options: TableOptions;
  names: (string | null)[];
  status: Match['status'];
  /** Per posto: in coppia i due compagni hanno lo stesso punteggio. */
  scores: number[];
  history: TableResult[];
  hand: TableHand | null;
  starter: number;
  ready: boolean[];
  /** Posti con più punti a partita finita: più di una squadra se è un pareggio, vuoto se è stata interrotta. */
  winners: number[];
  /** Chiusa di comune accordo prima della fine. */
  aborted: boolean;
  ev: TableEvent | null;
  turns: number;
}

export function newTable(options: TableOptions, host: string, n = SEATS[options.kind]): TableMatch {
  return {
    options, names: Array.from({ length: n }, (_, i) => (i ? null : host)), status: 'waiting', scores: Array(n).fill(0), history: [], hand: null,
    starter: 0, ready: Array(n).fill(false), winners: [], aborted: false, ev: null, turns: 0,
  };
}
/** Compagno fisso di posto: solo in quattro, chi siede di fronte. */
export const facing = (seat: number) => (seat + 2) % 4;

/** Nella prossima mano ci si allea? Nel finale, se scelto, ognuno gioca per sé. */
export function alliance(m: Pick<TableMatch, 'options' | 'scores'>): boolean {
  const { kind, finale, mode } = m.options;
  return kind === 'ally' && !(finale && mode.type === 'points' && Math.max(...m.scores) >= mode.target - FINALE_GAP);
}

export function dealTable(m: TableMatch, rng: Rng) {
  const d = Array.from({ length: 108 }, (_, i) => i);
  for (let i = d.length - 1; i > 0; i--) {
    const j = rng(i + 1);
    [d[i], d[j]] = [d[j], d[i]];
  }
  const take = (n: number) => d.splice(0, n);
  const n = m.names.length, ally = alliance(m);
  const side = m.names.map((_, i) => (n === 4 ? i % 2 : i));
  const sides = n === 4 ? 2 : n;
  m.hand = {
    hands: side.map(() => take(11)), pozzetti: ally ? [take(11), take(18)] : Array.from({ length: sides }, () => take(11)), pile: take(1), stock: d,
    side, melds: Array.from({ length: sides }, () => []), took: Array(sides).fill(false), ...(ally && { alone: -1 }),
    turn: m.starter, phase: 'draw', forbidden: null, drawn: [], nextMeld: 1, laid: [], base: [],
  };
  m.status = 'playing';
  m.ready = m.ready.map(() => false);
  emit(m, m.starter, 'deal', []);
}

export function startTable(m: TableMatch, rng: Rng, starter: number) {
  Object.assign(m, { scores: m.scores.map(() => 0), history: [], winners: [], aborted: false, starter });
  dealTable(m, rng);
}

function emit(m: TableMatch, seat: number, type: TableEvent['type'], cards: Card[], extra: Partial<TableEvent> = {}) {
  m.ev = { n: (m.ev?.n ?? 0) + 1, seat, type, cards, ...extra };
}

/** Prende il pozzetto; se è il primo in una mano con alleanza, gli altri due diventano una squadra. */
function takePozzetto(h: TableHand, seat: number): boolean {
  h.hands[seat] = h.pozzetti.pop()!;
  h.took[h.side[seat]] = true;
  if (h.alone !== -1) return false;
  h.alone = seat;
  const [a, b] = h.side.map((_, i) => i).filter((i) => i !== seat);
  h.melds[a] = [...h.melds[a], ...h.melds[b]];
  h.melds[b] = [];
  h.side[b] = h.side[a];
  return true;
}

export function playTable(m: TableMatch, seat: number, mv: Move, auto = false) {
  const h = m.hand;
  if (m.status !== 'playing' || !h) throw new RuleError('La mano non è in corso');
  if (h.turn !== seat) throw new RuleError('Non è il tuo turno');
  const hand = h.hands[seat], s = h.side[seat];
  if (mv.t === 'draw' || mv.t === 'take') {
    if (h.phase !== 'draw') throw new RuleError('Hai già pescato');
    if (mv.t === 'draw') {
      h.drawn = [h.stock.pop()!];
    } else {
      if (!h.pile.length) throw new RuleError('Il monte degli scarti è vuoto');
      h.drawn = h.pile;
      h.pile = [];
      if (h.drawn.length === 1) h.forbidden = h.drawn[0];
    }
    hand.push(...h.drawn);
    h.phase = 'play';
    h.laid = [];
    h.base = h.melds[s];
    emit(m, seat, mv.t, [...h.drawn], { auto });
    return;
  }
  if (h.phase !== 'play') throw new RuleError('Prima pesca o raccogli gli scarti');

  if (mv.t === 'discard') {
    if (!hand.includes(mv.card)) throw new RuleError('Questa carta non è nella tua mano');
    const p = discardProblem(mv.card, hand, h.melds[s], h.took[s], h.forbidden);
    if (p) throw new RuleError(p);
    hand.splice(hand.indexOf(mv.card), 1);
    h.pile.push(mv.card);
    h.drawn = [];
    h.laid = [];
    const closing = hand.length === 0 && h.took[s];
    const pozzetto = hand.length === 0 && !closing;
    const ally = pozzetto && takePozzetto(h, seat);
    emit(m, seat, 'discard', [mv.card], { auto, pozzetto, ...(ally && { ally }) });
    if (closing) return endHand(m, seat);
    if (h.stock.length <= 2) return endHand(m, null);
    h.turn = (seat + 1) % m.names.length;
    m.turns++;
    h.phase = 'draw';
    h.forbidden = null;
    return;
  }

  if (mv.t === 'back') {
    const m0 = h.melds[s].find((x) => x.cards.includes(mv.card));
    if (!m0 || !h.laid.includes(mv.card)) throw new RuleError('Puoi riprendere solo le carte messe a terra in questo turno');
    const shape = arrange(m0.cards.filter((c) => c !== mv.card), m0.type);
    const old = h.base.find((x) => x.id === m0.id);
    // Se senza quella carta la combinazione non regge, si riprende tutto ciò che vi è stato messo nel turno.
    const back = shape ? [mv.card] : m0.cards.filter((c) => h.laid.includes(c));
    const left = shape ? { ...shape, id: m0.id } : old;
    h.melds[s] = h.melds[s].flatMap((x) => (x.id !== m0.id ? [x] : left ? [left] : []));
    h.laid = h.laid.filter((c) => !back.includes(c));
    hand.push(...back);
    emit(m, seat, 'back', back, { meld: m0.id });
    return;
  }

  const cards = mv.cards;
  if (!cards.length || new Set(cards).size !== cards.length || cards.some((c) => !hand.includes(c))) {
    throw new RuleError('Queste carte non sono nella tua mano');
  }
  const mine = h.melds[s];
  const target = mv.t === 'add' ? mine.find((x) => x.id === mv.meld) : null;
  let made: Meld;
  if (mv.t === 'meld') {
    const shape = arrange(cards);
    if (!shape) throw new RuleError('Queste carte non formano una combinazione valida');
    made = { ...shape, id: h.nextMeld };
  } else {
    const longer = target && extend(target, cards);
    if (!longer) throw new RuleError('Queste carte non si possono attaccare qui');
    made = longer;
  }
  const next = target ? mine.map((x) => (x.id === made.id ? made : x)) : [...mine, made];
  const rest = hand.filter((c) => !cards.includes(c));
  const p = finishProblem(rest, next, h.took[s], h.forbidden);
  if (p) throw new RuleError(p);
  if (!target) h.nextMeld++;
  h.melds[s] = next;
  h.hands[seat] = rest;
  h.drawn = h.drawn.filter((c) => !cards.includes(c));
  h.laid = [...h.laid, ...cards];
  const g = grade(made), before = target && grade(target);
  const closing = rest.length === 0 && h.took[s];
  const pozzetto = rest.length === 0 && !closing;
  let ally = false;
  if (pozzetto) {
    ally = takePozzetto(h, seat);
    h.drawn = [...h.hands[seat]];
    // Viste le carte del pozzetto non si torna più indietro.
    h.laid = [];
    h.base = h.melds[s];
  }
  emit(m, seat, mv.t, [...cards], {
    auto, pozzetto, meld: made.id, burraco: g && g !== before ? g : undefined, ...(ally && { ally }),
  });
  if (closing) endHand(m, seat);
}

/** Metà dei punti, arrotondata per eccesso al multiplo di cinque. */
export const half = (total: number) => Math.ceil(total / 10) * 5 || 0;

function endHand(m: TableMatch, closer: number | null) {
  const h = m.hand!;
  const sides = [...new Set(h.side)].map((s): SideResult => {
    const seats = h.side.flatMap((x, i) => (x === s ? [i] : []));
    const r: SideResult = {
      seats, cards: h.melds[s].reduce((a, x) => a + sumPoints(x.cards), 0),
      puro: 0, semipuro: 0, sporco: 0,
      close: closer !== null && seats.includes(closer) ? 100 : 0,
      pozzetto: h.took[s] ? 0 : -100,
      left: -seats.reduce((a, i) => a + sumPoints(h.hands[i]), 0) || 0,
      total: 0, each: 0,
    };
    for (const x of h.melds[s]) {
      const g = grade(x);
      if (g) r[g]++;
    }
    r.total = r.cards + r.puro * 200 + r.semipuro * 150 + r.sporco * 100 + r.close + r.pozzetto + r.left;
    r.each = m.options.kind === 'ally' && seats.length > 1 ? half(r.total) : r.total;
    for (const i of seats) m.scores[i] += r.each;
    return r;
  });
  m.history.push({ closer, sides });
  m.status = 'handover';
  m.ready = m.ready.map(() => false);
  m.starter = (m.starter + 1) % m.names.length;

  const top = Math.max(...m.scores), first = m.scores.flatMap((x, i) => (x === top ? [i] : []));
  const even = isDraw(first, m.names.length);
  const mode = m.options.mode;
  if (mode.type === 'points' ? top >= mode.target && !even : mode.type === 'hands' ? m.history.length >= mode.count : true) {
    m.status = 'over';
    m.winners = first;
  }
}

/** In coppia i due compagni sono sempre alla pari: è pareggio solo se lo sono tutti e quattro. */
export const isDraw = (winners: number[], seats: number) => winners.length > (seats === 4 ? 2 : 1);

/** Partita chiusa di comune accordo: nessuno vince. */
export function abortTable(m: TableMatch) {
  m.status = 'over';
  m.winners = [];
  m.aborted = true;
  m.ready = m.ready.map(() => false);
}

/** Tempo scaduto: una singola mossa automatica (pesca, poi scarta la carta pescata se possibile). */
export function autoTable(m: TableMatch): Move {
  const h = m.hand!;
  if (h.phase === 'draw') return { t: 'draw' };
  const s = h.side[h.turn], hand = h.hands[h.turn];
  const ok = hand.filter((c) => !discardProblem(c, hand, h.melds[s], h.took[s], h.forbidden));
  const plain = ok.filter((c) => !isWild(c));
  if (ok.length) {
    const last = h.drawn.length === 1 && plain.includes(h.drawn[0]) ? h.drawn[0] : null;
    return { t: 'discard', card: last ?? plain[0] ?? ok[0] };
  }
  for (const x of h.melds[s]) if (extend(x, [hand[0]])) return { t: 'add', meld: x.id, cards: [hand[0]] };
  throw new Error('Nessuna mossa automatica possibile');
}

/** Ciò che un posto può vedere. */
export interface TableView {
  you: number;
  code: string;
  options: TableOptions;
  names: (string | null)[];
  status: Match['status'];
  scores: number[];
  history: TableResult[];
  ready: boolean[];
  winners: number[];
  aborted: boolean;
  ev: TableEvent | null;
  hand: null | {
    mine: Card[]; counts: number[]; stock: number; pile: Card[];
    /** Quante carte ha ciascun pozzetto rimasto. */
    pozzetti: number[];
    side: number[]; melds: Meld[][]; took: boolean[]; alone?: number;
    turn: number; phase: 'draw' | 'play'; forbidden: Card | null; drawn: Card[]; laid: Card[];
  };
  timer: null | { stage: 'turn' | 'alert' | 'extra'; left: number; total: number };
  /** Ultima emoticon degli altri, per posto. */
  reacts: { seat: number; n: number; i: number; age: number }[];
  reactLeft: number;
  /** Tavolo in pausa: le carte non vengono mandate a nessuno. `by` è -1 se si è fermato da solo. */
  paused: null | { by: number; ready: boolean[] };
  /** Chi è d'accordo a chiudere la partita senza vincitore. */
  closing: boolean[];
  /** Da quanti millisecondi manca ciascuno (null se è al tavolo) e chi ha premuto "Abbandona". */
  away: (number | null)[];
  quit: boolean[];
  /** Richiesta di pausa in corso, con le risposte già date. */
  ask: null | { by: number; votes: (boolean | null)[] };
  freePause: boolean;
  /** Chi ha appena risposto di no a prossima mano, rivincita o ripresa. */
  refused: number | null;
  created: number;
  /** Chi ha creato la partita può spostare i posti prima dell'inizio. */
  host: number;
}
export type TableExtras = 'code' | 'timer' | 'reacts' | 'reactLeft' | 'paused' | 'closing' | 'away' | 'quit' | 'ask' | 'freePause' | 'refused' | 'created' | 'host';
export function tableView(m: TableMatch, you: number): Omit<TableView, TableExtras> {
  const h = m.hand, mine = h?.turn === you;
  const { options, names, status, scores, history, ready, winners, aborted } = m;
  return {
    you, options, names, status, scores, history, ready, winners, aborted,
    ev: m.ev && (m.ev.type === 'draw' && m.ev.seat !== you ? { ...m.ev, cards: [] } : m.ev),
    hand: h && {
      mine: h.hands[you], counts: h.hands.map((x) => x.length), stock: h.stock.length, pile: h.pile, pozzetti: h.pozzetti.map((p) => p.length),
      side: h.side, melds: h.melds, took: h.took, ...(h.alone !== undefined && { alone: h.alone }), turn: h.turn, phase: h.phase,
      forbidden: mine ? h.forbidden : null, drawn: mine ? h.drawn : [], laid: m.status === 'playing' ? h.laid : [],
    },
  };
}

export const canFinale = (kind: Kind, mode: Mode) => kind === 'ally' && mode.type === 'points' && mode.target >= FINALE_MIN;
export function parseTableOptions(x: any): TableOptions | null {
  const o = parseOptions(x), kind = x?.kind as Kind;
  if (!o || !Object.hasOwn(SEATS, String(kind))) return null;
  return { ...o, kind, ...(x.finale === true && canFinale(kind, o.mode) && { finale: true }) };
}
export const KIND_LABEL: Record<Kind, string> = { solo: 'In tre, ognuno per sé', ally: 'In tre con alleanza', pairs: 'In quattro, a coppie' };
/** "Anna", "Anna e Marco", "Anna, Marco e Lucia". */
export const list = (names: string[]) => (names.length < 2 ? names[0] ?? '' : `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]}`);
export const tableLabel = (o: TableOptions) => `${KIND_LABEL[o.kind]}. ${modeLabel(o.mode)}`;

/** Messaggi al server del tavolo: quelli del gioco a due, più posti, abbandono e chiusura concordata. */
export type TableMsg = Exclude<ClientMsg, { t: 'resign' }>
  /** Prima dell'inizio: ci si sposta su un posto libero, oppure chi ha creato la partita ne scambia due. */
  | { t: 'sit'; seat: number }
  | { t: 'swap'; a: number; b: number }
  | { t: 'start' }
  | { t: 'quit' }
  | { t: 'close'; on: boolean };
export type TableReply = Exclude<ServerMsg, { t: 'state' }> | { t: 'state'; view: TableView };
export interface TableInfo { host: string; options: TableOptions; names: string[]; full: boolean; created: number }

/** Dopo quanto tempo di assenza il tavolo si ferma da solo. */
export const AWAY_SECS = 60;
/** Quanti sì servono per una pausa: la maggioranza degli altri. */
export const pauseVotes = (seats: number) => Math.ceil((seats - 1) / 2);
/** Chi deve essere d'accordo per chiudere: tutti, tranne chi manca. Chi è solo al tavolo non può chiudere per gli altri, a meno che abbiano abbandonato. */
export function closers(away: (number | null)[], quit: boolean[]): number[] | null {
  const here = quit.flatMap((q, i) => (!q && (away[i] ?? 0) < AWAY_SECS * 1000 ? [i] : []));
  return here.length > 1 || (here.length === 1 && quit.filter(Boolean).length === quit.length - 1) ? here : null;
}
