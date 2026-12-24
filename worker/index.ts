import { DurableObject } from 'cloudflare:workers';
import { autoMove, deal, newMatch, other, parseOptions, play, resign, RuleError, startMatch, viewFor, type Match, type Options, type Seat } from '../shared/engine';
import { ALERT_SECS, EXTRA_SECS, LINK_MINUTES, REACTIONS, REACTIONS_PER_TURN, type ClientMsg, type RoomInfo, type ServerMsg } from '../shared/protocol';

interface Env { ROOMS: DurableObjectNamespace<Room>; ASSETS: Fetcher }

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const IDLE_MS = 14 * 24 * 3600_000;

/** Intero uniforme in [0, n) da sorgente crittografica. */
function rng(n: number): number {
  const lim = Math.floor(0x1_0000_0000 / n) * n;
  const b = new Uint32Array(1);
  do crypto.getRandomValues(b); while (b[0] >= lim);
  return b[0] % n;
}
const randomCode = (n: number) => Array.from({ length: n }, () => ALPHABET[rng(ALPHABET.length)]).join('');
const cleanName = (x: unknown) =>
  typeof x === 'string' ? [...x.replace(/[\p{C}\s]+/gu, ' ').trim()].slice(0, 16).join('') : '';
const validToken = (x: unknown): x is string => typeof x === 'string' && x.length >= 20 && x.length <= 64;
const json = (v: unknown, status = 200) => Response.json(v, { status, headers: { 'cache-control': 'no-store' } });

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) {
      const res = await env.ASSETS.fetch(req);
      // Durante un aggiornamento un file può non esserci ancora: mai rispondere con la home al suo posto.
      if (url.pathname.startsWith('/assets/') && res.headers.get('content-type')?.startsWith('text/html')) {
        return new Response('Non trovato', { status: 404, headers: { 'cache-control': 'no-store' } });
      }
      return res;
    }
    const origin = req.headers.get('origin');
    if (origin && origin !== url.origin) return json({ error: 'Origine non consentita' }, 403);

    if (url.pathname === '/api/rooms' && req.method === 'POST') {
      if (Number(req.headers.get('content-length') ?? 0) > 2000) return json({ error: 'Richiesta troppo grande' }, 413);
      const b = (await req.json().catch(() => null)) as any;
      const options = parseOptions(b?.options);
      const name = cleanName(b?.name);
      if (!options || !name || !validToken(b?.token)) return json({ error: 'Dati della partita non validi' }, 400);
      for (let i = 0; i < 5; i++) {
        const code = randomCode(6);
        if (await env.ROOMS.getByName(code).create(code, options, name, b.token)) return json({ code });
      }
      return json({ error: 'Riprova tra poco' }, 503);
    }
    const m = url.pathname.match(/^\/api\/rooms\/([A-Z2-9]{6})(\/ws)?$/);
    if (!m) return json({ error: 'Non trovato' }, 404);
    const room = env.ROOMS.getByName(m[1]);
    if (m[2]) return room.fetch(req);
    const info = await room.info();
    return info ? json(info) : json({ error: 'Partita non trovata' }, 404);
  },
} satisfies ExportedHandler<Env>;

interface Timer { stage: 'turn' | 'alert' | 'extra'; deadline: number; total: number }
interface DeviceLink { code: string; until: number; misses: number }
interface Reacts { turn: string; used: number; n: number; i: number; at: number }
interface RoomData {
  code: string;
  match: Match;
  tokens: [string, string | null];
  /** Altri dispositivi collegati, per posto (assente nelle partite più vecchie). */
  extra?: [string[], string[]];
  /** Link monouso per aggiungere un dispositivo, uno per posto. */
  links?: [DeviceLink | null, DeviceLink | null];
  /** Emoticon mandate, per posto: fanno parte dello stato, così arrivano anche a chi si ricollega. */
  reacts?: [Reacts, Reacts];
  timer: Timer | null;
  touched: number;
}

