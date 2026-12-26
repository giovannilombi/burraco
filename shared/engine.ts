import { type Card, isWild, isJolly, rank, suit, sumPoints } from './cards';

export type Seat = 0 | 1;
export const other = (s: Seat): Seat => (s === 0 ? 1 : 0);

export type Mode =
  | { type: 'points'; target: number }
  | { type: 'hands'; count: number }
  | { type: 'single' };
export interface Options { mode: Mode; turnSecs: 0 | 60 | 90 }

export interface Meld {
  id: number;
  type: 'run' | 'set';
  /** In ordine di posizione: nelle scale dalla più bassa alla più alta. */
  cards: Card[];
  /** Indice della matta, -1 se assente. */
  wild: number;
}
export type Grade = 'puro' | 'semipuro' | 'sporco';
export const BONUS: Record<Grade, number> = { puro: 200, semipuro: 150, sporco: 100 };

type Shape = Omit<Meld, 'id'>;

/** Qualità della combinazione, a prescindere dalla lunghezza. */
function quality(m: Shape): Grade {
  if (m.wild < 0) return 'puro';
  if (m.type === 'set' || m.wild === 0 || m.wild === m.cards.length - 1) return 'semipuro';
  return 'sporco';
}
/** Tipo di burraco, o null se ha meno di 7 carte. */
export const grade = (m: Shape): Grade | null => (m.cards.length >= 7 ? quality(m) : null);

function tryRun(naturals: Card[], wild: Card | null): Shape | null {
  if (!naturals.length || naturals.some(isJolly)) return null;
  const s = suit(naturals[0]);
  if (naturals.some((c) => suit(c) !== s)) return null;
  const aces = naturals.filter((c) => rank(c) === 1);
  if (aces.length > 2) return null;
  const base = naturals.filter((c) => rank(c) !== 1).map((c) => ({ c, p: rank(c) }));
  const layouts =
    aces.length === 0 ? [[]] : aces.length === 1 ? [[14], [1]] : [[1, 14]];
  let best: Shape | null = null;
  for (const l of layouts) {
    const all = [...base, ...aces.map((c, i) => ({ c, p: l[i] }))].sort((a, b) => a.p - b.p);
    if (all.some((x, i) => i > 0 && x.p === all[i - 1].p)) continue;
    const lo = all[0].p, hi = all[all.length - 1].p;
    const gaps = hi - lo + 1 - all.length;
    const cards = all.map((x) => x.c);
    let shape: Shape | null = null;
    if (wild === null) {
      if (gaps === 0) shape = { type: 'run', cards, wild: -1 };
    } else if (gaps === 1) {
      const at = all.findIndex((x, i) => i > 0 && x.p !== all[i - 1].p + 1);
      shape = { type: 'run', cards: cards.toSpliced(at, 0, wild), wild: at };
    } else if (gaps === 0) {
      if (hi < 14) shape = { type: 'run', cards: [...cards, wild], wild: cards.length };
      else if (lo > 1) shape = { type: 'run', cards: [wild, ...cards], wild: 0 };
    }
    if (shape && (!best || BONUS[quality(shape)] > BONUS[quality(best)])) best = shape;
  }
  return best;
}

/**
 * Dispone un gruppo di carte nella migliore combinazione valida, o null.
 * Massimo una matta; la pinella può valere come 2 naturale del proprio seme.
 */
export function arrange(cards: Card[], type?: 'run' | 'set'): Shape | null {
  if (cards.length < 3 || new Set(cards).size !== cards.length) return null;
  const wilds = cards.filter(isWild);
  const plain = cards.filter((c) => !isWild(c));
  if (!plain.length || wilds.length > 2) return null;
  if (type !== 'run' && wilds.length <= 1 && plain.every((c) => rank(c) === rank(plain[0]))) {
    return { type: 'set', cards: [...plain, ...wilds], wild: wilds.length ? plain.length : -1 };
  }
  if (type === 'set') return null;
  let best: Shape | null = null;
  for (const w of [null, ...wilds]) {
    const r = tryRun(cards.filter((c) => c !== w), w);
    if (r && (!best || BONUS[quality(r)] > BONUS[quality(best)])) best = r;
  }
  return best;
}
export const extend = (m: Meld, cards: Card[]): Meld | null => {
  const s = arrange([...m.cards, ...cards], m.type);
  return s && { ...s, id: m.id };
};

