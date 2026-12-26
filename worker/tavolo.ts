// Tavoli da tre e da quattro. Il gioco a due resta nella classe Room, in index.ts.
import { DurableObject } from 'cloudflare:workers';
import { RuleError } from '../shared/engine';
import { ALERT_SECS, EXTRA_SECS, LINK_MINUTES, REACTIONS, REACTIONS_PER_TURN, RESUME_SECS, type PushSub, type RoomStatus } from '../shared/protocol';
import {
  abortTable, autoTable, AWAY_SECS, closers, dealTable, isDraw, list, newTable, parseTableOptions, pauseVotes, playTable, startTable, tableLabel, tableView,
  type TableInfo, type TableMatch, type TableMsg, type TableOptions, type TableReply,
} from '../shared/tavolo';
import { cleanName, CODE, HERE_MS, IDLE_MS, json, randomCode, SITE, validToken, type Env } from './common';
import { parseSub, sendPush } from './push';
import { rng } from './random';

export async function tableRoutes(req: Request, url: URL, env: Env): Promise<Response> {
  const path = url.pathname.slice('/api/tavoli'.length);
  const at = (code: string) => env.TABLES.getByName(code);
  if (req.method === 'POST') {
    if (Number(req.headers.get('content-length') ?? 0) > 4000) return json({ error: 'Richiesta troppo grande' }, 413);
    const b = (await req.json().catch(() => null)) as any;
    if (path === '') {
      const options = parseTableOptions(b?.options), name = cleanName(b?.name);
      if (!options || !name || !validToken(b?.token)) return json({ error: 'Dati della partita non validi' }, 400);
      for (let i = 0; i < 5; i++) {
        const code = randomCode(6);
        if (await at(code).create(code, options, name, b.token)) return json({ code });
      }
      return json({ error: 'Riprova tra poco' }, 503);
    }
    if (!validToken(b?.token)) return json({ error: 'Richiesta non valida' }, 400);
    if (path === '/answer') {
      if (typeof b.code !== 'string' || !CODE.test(b.code) || (b.action !== 'withdraw' && b.action !== 'decline')) return json({ error: 'Richiesta non valida' }, 400);
      return (await at(b.code).answer(b.token, b.action)) ? json({ ok: true }) : json({ error: 'Partita non trovata' }, 404);
    }
    if ((path === '/status' || path === '/push') && Array.isArray(b.codes)) {
      const codes = [...new Set<string>(b.codes.filter((c: unknown) => typeof c === 'string' && CODE.test(c)))].slice(0, 20);
      if (path === '/status') {
        const all = await Promise.all(codes.map((c) => at(c).status(b.token).catch(() => undefined)));
        return json(Object.fromEntries(codes.map((c, i) => [c, all[i]]).filter(([, v]) => v !== undefined)));
      }
      const sub = b.sub === null ? null : parseSub(b.sub, env.PUSH_TEST_HOST);
      if (b.sub !== null && !sub) return json({ error: 'Iscrizione non valida' }, 400);
      await Promise.all(codes.map((c) => at(c).setPush(b.token, sub)));
      return json({ ok: true });
    }
    return json({ error: 'Non trovato' }, 404);
  }
  const m = path.match(/^\/([A-Z2-9]{6})(\/ws)?$/);
  if (!m) return json({ error: 'Non trovato' }, 404);
  if (m[2]) return at(m[1]).fetch(req);
  const info = await at(m[1]).info();
  // Il codice scritto a mano può essere di una partita a due: non è un errore.
  if (url.searchParams.has('esiste')) return json({ table: !!info });
  return info ? json(info) : json({ error: 'Partita non trovata' }, 404);
}