export class Room extends DurableObject<Env> {
  private d: RoomData | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.d = (await ctx.storage.get<RoomData>('room')) ?? null;
    });
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  async create(code: string, options: Options, name: string, token: string): Promise<boolean> {
    if (this.d) return false;
    this.d = { code, match: newMatch(options, name), tokens: [token, null], timer: null, touched: Date.now() };
    await this.save();
    return true;
  }
  async info(): Promise<RoomInfo | null> {
    return this.d && { host: this.d.match.names[0], options: this.d.match.options, full: !!this.d.tokens[1] };
  }

  async fetch(req: Request): Promise<Response> {
    if (req.headers.get('upgrade') !== 'websocket') return new Response('Atteso WebSocket', { status: 426 });
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  private seatOf(ws: WebSocket): Seat | null {
    return (ws.deserializeAttachment() as { seat: Seat } | null)?.seat ?? null;
  }
  private send(ws: WebSocket, m: ServerMsg) {
    try { ws.send(JSON.stringify(m)); } catch { /* connessione già chiusa */ }
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    if (typeof raw !== 'string' || raw.length > 4000) return ws.close(1009, 'Messaggio non valido');
    let msg: ClientMsg;
    try { msg = JSON.parse(raw); } catch { return; }
    const d = this.d;
    if (!d) {
      this.send(ws, { t: 'gone' });
      return ws.close(4004, 'Partita non trovata');
    }
    try {
      if (msg.t === 'hello') return await this.hello(ws, d, msg);
      const seat = this.seatOf(ws);
      if (seat === null) return;
      await this.handle(ws, d, seat, msg);
    } catch (e) {
      if (!(e instanceof RuleError)) console.error(e);
      this.send(ws, { t: 'err', msg: e instanceof RuleError ? e.message : 'Mossa non riuscita, riprova' });
    }
  }

  private async hello(ws: WebSocket, d: RoomData, msg: ClientMsg & { t: 'hello' }) {
    if (!validToken(msg.token)) return ws.close(4000, 'Token non valido');
    let seat = d.tokens.indexOf(msg.token) as Seat | -1;
    if (seat === -1) seat = (d.extra?.findIndex((x) => x.includes(msg.token)) ?? -1) as Seat | -1;
    if (seat === -1 && typeof msg.link === 'string') {
      seat = (d.links?.findIndex((l) => l && l.code === msg.link && l.until > Date.now()) ?? -1) as Seat | -1;
      if (seat === -1) {
        // Il codice è breve: dopo cinque tentativi sbagliati non vale più.
        if (d.links?.some(Boolean)) {
          d.links = d.links.map((l) => (l && l.misses < 4 ? { ...l, misses: l.misses + 1 } : null)) as RoomData['links'];
          await this.save();
        }
        this.send(ws, { t: 'badlink' });
        return ws.close(4001, 'Link non valido');
      }
      d.links![seat] = null;
      d.extra ??= [[], []];
      d.extra[seat] = [...d.extra[seat], msg.token].slice(-4);
      for (const s of this.ctx.getWebSockets()) if (this.seatOf(s) === seat) this.send(s, { t: 'linked' });
    }
    if (seat === -1) {
      const name = cleanName(msg.name);
      if (d.tokens[1] || !name) {
        this.send(ws, { t: 'full' });
        return ws.close(4003, 'Partita al completo');
      }
      seat = 1;
      d.tokens[1] = msg.token;
      d.match.names[1] = name === d.match.names[0] ? `${name} 2` : name;
      startMatch(d.match, rng, rng(2) as Seat);
      this.startTimer(3);
    }
    ws.serializeAttachment({ seat });
    // Tutti si erano disconnessi: il tempo era in pausa e riparte da capo.
    if (d.match.status === 'playing' && !d.timer) this.startTimer();
    await this.commit();
  }

  private async handle(ws: WebSocket, d: RoomData, seat: Seat, msg: ClientMsg) {
    const m = d.match;
    switch (msg.t) {
      case 'move': {
        if (d.timer?.stage === 'alert') throw new RuleError('Tempo scaduto: premi OK per continuare');
        const turn = m.hand?.turn;
        play(m, seat, msg.move);
        if (m.status !== 'playing') d.timer = null;
        else if (m.hand!.turn !== turn) this.startTimer();
        break;
      }
      case 'ack':
        if (d.timer?.stage !== 'alert' || m.hand?.turn !== seat) return;
        d.timer = { stage: 'extra', total: EXTRA_SECS * 1000, deadline: Date.now() + EXTRA_SECS * 1000 };
        break;
      case 'next':
        if (m.status !== 'handover') return;
        m.ready[seat] = true;
        if (m.ready[0] && m.ready[1]) {
          deal(m, rng);
          this.startTimer(3);
        }
        break;
      case 'rematch':
        if (m.status !== 'over') return;
        m.ready[seat] = true;
        if (m.ready[0] && m.ready[1]) {
          startMatch(m, rng, m.starter);
          this.startTimer(3);
        }
        break;
      case 'link': {
        const code = randomCode(4);
        d.links ??= [null, null];
        d.links[seat] = { code, until: Date.now() + LINK_MINUTES * 60_000, misses: 0 };
        await this.save();
        return this.send(ws, { t: 'link', code });
      }
      case 'resign':
        resign(m, seat);
        d.timer = null;
        break;
      case 'react':
        if (!Number.isInteger(msg.i) || !REACTIONS[msg.i]) return;
        if (!this.reactLeft(seat)) throw new RuleError(`Al massimo ${REACTIONS_PER_TURN} emoticon per turno`);
        {
          const turn = this.turnKey(), old = this.reacts()[seat];
          this.reacts()[seat] = { turn, used: (old.turn === turn ? old.used : 0) + 1, n: old.n + 1, i: msg.i, at: Date.now() };
        }
        break;
      default:
        return;
    }
    await this.commit();
  }

  private reacts(): [Reacts, Reacts] {
    const none = (): Reacts => ({ turn: '', used: 0, n: 0, i: 0, at: 0 });
    return (this.d!.reacts ??= [none(), none()]);
  }
  /** Identifica il turno in corso; cambia a ogni passaggio di mano e a fine mano. */
  private turnKey(): string {
    const m = this.d!.match;
    return `${m.history.length}/${m.status}/${m.turns ?? 0}`;
  }
  private reactLeft(seat: Seat): number {
    const r = this.reacts()[seat];
    return REACTIONS_PER_TURN - (r.turn === this.turnKey() ? r.used : 0);
  }

  private startTimer(graceSecs = 0) {
    const d = this.d!;
    const secs = d.match.options.turnSecs;
    d.timer = secs ? { stage: 'turn', total: secs * 1000, deadline: Date.now() + (secs + graceSecs) * 1000 } : null;
  }

  private async save() {
    const d = this.d!;
    d.touched = Date.now();
    await this.ctx.storage.put('room', d);
    await this.ctx.storage.setAlarm(d.timer ? d.timer.deadline : d.touched + IDLE_MS);
  }
  private async commit() {
    await this.save();
    this.broadcast();
  }
  private broadcast(except?: WebSocket) {
    const d = this.d;
    if (!d) return;
    const socks = this.ctx.getWebSockets().filter((w) => w !== except && w.readyState === WebSocket.OPEN);
    const online: [boolean, boolean] = [false, false];
    for (const w of socks) {
      const s = this.seatOf(w);
      if (s !== null) online[s] = true;
    }
    const timer = d.timer && { stage: d.timer.stage, total: d.timer.total, left: Math.max(0, d.timer.deadline - Date.now()) };
    for (const w of socks) {
      const s = this.seatOf(w);
      if (s !== null) this.send(w, { t: 'state', view: { ...viewFor(d.match, s), code: d.code, online, timer, react: this.reactFor(s), reactLeft: this.reactLeft(s) } });
    }
  }

  private reactFor(seat: Seat) {
    const r = this.reacts()[other(seat)];
    return r.n ? { n: r.n, i: r.i, age: Date.now() - r.at } : null;
  }

  async alarm() {
    const d = this.d;
    if (!d) return;
    const now = Date.now();
    if (d.timer) {
      if (now < d.timer.deadline - 20) return void (await this.ctx.storage.setAlarm(d.timer.deadline));
      const anyone = this.ctx.getWebSockets().some((w) => w.readyState === WebSocket.OPEN && this.seatOf(w) !== null);
      if (d.match.status !== 'playing' || !anyone) {
        d.timer = null;
      } else if (d.timer.stage === 'turn') {
        d.timer = { stage: 'alert', total: ALERT_SECS * 1000, deadline: now + ALERT_SECS * 1000 };
      } else {
        const turn = d.match.hand!.turn;
        for (let i = 0; i < 4 && d.match.status === 'playing' && d.match.hand!.turn === turn; i++) {
          play(d.match, turn, autoMove(d.match), true);
          if (d.match.status === 'playing' && d.match.hand!.turn === turn) this.broadcast();
        }
        if (d.match.status === 'playing') this.startTimer();
        else d.timer = null;
      }
      return this.commit();
    }
    if (now - d.touched >= IDLE_MS - 1000) {
      this.d = null;
      for (const w of this.ctx.getWebSockets()) w.close(4004, 'Partita scaduta');
      await this.ctx.storage.deleteAlarm();
      await this.ctx.storage.deleteAll();
    } else {
      await this.ctx.storage.setAlarm(d.touched + IDLE_MS);
    }
  }

  async webSocketClose(ws: WebSocket, code: number) {
    try { ws.close(code === 1005 || code === 1006 ? 1000 : code); } catch { /* già chiusa */ }
    this.broadcast(ws);
  }
  async webSocketError(ws: WebSocket) {
    this.broadcast(ws);
  }
}