export const meldPoints = (m: Meld) => {
  const g = grade(m);
  return sumPoints(m.cards) + (g ? BONUS[g] : 0);
};
export const tablePoints = (ms: Meld[]) => ms.reduce((a, m) => a + meldPoints(m), 0);
const hasBurraco = (ms: Meld[]) => ms.some((m) => grade(m));

/** Perché con queste carte in mano non si potrebbe concludere il turno (null = tutto ok). */
export function finishProblem(hand: Card[], melds: Meld[], took: boolean, forbidden: Card | null): string | null {
  if (hand.length > 1) return null;
  if (hand.length === 0) {
    return !took || hasBurraco(melds) ? null : 'Per chiudere ti serve almeno un burraco';
  }
  const c = hand[0];
  const canAttach = melds.some((m) => {
    const x = extend(m, [c]);
    return x && (!took || hasBurraco(melds.map((o) => (o.id === m.id ? x : o))));
  });
  if (canAttach) return null;
  if (took && !hasBurraco(melds)) return 'Senza un burraco devi tenere almeno due carte: una da scartare e una in mano';
  if (took && isWild(c)) return 'Non puoi chiudere scartando un jolly o una pinella';
  if (c === forbidden) return 'Resteresti solo con la carta raccolta, che non puoi riscartare';
  return null;
}
export function discardProblem(c: Card, hand: Card[], melds: Meld[], took: boolean, forbidden: Card | null): string | null {
  if (c === forbidden) return 'Non puoi riscartare subito l’unica carta che hai raccolto';
  if (hand.length === 1 && took) {
    if (!hasBurraco(melds)) return 'Per chiudere ti serve almeno un burraco';
    if (isWild(c)) return 'Non puoi chiudere scartando un jolly o una pinella';
  }
  return null;
}

export interface HandState {
  stock: Card[];
  pile: Card[];
  pozzetti: Card[][];
  hands: [Card[], Card[]];
  melds: [Meld[], Meld[]];
  took: [boolean, boolean];
  turn: Seat;
  phase: 'draw' | 'play';
  forbidden: Card | null;
  /** Ultime carte entrate nella mano di chi gioca. */
  drawn: Card[];
  nextMeld: number;
  /** Carte messe a terra in questo turno e ancora riprendibili (assente nelle partite più vecchie). */
  laid?: Card[];
  /** Combinazioni com'erano prima di quelle carte. */
  base?: Meld[];
}
export interface SeatResult {
  cards: number; puro: number; semipuro: number; sporco: number;
  close: number; pozzetto: number; left: number; total: number;
}
export interface HandResult { closer: Seat | null; seats: [SeatResult, SeatResult] }
export interface GameEvent {
  n: number;
  seat: Seat;
  type: 'deal' | 'draw' | 'take' | 'meld' | 'add' | 'back' | 'discard' | 'resign';
  cards: Card[];
  meld?: number;
  /** Questa mossa ha fatto prendere il pozzetto. */
  pozzetto?: boolean;
  /** Questa mossa ha creato o migliorato un burraco. */
  burraco?: Grade;
  auto?: boolean;
}
export interface Match {
  options: Options;
  names: [string, string | null];
  status: 'waiting' | 'playing' | 'handover' | 'over';
  scores: [number, number];
  history: HandResult[];
  hand: HandState | null;
  starter: Seat;
  ready: [boolean, boolean];
  winner: Seat | 'draw' | null;
  resigned: boolean;
  ev: GameEvent | null;
  /** Turni completati (assente nelle partite più vecchie). */
  turns?: number;
}
export type Move =
  | { t: 'draw' }
  | { t: 'take' }
  | { t: 'meld'; cards: Card[] }
  | { t: 'add'; meld: number; cards: Card[] }
  | { t: 'back'; card: Card }
  | { t: 'discard'; card: Card };