interface Timer { stage: 'turn' | 'alert' | 'extra'; deadline: number; total: number }
interface Reacts { turn: string; used: number; n: number; i: number; at: number }
interface Seen { seat: number; at: number; hidden: boolean }
/** Tutto ciò che riguarda chi siede a un posto: spostandosi, si sposta con lui. */
interface Player {
  token: string;
  extra: string[];
  link: { code: string; until: number; misses: number } | null;
  react: Reacts;
  /** Pause fatte in questa partita: la prima è libera. */
  pauses: number;
  /** Da quando non è al tavolo; 0 se c'è. */
  away: number;
  /** Ha premuto "Abbandona". */
  quit: boolean;
  /** D'accordo a chiudere la partita senza vincitore. */
  closing: boolean;
  /** Ultima conferma data e ultimo avviso "è al tavolo" ricevuto. */
  since: number;
  nudged: number;
}
interface Past { at: number; scores: number[]; winners: number[]; aborted: boolean }
interface TableData {
  code: string;
  match: TableMatch;
  players: (Player | null)[];
  host: number;
  timer: Timer | null;
  touched: number;
  created: number;
  /** by -1: il tavolo si è fermato da solo perché mancava qualcuno. */
  pause: { by: number; ready: boolean[]; timer: { stage: Timer['stage']; total: number; left: number } | null } | null;
  ask: { by: number; votes: (boolean | null)[] } | null;
  refused: number | null;
  past: Past[];
  logged: boolean;
  subs: Record<string, PushSub>;
  told?: string;
}
const newPlayer = (token: string): Player => ({
  token, extra: [], link: null, react: { turn: '', used: 0, n: 0, i: 0, at: 0 }, pauses: 0, away: Date.now(), quit: false, closing: false, since: 0, nudged: 0,
});