export class RuleError extends Error {}
/** Intero casuale in [0, n) */
export type Rng = (n: number) => number;

export function newMatch(options: Options, host: string): Match {
  return {
    options, names: [host, null], status: 'waiting', scores: [0, 0], history: [], hand: null,
    starter: 0, ready: [false, false], winner: null, resigned: false, ev: null,
  };
}

export function deal(m: Match, rng: Rng) {
  const d = Array.from({ length: 108 }, (_, i) => i);
  for (let i = d.length - 1; i > 0; i--) {
    const j = rng(i + 1);
    [d[i], d[j]] = [d[j], d[i]];
  }
  const take = (n: number) => d.splice(0, n);
  m.hand = {
    hands: [take(11), take(11)], pozzetti: [take(11), take(11)], pile: take(1), stock: d,
    melds: [[], []], took: [false, false], turn: m.starter, phase: 'draw', forbidden: null, drawn: [], nextMeld: 1,
  };
  m.status = 'playing';
  m.ready = [false, false];
  emit(m, m.starter, 'deal', []);
}

export function startMatch(m: Match, rng: Rng, starter: Seat) {
  Object.assign(m, { scores: [0, 0], history: [], winner: null, resigned: false, starter });
  deal(m, rng);
}

function emit(m: Match, seat: Seat, type: GameEvent['type'], cards: Card[], extra: Partial<GameEvent> = {}) {
  m.ev = { n: (m.ev?.n ?? 0) + 1, seat, type, cards, ...extra };
}

export function play(m: Match, seat: Seat, mv: Move, auto = false) {
  const h = m.hand;
  if (m.status !== 'playing' || !h) throw new RuleError('La mano non è in corso');
  if (h.turn !== seat) throw new RuleError('Non è il tuo turno');
  const hand = h.hands[seat];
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
    h.base = h.melds[seat];
    emit(m, seat, mv.t, [...h.drawn], { auto });
    return;
  }
  if (h.phase !== 'play') throw new RuleError('Prima pesca o raccogli gli scarti');

  if (mv.t === 'discard') {
    if (!hand.includes(mv.card)) throw new RuleError('Questa carta non è nella tua mano');
    const p = discardProblem(mv.card, hand, h.melds[seat], h.took[seat], h.forbidden);
    if (p) throw new RuleError(p);
    hand.splice(hand.indexOf(mv.card), 1);
    h.pile.push(mv.card);
    h.drawn = [];
    h.laid = [];
    const closing = hand.length === 0 && h.took[seat];
    const pozzetto = hand.length === 0 && !closing;
    if (pozzetto) takePozzetto(h, seat);
    emit(m, seat, 'discard', [mv.card], { auto, pozzetto });
    if (closing) return endHand(m, seat);
    if (h.stock.length <= 2) return endHand(m, null);
    h.turn = other(seat);
    m.turns = (m.turns ?? 0) + 1;
    h.phase = 'draw';
    h.forbidden = null;
    return;
  }

  if (mv.t === 'back') {
    const m0 = h.melds[seat].find((x) => x.cards.includes(mv.card));
    if (!m0 || !h.laid?.includes(mv.card)) throw new RuleError('Puoi riprendere solo le carte messe a terra in questo turno');
    const s = arrange(m0.cards.filter((c) => c !== mv.card), m0.type);
    const old = h.base?.find((x) => x.id === m0.id);
    // Se senza quella carta la combinazione non regge, si riprende tutto ciò che vi è stato messo nel turno.
    const back = s ? [mv.card] : m0.cards.filter((c) => h.laid!.includes(c));
    const left = s ? { ...s, id: m0.id } : old;
    h.melds[seat] = h.melds[seat].flatMap((x) => (x.id !== m0.id ? [x] : left ? [left] : []));
    h.laid = h.laid.filter((c) => !back.includes(c));
    hand.push(...back);
    emit(m, seat, 'back', back, { meld: m0.id });
    return;
  }

  const cards = mv.cards;
  if (!cards.length || new Set(cards).size !== cards.length || cards.some((c) => !hand.includes(c))) {
    throw new RuleError('Queste carte non sono nella tua mano');
  }
  const mine = h.melds[seat];
  let made: Meld;
  let next: Meld[];
  let before: Grade | null = null;
  if (mv.t === 'meld') {
    const s = arrange(cards);
    if (!s) throw new RuleError('Queste carte non formano una combinazione valida');
    made = { ...s, id: h.nextMeld };
    next = [...mine, made];
  } else {
    const target = mine.find((x) => x.id === mv.meld);
    const s = target && extend(target, cards);
    if (!target || !s) throw new RuleError('Queste carte non si possono attaccare qui');
    before = grade(target);
    made = s;
    next = mine.map((x) => (x.id === made.id ? made : x));
  }
  const rest = hand.filter((c) => !cards.includes(c));
  const p = finishProblem(rest, next, h.took[seat], h.forbidden);
  if (p) throw new RuleError(p);
  if (mv.t === 'meld') h.nextMeld++;
  h.melds[seat] = next;
  h.hands[seat] = rest;
  h.drawn = h.drawn.filter((c) => !cards.includes(c));
  h.laid = [...(h.laid ?? []), ...cards];
  const g = grade(made);
  const closing = rest.length === 0 && h.took[seat];
  const pozzetto = rest.length === 0 && !closing;
  if (pozzetto) {
    takePozzetto(h, seat);
    h.drawn = [...h.hands[seat]];
    // Viste le carte del pozzetto non si torna più indietro.
    h.laid = [];
    h.base = h.melds[seat];
  }
  emit(m, seat, mv.t, [...cards], {
    auto, pozzetto, meld: made.id, burraco: g && g !== before ? g : undefined,
  });
  if (closing) endHand(m, seat);
}

function takePozzetto(h: HandState, seat: Seat) {
  h.hands[seat] = h.pozzetti.pop()!;
  h.took[seat] = true;
}

function endHand(m: Match, closer: Seat | null) {
  const h = m.hand!;
  const seats = ([0, 1] as Seat[]).map((s) => {
    const r: SeatResult = {
      cards: h.melds[s].reduce((a, x) => a + sumPoints(x.cards), 0),
      puro: 0, semipuro: 0, sporco: 0,
      close: closer === s ? 100 : 0,
      pozzetto: h.took[s] ? 0 : -100,
      left: -sumPoints(h.hands[s]) || 0,
      total: 0,
    };
    for (const x of h.melds[s]) {
      const g = grade(x);
      if (g) r[g]++;
    }
    r.total = r.cards + r.puro * 200 + r.semipuro * 150 + r.sporco * 100 + r.close + r.pozzetto + r.left;
    m.scores[s] += r.total;
    return r;
  }) as [SeatResult, SeatResult];
  m.history.push({ closer, seats });
  m.status = 'handover';
  m.ready = [false, false];
  m.starter = other(m.starter);

  const [a, b] = m.scores;
  const mode = m.options.mode;
  const lead = a === b ? 'draw' : a > b ? 0 : 1;
  const done =
    mode.type === 'points' ? Math.max(a, b) >= mode.target && a !== b
    : mode.type === 'hands' ? m.history.length >= mode.count
    : true;
  if (done) {
    m.status = 'over';
    m.winner = lead;
  }
}

export function resign(m: Match, seat: Seat) {
  if (m.status !== 'playing' && m.status !== 'handover') throw new RuleError('Nessuna partita in corso');
  m.status = 'over';
  m.winner = other(seat);
  m.resigned = true;
  m.ready = [false, false];
  emit(m, seat, 'resign', []);
}