export class Table extends DurableObject<Env> {
  private d: TableData | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => { this.d = (await ctx.storage.get<TableData>('table')) ?? null; });
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  async create(code: string, options: TableOptions, name: string, token: string): Promise<boolean> {
    if (this.d) return false;
    const match = newTable(options, name), now = Date.now();
    this.d = {
      code, match, players: match.names.map((_, i) => (i ? null : newPlayer(token))), host: 0, timer: null, touched: now, created: now,
      pause: null, ask: null, refused: null, past: [], logged: false, subs: {},
    };
    this.tell();
    await this.save();
    return true;
  }
  async info(): Promise<TableInfo | null> {
    const d = this.d;
    return d && { host: d.match.names[d.host]!, options: d.match.options, names: d.match.names.filter((n) => n !== null), full: d.players.every(Boolean), created: d.created };
  }
  async fetch(req: Request): Promise<Response> {
    if (req.headers.get('upgrade') !== 'websocket') return new Response('Atteso WebSocket', { status: 426 });
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  private seen(ws: WebSocket) { return ws.deserializeAttachment() as Seen | null; }
  private seatFor(d: TableData, token: string): number {
    return d.players.findIndex((p) => p && (p.token === token || p.extra.includes(token)));
  }
  /** Da quando ha la partita aperta davanti; null se non sta guardando. */
  private hereSince(seat: number, except?: WebSocket): number | null {
    let at: number | null = null;
    for (const w of this.ctx.getWebSockets()) {
      const s = this.seen(w);
      if (w !== except && w.readyState === WebSocket.OPEN && s?.seat === seat && !s.hidden) at = Math.min(at ?? Infinity, s.at);
    }
    return at;
  }
  private name(seat: number) { return this.d!.match.names[seat] ?? 'Un posto libero'; }
  private others(seat: number) { return this.d!.players.flatMap((p, i) => (p && i !== seat ? [i] : [])); }
  /** Aggiorna chi c'è e chi manca. Dice se è cambiato qualcosa. */
  private presence(except?: WebSocket): boolean {
    let changed = false;
    this.d!.players.forEach((p, i) => {
      if (!p) return;
      const here = this.hereSince(i, except) !== null;
      if (here === !p.away) return;
      p.away = here ? 0 : Date.now();
      changed = true;
    });
    return changed;
  }
  private missing() {
    const now = Date.now();
    return this.d!.players.flatMap((p, i) => (p && (p.quit || (p.away && now - p.away >= AWAY_SECS * 1000 - 50)) ? [i] : []));
  }

  async status(token: string): Promise<RoomStatus | null> {
    const d = this.d, you = d ? this.seatFor(d, token) : -1;
    if (!d || you === -1) return null;
    const m = d.match, names = (xs: number[]) => xs.map((i) => this.name(i)), others = this.others(you);
    const ready = d.pause ? d.pause.ready : m.status === 'handover' || m.status === 'over' ? m.ready : null;
    const waiting = ready ? others.filter((i) => ready[i]) : [], here = others.filter((i) => this.hereSince(i) !== null);
    const last = (xs: number[]) => Math.max(...xs.map((i) => d.players[i]!.since));
    const kind = d.pause ? 'resume' as const : m.status === 'over' ? 'rematch' as const : 'next' as const;
    return {
      code: d.code, rival: m.status === 'waiting' ? null : list(names(others)), options: m.options, status: m.status, paused: !!d.pause,
      yourTurn: m.status === 'playing' && !d.pause && m.hand?.turn === you,
      youReady: !!ready?.[you], refused: !!ready && !ready[you] && d.refused !== null && d.refused !== you,
      wait: ready && !ready[you] && waiting.length ? { kind, since: last(waiting) || d.touched, who: names(waiting) }
        : m.status === 'playing' && here.length && (!d.pause || !ready![you]) ? { kind: 'here', since: Math.max(...here.map((i) => this.hereSince(i)!)), who: names(here) } : null,
      at: d.touched, created: d.created,
      table: {
        label: tableLabel(m.options), names: names(others), seats: m.names.length,
        turn: m.status === 'playing' && !d.pause ? this.name(m.hand!.turn) : null, missing: d.pause ? names(this.missing().filter((i) => i !== you)) : [],
      },
      past: d.past.map((p) => {
        const pairs = m.options.kind === 'pairs', mine = (i: number) => i === you || (pairs && i % 2 === you % 2);
        const label = (i: number) => (i === you ? 'Tu' : this.name(i));
        const table = (pairs ? [[you, (you + 2) % 4], [(you + 1) % 4, (you + 3) % 4]] : [you, ...others].map((i) => [i]))
          .map((side): [string, number] => [list(side.map(label)), p.scores[side[0]]]);
        return {
          at: p.at, mine: p.scores[you], theirs: Math.max(...p.scores.filter((_, i) => !mine(i))), resigned: false, table, aborted: p.aborted,
          won: p.aborted || (p.winners.includes(you) && isDraw(p.winners, p.scores.length)) ? null : p.winners.includes(you),
        };
      }),
    };
  }
  /** Risposta data dalla home, senza aprire la partita. */
  async answer(token: string, action: 'withdraw' | 'decline'): Promise<boolean> {
    const seat = this.d ? this.seatFor(this.d, token) : -1;
    if (seat === -1) return false;
    if (this.drop(seat, action)) await this.commit();
    return true;
  }
  /** Ritira la propria conferma, oppure rifiuta: chi aspettava lo viene a sapere e deve riproporre. */
  private drop(seat: number, action: 'withdraw' | 'decline'): boolean {
    const d = this.d!, m = d.match;
    const ready = d.pause ? d.pause.ready : m.status === 'handover' || m.status === 'over' ? m.ready : null;
    if (!ready) return false;
    if (action === 'withdraw') {
      if (!ready[seat]) return false;
      ready[seat] = false;
      return true;
    }
    const asked = this.others(seat).filter((i) => ready[i]);
    if (!asked.length) return false;
    ready.fill(false);
    d.refused = seat;
    for (const i of asked) this.notify(i, m.status === 'over' ? 'Niente rivincita, per ora' : 'Non ora', `${this.name(seat)} ha rifiutato. Puoi riprovare quando vuoi.`);
    return true;
  }
  async setPush(token: string, sub: PushSub | null) {
    const d = this.d;
    if (!d || this.seatFor(d, token) === -1) return;
    if (sub) d.subs[token] = sub;
    else delete d.subs[token];
    await this.ctx.storage.put('table', d);
  }

  /** Avvisa un giocatore sui suoi dispositivi, se non ha già la partita davanti. */
  private notify(seat: number, title: string, body: string) {
    const d = this.d!, key = this.env.VAPID_KEY, p = d.players[seat];
    if (!key || !p || this.hereSince(seat) !== null) return;
    for (const token of [p.token, ...p.extra]) {
      const sub = d.subs[token];
      if (!sub) continue;
      this.ctx.waitUntil(sendPush(sub, { title, body, url: `/t/${d.code}` }, d.code, key, SITE).then(async (status) => {
        if ((status !== 404 && status !== 410) || d.subs[token]?.endpoint !== sub.endpoint) return;
        delete d.subs[token];
        await this.ctx.storage.put('table', d);
      }).catch((e) => console.warn('Notifica non riuscita', String(e))));
    }
  }
  /** Dopo ogni cambiamento: è cambiato il turno, è finita la mano o si è ripartiti? */
  private tell() {
    const d = this.d!, m = d.match, was = d.told;
    const now = `${m.status}/${m.history.length}/${m.status === 'playing' ? m.hand!.turn : ''}/${m.turns}`;
    if (now === was) return;
    d.told = now;
    if (was === undefined) return;
    const from = was.split('/')[0];
    d.players.forEach((p, s) => {
      if (!p || p.quit) return;
      const mine = m.hand?.turn === s, next = m.hand ? (mine ? 'Tocca a te.' : `Tocca a ${this.name(m.hand.turn)}.`) : '', all = list(this.others(s).map((i) => this.name(i)));
      if (m.status === 'playing' && from === 'waiting') this.notify(s, 'Siete tutti al tavolo', `Si comincia! ${next}`);
      else if (m.status === 'playing' && from === 'over') this.notify(s, 'Si gioca la rivincita!', `Avete accettato tutti. ${next}`);
      else if (m.status === 'playing' && from === 'handover') this.notify(s, 'Si gioca la prossima mano', next);
      else if (m.status === 'playing' && mine) this.notify(s, 'Tocca a te', `${this.name((s + m.names.length - 1) % m.names.length)} ha giocato.`);
      else if (m.status === 'handover') this.notify(s, 'Mano finita', `Guarda i punti della partita con ${all}.`);
      else if (m.status === 'over') {
        const won = m.winners.map((i) => (i === s ? 'tu' : this.name(i)));
        if (m.aborted) this.notify(s, 'Partita interrotta', `La partita con ${all} è stata chiusa di comune accordo.`);
        else this.notify(s, 'Partita finita', isDraw(m.winners, m.names.length) ? 'È finita in pareggio.' : m.winners.includes(s) ? 'Hai vinto!' : `${won.length > 1 ? 'Hanno' : 'Ha'} vinto ${list(won)}. Vuoi la rivincita?`);
      }
    });
  }
  /** Ha aperto la partita: riparte se era ferma e ci siete tutti, altrimenti si avvisano gli altri. */
  private arrive(seat: number) {
    const d = this.d!, p = d.players[seat]!;
    // Chi torna dopo un'assenza ha già risposto alla domanda "ci sei?".
    if (d.pause && (p.quit || d.pause.by === -1) && !d.pause.ready[seat] && this.wasMissing.has(seat)) this.confirm(d.pause.ready, seat);
    p.quit = false;
    p.closing = false;
    if (d.match.status !== 'playing') return;
    if (d.pause && this.tryResume()) return;
    for (const i of this.others(seat)) {
      const o = d.players[i]!;
      if (this.hereSince(i) !== null || Date.now() - o.nudged <= HERE_MS) continue;
      o.nudged = Date.now();
      this.notify(i, `${this.name(seat)} è al tavolo`, d.match.hand?.turn === i ? 'Aspetta la tua mossa.' : 'Vi aspetta per giocare.');
    }
  }
  /** Posti che mancavano un attimo prima dell'arrivo in corso. */
  private wasMissing = new Set<number>();

  private startPause(by: number) {
    const d = this.d!, t = d.timer;
    if (by >= 0) d.players[by]!.pauses++;
    d.pause = { by, ready: d.players.map(() => false), timer: t && { stage: t.stage, total: t.total, left: Math.max(1000, t.deadline - Date.now()) } };
    d.ask = null;
    d.timer = null;
    d.refused = null;
    this.clearClosing();
  }
  private clearClosing() { for (const p of this.d!.players) if (p) p.closing = false; }
  /** Si riparte solo con tutti pronti e davanti al tavolo, dai secondi che restavano. */
  private tryResume(): boolean {
    const d = this.d!, p = d.pause;
    if (!p || !p.ready.every(Boolean) || d.players.some((_, i) => this.hereSince(i) === null)) return false;
    d.pause = null;
    this.clearClosing();
    if (p.timer) d.timer = { stage: p.timer.stage, total: p.timer.total, deadline: Date.now() + p.timer.left + RESUME_SECS * 1000 };
    else this.startTimer(RESUME_SECS);
    return true;
  }
  private send(ws: WebSocket, m: TableReply) {
    try { ws.send(JSON.stringify(m)); } catch { /* connessione già chiusa */ }
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    if (typeof raw !== 'string' || raw.length > 4000) return ws.close(1009, 'Messaggio non valido');
    let msg: TableMsg;
    try { msg = JSON.parse(raw); } catch { return; }
    const d = this.d;
    if (!d) {
      this.send(ws, { t: 'gone' });
      return ws.close(4004, 'Partita non trovata');
    }
    try {
      if (msg.t === 'hello') return await this.hello(ws, d, msg);
      const seat = this.seen(ws)?.seat;
      if (seat === undefined || !d.players[seat]) return;
      await this.handle(ws, d, seat, msg);
    } catch (e) {
      if (!(e instanceof RuleError)) console.error(e);
      this.send(ws, { t: 'err', msg: e instanceof RuleError ? e.message : 'Mossa non riuscita, riprova' });
    }
  }

  private async hello(ws: WebSocket, d: TableData, msg: TableMsg & { t: 'hello' }) {
    if (!validToken(msg.token)) return ws.close(4000, 'Token non valido');
    const m = d.match;
    let seat = this.seatFor(d, msg.token), started = false;
    if (seat === -1 && typeof msg.link === 'string') {
      seat = d.players.findIndex((p) => p?.link && p.link.code === msg.link && p.link.until > Date.now());
      if (seat === -1) {
        // Il codice è breve: dopo cinque tentativi sbagliati non vale più.
        for (const p of d.players) if (p?.link) p.link = p.link.misses < 4 ? { ...p.link, misses: p.link.misses + 1 } : null;
        await this.save();
        this.send(ws, { t: 'badlink' });
        return ws.close(4001, 'Link non valido');
      }
      const p = d.players[seat]!;
      p.link = null;
      p.extra = [...p.extra, msg.token].slice(-4);
      for (const s of this.ctx.getWebSockets()) if (this.seen(s)?.seat === seat) this.send(s, { t: 'linked' });
    }
    if (seat === -1) {
      const name = cleanName(msg.name);
      seat = d.players.indexOf(null);
      if (seat === -1 || !name || m.status !== 'waiting') {
        this.send(ws, { t: 'full' });
        return ws.close(4003, 'Partita al completo');
      }
      let unique = name;
      for (let i = 2; m.names.includes(unique); i++) unique = `${name} ${i}`;
      d.players[seat] = newPlayer(msg.token);
      m.names[seat] = unique;
      const left = d.players.filter((p) => !p).length;
      if (left) this.notify(d.host, `${unique} è al tavolo`, left === 1 ? 'Manca una persona sola.' : `Mancano ancora ${left} persone.`);
      // In tre l'ordine dei posti non cambia nulla: si parte subito. In quattro prima si scelgono le coppie.
      else if (d.players.length === 3) started = true;
      else this.notify(d.host, 'Siete in quattro', 'Controlla le coppie e dai il via alla partita.');
    }
    const hidden = msg.hidden === true;
    ws.serializeAttachment({ seat, at: Date.now(), hidden } satisfies Seen);
    const sub = msg.push && parseSub(msg.push, this.env.PUSH_TEST_HOST);
    if (sub) d.subs[msg.token] = sub;
    this.wasMissing = new Set(this.missing());
    this.presence();
    if (started) this.begin();
    if (m.status === 'playing' && !d.timer && !d.pause) this.startTimer();
    if (!hidden) this.arrive(seat);
    await this.commit();
  }
  private begin() {
    const d = this.d!, now = Date.now();
    startTable(d.match, rng, rng(d.players.length));
    // L'inizio ha già il suo avviso. Chi non c'è ha un minuto per arrivare.
    for (const p of d.players) { p!.nudged = now; if (p!.away) p!.away = now; }
    this.startTimer(3);
  }
  private swap(a: number, b: number) {
    const d = this.d!, n = d.match.names;
    if (a === b) return;
    [d.players[a], d.players[b]] = [d.players[b], d.players[a]];
    [n[a], n[b]] = [n[b], n[a]];
    const to = (s: number) => (s === a ? b : s === b ? a : s);
    d.host = to(d.host);
    for (const w of this.ctx.getWebSockets()) {
      const s = this.seen(w);
      if (s) w.serializeAttachment({ ...s, seat: to(s.seat) } satisfies Seen);
    }
  }

  private async handle(ws: WebSocket, d: TableData, seat: number, msg: TableMsg) {
    const m = d.match, me = d.players[seat]!, n = d.players.length;
    const isSeat = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= 0 && (x as number) < n;
    switch (msg.t) {
      case 'sit':
        if (m.status !== 'waiting' || !isSeat(msg.seat)) return;
        if (d.players[msg.seat]) throw new RuleError('Questo posto è già occupato');
        this.swap(seat, msg.seat);
        break;
      case 'swap':
        if (m.status !== 'waiting' || seat !== d.host || !isSeat(msg.a) || !isSeat(msg.b)) return;
        this.swap(msg.a, msg.b);
        break;
      case 'start':
        if (m.status !== 'waiting' || seat !== d.host) return;
        if (!d.players.every(Boolean)) throw new RuleError('Non siete ancora al completo');
        this.begin();
        break;
      case 'move': {
        if (d.pause) throw new RuleError('La partita è in pausa');
        if (d.timer?.stage === 'alert') throw new RuleError('Tempo scaduto: premi OK per continuare');
        const turn = m.hand?.turn;
        playTable(m, seat, msg.move);
        if (m.status !== 'playing') d.timer = null;
        else if (m.hand!.turn !== turn) this.startTimer();
        break;
      }
      case 'ack':
        if (d.timer?.stage !== 'alert' || m.hand?.turn !== seat) return;
        d.timer = { stage: 'extra', total: EXTRA_SECS * 1000, deadline: Date.now() + EXTRA_SECS * 1000 };
        break;
      case 'next':
      case 'rematch': {
        const over = msg.t === 'rematch';
        if (m.status !== (over ? 'over' : 'handover') || m.ready[seat]) return;
        this.confirm(m.ready, seat);
        if (!m.ready.every(Boolean)) {
          this.waitFor(m.ready, seat, over ? 'Vuole la rivincita.' : 'Vuole giocare la prossima mano.', over ? 'Vogliono la rivincita.' : 'Vogliono giocare la prossima mano.');
          break;
        }
        for (const p of d.players) p!.quit = p!.closing = false;
        if (over) {
          startTable(m, rng, m.starter);
          d.logged = false;
          for (const p of d.players) p!.pauses = 0;
        } else dealTable(m, rng);
        // Chi ha confermato e poi è uscito ha un minuto per rientrare.
        for (const p of d.players) if (p!.away) p!.away = Date.now();
        this.startTimer(3);
        break;
      }
      case 'seen': {
        const s = this.seen(ws)!;
        if (typeof msg.on !== 'boolean' || msg.on === !s.hidden) return;
        this.wasMissing = new Set(this.missing());
        ws.serializeAttachment({ seat, at: Date.now(), hidden: !msg.on } satisfies Seen);
        this.presence();
        if (msg.on) this.arrive(seat);
        break;
      }
      case 'pause':
        if (m.status !== 'playing' || d.pause || d.ask) return;
        if (me.pauses) {
          d.ask = { by: seat, votes: d.players.map(() => null) };
          for (const i of this.others(seat)) this.notify(i, `${this.name(seat)} chiede una pausa`, 'Apri la partita per rispondere.');
        } else this.startPause(seat);
        break;
      case 'pause-cancel':
        if (d.ask?.by !== seat) return;
        d.ask = null;
        break;
      case 'pause-answer': {
        const a = d.ask;
        if (!a || a.by === seat || typeof msg.ok !== 'boolean' || m.status !== 'playing') return;
        a.votes[seat] = msg.ok;
        const count = (v: boolean) => a.votes.filter((x) => x === v).length, need = pauseVotes(n);
        if (count(true) >= need) this.startPause(a.by);
        else if (count(false) > n - 1 - need) d.ask = null;
        break;
      }
      case 'resume':
        if (!d.pause || d.pause.ready[seat]) return;
        this.confirm(d.pause.ready, seat);
        me.closing = false;
        if (!this.tryResume()) this.waitFor(d.pause.ready, seat, 'Vuole riprendere la partita in pausa.', 'Vogliono riprendere la partita in pausa.');
        break;
      case 'withdraw':
      case 'decline':
        if (!this.drop(seat, msg.t)) return;
        break;
      case 'link': {
        const code = randomCode(4);
        me.link = { code, until: Date.now() + LINK_MINUTES * 60_000, misses: 0 };
        await this.save();
        return this.send(ws, { t: 'link', code });
      }
      case 'quit':
        if (m.status === 'waiting') {
          if (seat === d.host) return;
          d.players[seat] = null;
          m.names[seat] = null;
          for (const w of this.ctx.getWebSockets()) if (this.seen(w)?.seat === seat) { this.send(w, { t: 'gone' }); w.serializeAttachment(null); w.close(4005, 'Posto liberato'); }
          break;
        }
        if (m.status === 'over' || me.quit) return;
        me.quit = true;
        me.closing = false;
        if (m.status === 'playing' && !d.pause) this.startPause(-1);
        if (d.pause) d.pause.ready[seat] = false;
        m.ready[seat] = false;
        for (const i of this.others(seat)) if (!d.players[i]!.quit) this.notify(i, `${this.name(seat)} ha lasciato il tavolo`, 'La partita è ferma: puoi aspettare che torni oppure chiuderla.');
        if (d.players.every((p) => p!.quit)) this.abort();
        break;
      case 'close': {
        if ((m.status !== 'handover' && !d.pause) || typeof msg.on !== 'boolean') return;
        me.closing = msg.on;
        const who = closers(this.away(), d.players.map((p) => p!.quit));
        if (msg.on && who?.every((i) => d.players[i]!.closing)) this.abort();
        break;
      }
      case 'react':
        if (d.pause || m.status === 'waiting' || !Number.isInteger(msg.i) || !REACTIONS[msg.i]) return;
        if (!this.reactLeft(seat)) throw new RuleError(`Al massimo ${REACTIONS_PER_TURN} emoticon per turno`);
        me.react = { turn: this.turnKey(), used: REACTIONS_PER_TURN - this.reactLeft(seat) + 1, n: me.react.n + 1, i: msg.i, at: Date.now() };
        break;
      default:
        return;
    }
    await this.commit();
  }
  private abort() {
    const d = this.d!;
    abortTable(d.match);
    d.timer = null;
    d.pause = null;
    this.clearClosing();
  }
  /** Avvisa chi non ha ancora confermato, dicendo quando è l'ultimo che manca. */
  private waitFor(ready: boolean[], seat: number, one: string, many: string) {
    const left = this.others(seat).filter((i) => !ready[i]), names = ready.flatMap((r, i) => (r ? [this.name(i)] : []));
    for (const i of left) this.notify(i, `${list(names)} ${names.length > 1 ? 'ti aspettano' : 'ti aspetta'}`, `${names.length > 1 ? many : one}${left.length === 1 ? ' Manchi solo tu.' : ''}`);
  }
  private confirm(ready: boolean[], seat: number) {
    const d = this.d!;
    ready[seat] = true;
    d.players[seat]!.since = Date.now();
    d.refused = null;
  }
  private away() {
    const now = Date.now();
    return this.d!.players.map((p) => (p?.away ? now - p.away : null));
  }

  /** Identifica il turno in corso; cambia a ogni passaggio di mano e a fine mano. */
  private turnKey() {
    const m = this.d!.match;
    return `${m.history.length}/${m.status}/${m.turns}`;
  }
  private reactLeft(seat: number) {
    const r = this.d!.players[seat]!.react;
    return REACTIONS_PER_TURN - (r.turn === this.turnKey() ? r.used : 0);
  }
  private startTimer(graceSecs = 0) {
    const d = this.d!, secs = d.match.options.turnSecs;
    d.timer = secs ? { stage: 'turn', total: secs * 1000, deadline: Date.now() + (secs + graceSecs) * 1000 } : null;
  }

  /** Quando il tavolo si fermerà per assenza; Infinity se ci siete tutti. */
  private awayAt() {
    const d = this.d!;
    if (d.match.status !== 'playing' || d.pause) return Infinity;
    return Math.min(...d.players.map((p) => (p?.away ? p.away + AWAY_SECS * 1000 : Infinity)));
  }
  private async save() {
    const d = this.d!;
    d.touched = Date.now();
    await this.store();
  }
  private async store() {
    const d = this.d!;
    await this.ctx.storage.put('table', d);
    await this.ctx.storage.setAlarm(Math.max(Date.now(), Math.min(d.timer?.deadline ?? Infinity, this.awayAt(), d.touched + IDLE_MS)));
  }
  private async commit() {
    const d = this.d!, m = d.match;
    if (m.status === 'over' && !d.logged) {
      d.past = [...d.past, { at: Date.now(), scores: [...m.scores], winners: [...m.winners], aborted: m.aborted }].slice(-30);
      d.logged = true;
    }
    if (m.status !== 'playing') d.ask = null;
    this.tell();
    await this.save();
    this.broadcast();
  }
  private broadcast(except?: WebSocket) {
    const d = this.d;
    if (!d) return;
    const now = Date.now(), away = this.away();
    const timer = d.timer && { stage: d.timer.stage, total: d.timer.total, left: Math.max(0, d.timer.deadline - now) };
    for (const w of this.ctx.getWebSockets()) {
      const s = this.seen(w)?.seat;
      if (s === undefined || w === except || w.readyState !== WebSocket.OPEN || !d.players[s]) continue;
      this.send(w, { t: 'state', view: {
        ...tableView(d.match, s), ...(d.pause && { hand: null, ev: null }),
        code: d.code, timer, reactLeft: this.reactLeft(s), reacts: this.others(s).flatMap((i) => {
          const r = d.players[i]!.react;
          return r.n ? [{ seat: i, n: r.n, i: r.i, age: now - r.at }] : [];
        }),
        paused: d.pause && { by: d.pause.by, ready: d.pause.ready }, closing: d.players.map((p) => !!p?.closing), away, quit: d.players.map((p) => !!p?.quit),
        ask: d.ask, freePause: !d.players[s]!.pauses, refused: d.refused, created: d.created, host: d.host,
      } });
    }
  }

  async alarm() {
    const d = this.d;
    if (!d) return;
    const m = d.match, now = Date.now();
    if (now >= d.touched + IDLE_MS - 1000) {
      this.d = null;
      for (const w of this.ctx.getWebSockets()) w.close(4004, 'Partita scaduta');
      await this.ctx.storage.deleteAlarm();
      return this.ctx.storage.deleteAll();
    }
    if (now >= this.awayAt() - 20) {
      // Prima di fermarsi si ricontrolla chi c'è davvero.
      this.presence();
      const gone = this.missing();
      if (gone.length) {
        this.startPause(-1);
        for (const i of gone) this.notify(i, 'Il tavolo ti aspetta', `La partita con ${list(this.others(i).map((x) => this.name(x)))} è in pausa: riprende quando torni.`);
        return this.commit();
      }
      return this.store();
    }
    if (!d.timer || now < d.timer.deadline - 20) return this.store();
    if (m.status !== 'playing') d.timer = null;
    else if (d.timer.stage === 'turn') d.timer = { stage: 'alert', total: ALERT_SECS * 1000, deadline: now + ALERT_SECS * 1000 };
    else {
      const turn = m.hand!.turn, on = () => m.status === 'playing' && m.hand!.turn === turn;
      for (let i = 0; i < 4 && on(); i++) {
        playTable(m, turn, autoTable(m), true);
        if (on()) this.broadcast();
      }
      if (m.status === 'playing') this.startTimer();
      else d.timer = null;
    }
    return this.commit();
  }

  private async left(ws: WebSocket) {
    if (!this.d) return;
    if (this.presence(ws)) await this.store();
    this.broadcast(ws);
  }
  async webSocketClose(ws: WebSocket, code: number) {
    try { ws.close(code === 1005 || code === 1006 ? 1000 : code); } catch { /* già chiusa */ }
    await this.left(ws);
  }
  async webSocketError(ws: WebSocket) { await this.left(ws); }
}