/** Tempo scaduto: una singola mossa automatica (pesca, poi scarta la carta pescata se possibile). */
export function autoMove(m: Match): Move {
  const h = m.hand!;
  if (h.phase === 'draw') return { t: 'draw' };
  const s = h.turn;
  const hand = h.hands[s];
  const ok = hand.filter((c) => !discardProblem(c, hand, h.melds[s], h.took[s], h.forbidden));
  const plain = ok.filter((c) => !isWild(c));
  if (ok.length) {
    const last = h.drawn.length === 1 && plain.includes(h.drawn[0]) ? h.drawn[0] : null;
    return { t: 'discard', card: last ?? plain[0] ?? ok[0] };
  }
  for (const x of h.melds[s]) if (extend(x, [hand[0]])) return { t: 'add', meld: x.id, cards: [hand[0]] };
  throw new Error('Nessuna mossa automatica possibile');
}

/** Ciò che un giocatore può vedere. */
export interface View {
  you: Seat;
  code: string;
  options: Options;
  names: [string, string | null];
  online: [boolean, boolean];
  status: Match['status'];
  scores: [number, number];
  history: HandResult[];
  ready: [boolean, boolean];
  winner: Match['winner'];
  resigned: boolean;
  ev: GameEvent | null;
  hand: null | {
    mine: Card[]; theirs: number; stock: number; pile: Card[]; pozzetti: number;
    melds: [Meld[], Meld[]]; took: [boolean, boolean];
    turn: Seat; phase: 'draw' | 'play'; forbidden: Card | null; drawn: Card[]; laid: Card[];
  };
  timer: null | { stage: 'turn' | 'alert' | 'extra'; left: number; total: number };
  /** Ultima emoticon ricevuta e quante ne puoi ancora mandare in questo turno. */
  react: null | { n: number; i: number; age: number };
  reactLeft: number;
  /** Partita in pausa: tavolo e carte non vengono mandati a nessuno dei due. */
  paused: null | { by: Seat; ready: [boolean, boolean]; here: boolean };
  /** Chi ha chiesto una pausa e aspetta risposta. */
  ask: null | { by: Seat };
  /** La tua prossima pausa parte subito, senza chiedere. */
  freePause: boolean;
  /** L'altro ha rifiutato la tua ultima richiesta: puoi rifarla. */
  refused: boolean;
  /** Quando è stata creata la partita: serve a riconoscere l'invito. */
  created: number;
}
/** Campi aggiunti dal server, che non dipendono dalle regole. */
export type Extras = 'code' | 'online' | 'timer' | 'react' | 'reactLeft' | 'paused' | 'ask' | 'freePause' | 'refused' | 'created';
export function viewFor(m: Match, you: Seat): Omit<View, Extras> {
  const h = m.hand;
  const { options, names, status, scores, history, ready, winner, resigned } = m;
  const mine = h?.turn === you;
  return {
    you, options, names, status, scores, history, ready, winner, resigned,
    ev: m.ev && (m.ev.type === 'draw' && m.ev.seat !== you ? { ...m.ev, cards: [] } : m.ev),
    hand: h && {
      mine: h.hands[you], theirs: h.hands[other(you)].length, stock: h.stock.length, pile: h.pile,
      pozzetti: h.pozzetti.length, melds: h.melds, took: h.took, turn: h.turn, phase: h.phase,
      forbidden: mine ? h.forbidden : null, drawn: mine ? h.drawn : [], laid: m.status === 'playing' ? h.laid ?? [] : [],
    },
  };
}

export function parseOptions(x: any): Options | null {
  const int = (v: unknown, lo: number, hi: number) => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;
  const secs = x?.turnSecs;
  if (secs !== 0 && secs !== 60 && secs !== 90) return null;
  const mode = x?.mode;
  if (mode?.type === 'points' && int(mode.target, 100, 20000)) return { turnSecs: secs, mode: { type: 'points', target: mode.target } };
  if (mode?.type === 'hands' && int(mode.count, 1, 30)) return { turnSecs: secs, mode: { type: 'hands', count: mode.count } };
  if (mode?.type === 'single') return { turnSecs: secs, mode: { type: 'single' } };
  return null;
}
export const modeLabel = (m: Mode) =>
  m.type === 'points' ? `Ai ${m.target} punti` : m.type === 'hands' ? (m.count === 1 ? '1 mano' : `${m.count} mani`) : 'Mano secca';
