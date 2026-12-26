import { DurableObject } from 'cloudflare:workers';
import { autoMove, deal, newMatch, other, parseOptions, play, resign, RuleError, startMatch, viewFor, type Match, type Options, type Seat } from '../shared/engine';
import { ALERT_SECS, EXTRA_SECS, LINK_MINUTES, REACTIONS, REACTIONS_PER_TURN, RESUME_SECS, type ClientMsg, type PushSub, type RoomInfo, type RoomStatus, type ServerMsg } from '../shared/protocol';
import { parseSub, publicKey, sendPush } from './push';
import { rng } from './random';

interface Env {
  ROOMS: DurableObjectNamespace<Room>; ASSETS: Fetcher;
  /** Chiave privata per le notifiche (JWK, segreto del Worker). Senza, le notifiche sono spente. */
  VAPID_KEY?: string;
  /** Solo nelle prove locali: host di un finto servizio di notifica. */
  PUSH_TEST_HOST?: string;
}

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const IDLE_MS = 14 * 24 * 3600_000;
/** Tra un avviso "è al tavolo" e il successivo. */
const HERE_MS = 10 * 60_000;
const SITE = 'https://burraco.giovanni-lombi.workers.dev';
const CODE = /^[A-Z2-9]{6}$/;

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
    if (url.pathname === '/api/push' && req.method === 'GET') return json({ key: env.VAPID_KEY ? publicKey(env.VAPID_KEY) : null });
    if (url.pathname === '/api/push/test' && req.method === 'POST') {
      if (Number(req.headers.get('content-length') ?? 0) > 2000) return json({ error: 'Richiesta troppo grande' }, 413);
      const sub = parseSub(((await req.json().catch(() => null)) as any)?.sub, env.PUSH_TEST_HOST);
      if (!sub || !env.VAPID_KEY) return json({ error: 'Iscrizione non valida' }, 400);
      const status = await sendPush(sub, { title: 'Notifiche attive', body: 'Ti avviserò così quando tocca a te o qualcuno ti aspetta.', url: '/' }, 'prova', env.VAPID_KEY, SITE);
      return status >= 200 && status < 300 ? json({ ok: true }) : json({ error: 'Notifica non riuscita' }, 502);
    }
    if ((url.pathname === '/api/status' || url.pathname === '/api/push') && req.method === 'POST') {
      if (Number(req.headers.get('content-length') ?? 0) > 4000) return json({ error: 'Richiesta troppo grande' }, 413);
      const b = (await req.json().catch(() => null)) as any;
      if (!validToken(b?.token) || !Array.isArray(b.codes)) return json({ error: 'Richiesta non valida' }, 400);
      const codes = [...new Set<string>(b.codes.filter((c: unknown) => typeof c === 'string' && CODE.test(c)))].slice(0, 20);
      if (url.pathname === '/api/status') {
        const all = await Promise.all(codes.map((c) => env.ROOMS.getByName(c).status(b.token).catch(() => undefined)));
        // null: la partita non esiste più. Se una risposta manca per un errore, la si omette.
        return json(Object.fromEntries(codes.map((c, i) => [c, all[i]]).filter(([, v]) => v !== undefined)));
      }
      const sub = b.sub === null ? null : parseSub(b.sub, env.PUSH_TEST_HOST);
      if (b.sub !== null && !sub) return json({ error: 'Iscrizione non valida' }, 400);
      await Promise.all(codes.map((c) => env.ROOMS.getByName(c).setPush(b.token, sub)));
      return json({ ok: true });
    }
    if (url.pathname === '/api/answer' && req.method === 'POST') {
      if (Number(req.headers.get('content-length') ?? 0) > 1000) return json({ error: 'Richiesta troppo grande' }, 413);
      const b = (await req.json().catch(() => null)) as any;
      if (!validToken(b?.token) || typeof b.code !== 'string' || !CODE.test(b.code) || (b.action !== 'withdraw' && b.action !== 'decline')) return json({ error: 'Richiesta non valida' }, 400);
      return (await env.ROOMS.getByName(b.code).answer(b.token, b.action)) ? json({ ok: true }) : json({ error: 'Partita non trovata' }, 404);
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
interface Seen { seat: Seat; at?: number; hidden?: boolean }
interface Past { at: number; scores: [number, number]; winner: Match['winner']; resigned: boolean }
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
  /** Assente nelle partite più vecchie. */
  created?: number;
  /** Partita in pausa, con il tempo che restava al turno. */
  pause?: { by: Seat; ready: [boolean, boolean]; timer: { stage: Timer['stage']; total: number; left: number } | null } | null;
  /** Pause fatte da ciascuno in questa partita: la prima è libera, le altre si chiedono. */
  pauses?: [number, number];
  ask?: { by: Seat } | null;
  /** Quando ciascuno ha dato l'ultima conferma (rivincita, prossima mano, ripresa). */
  since?: [number, number];
  /** Richieste rifiutate dall'altro, per posto: si azzerano rifacendole. */
  refused?: [boolean, boolean];
  /** Partite concluse a questo tavolo, dalla più vecchia. */
  past?: Past[];
  logged?: boolean;
  /** Iscrizioni alle notifiche, per dispositivo. */
  subs?: Record<string, PushSub>;
  /** Ultima situazione notificata, per non ripetersi, e ultimo avviso "è al tavolo" ricevuto da ciascuno. */
  told?: string;
  nudged?: [number, number];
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
    this.d = { code, match: newMatch(options, name), tokens: [token, null], timer: null, touched: Date.now(), created: Date.now(), logged: false };
    this.tell();
    await this.save();
    return true;
  }
  async info(): Promise<RoomInfo | null> {
    return this.d && { host: this.d.match.names[0], options: this.d.match.options, full: !!this.d.tokens[1], created: this.d.created ?? this.d.touched };
  }

  async fetch(req: Request): Promise<Response> {
    if (req.headers.get('upgrade') !== 'websocket') return new Response('Atteso WebSocket', { status: 426 });
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  private seen(ws: WebSocket): Seen | null {
    return ws.deserializeAttachment() as Seen | null;
  }
  private seatOf(ws: WebSocket): Seat | null {
    return this.seen(ws)?.seat ?? null;
  }
  private seatFor(d: RoomData, token: string): Seat | null {
    const s = d.tokens.indexOf(token);
    const i = s !== -1 ? s : d.extra?.findIndex((x) => x.includes(token)) ?? -1;
    return i === -1 ? null : (i as Seat);
  }
  /** Da quando il giocatore ha la partita aperta davanti; null se non sta guardando. */
  private hereSince(seat: Seat): number | null {
    let at: number | null = null;
    for (const w of this.ctx.getWebSockets()) {
      const s = this.seen(w);
      if (w.readyState === WebSocket.OPEN && s?.seat === seat && !s.hidden) at = Math.min(at ?? Infinity, s.at ?? Date.now());
    }
    return at;
  }

  async status(token: string): Promise<RoomStatus | null> {
    const d = this.d, you = d && this.seatFor(d, token);
    if (!d || you === null) return null;
    this.record(d);
    const m = d.match, opp = other(you), here = this.hereSince(opp);
    const ready = d.pause ? d.pause.ready : m.ready, asks = !!d.pause || m.status === 'handover' || m.status === 'over';
    return {
      code: d.code, rival: m.names[opp], options: m.options, status: m.status, paused: !!d.pause,
      yourTurn: m.status === 'playing' && !d.pause && m.hand?.turn === you,
      youReady: asks && ready[you], refused: asks && !ready[you] && !!d.refused?.[you],
      wait: asks && ready[opp] && !ready[you]
        ? { kind: d.pause ? 'resume' : m.status === 'over' ? 'rematch' : 'next', since: d.since?.[opp] || d.touched }
        : m.status === 'playing' && here !== null && (!d.pause || ready[you]) ? { kind: 'here', since: here } : null,
      at: d.touched, created: d.created ?? d.touched,
      past: (d.past ?? []).map((p) => ({ at: p.at, mine: p.scores[you], theirs: p.scores[opp], won: p.winner === 'draw' || p.winner === null ? null : p.winner === you, resigned: p.resigned })),
    };
  }
  /** Risposta data dalla home, senza aprire la partita. */
  async answer(token: string, action: 'withdraw' | 'decline'): Promise<boolean> {
    const d = this.d, seat = d && this.seatFor(d, token);
    if (!d || seat === null) return false;
    if (this.drop(seat, action)) await this.commit();
    return true;
  }
  /** Ritira la propria richiesta o rifiuta quella dell'altro. */
  private drop(seat: Seat, action: 'withdraw' | 'decline'): boolean {
    const d = this.d!, m = d.match, opp = other(seat);
    const ready = d.pause ? d.pause.ready : m.status === 'handover' || m.status === 'over' ? m.ready : null;
    const who = action === 'withdraw' ? seat : opp;
    if (!ready?.[who]) return false;
    ready[who] = false;
    if (action === 'decline') {
      (d.refused ??= [false, false])[opp] = true;
      this.notify(opp, m.status === 'over' ? 'Niente rivincita, per ora' : 'Non ora', `${m.names[seat]} ha rifiutato. Puoi riprovare quando vuoi.`);
    }
    return true;
  }
  async setPush(token: string, sub: PushSub | null) {
    const d = this.d;
    if (!d || this.seatFor(d, token) === null) return;
    d.subs = { ...d.subs };
    if (sub) d.subs[token] = sub;
    else delete d.subs[token];
    await this.ctx.storage.put('room', d);
  }

  /** Mette a storico la partita appena conclusa. */
  private record(d: RoomData) {
    const m = d.match;
    if (m.status !== 'over' || d.logged) return;
    // Partite finite prima che esistesse lo storico: vale l'ora dell'ultima mossa.
    const at = d.logged === false ? Date.now() : d.touched;
    d.past = [...(d.past ?? []), { at, scores: [...m.scores] as [number, number], winner: m.winner, resigned: m.resigned }].slice(-30);
    d.logged = true;
  }
  /** Avvisa un giocatore sui suoi dispositivi, se non ha già la partita davanti. */
  private notify(seat: Seat, title: string, body: string) {
    const d = this.d!, key = this.env.VAPID_KEY;
    if (!key || this.hereSince(seat) !== null) return;
    for (const token of [d.tokens[seat], ...(d.extra?.[seat] ?? [])]) {
      const sub = token && d.subs?.[token];
      if (!sub) continue;
      this.ctx.waitUntil(sendPush(sub, { title, body, url: `/p/${d.code}` }, d.code, key, SITE).then(async (status) => {
        if ((status !== 404 && status !== 410) || d.subs?.[token]?.endpoint !== sub.endpoint) return;
        delete d.subs[token];
        await this.ctx.storage.put('room', d);
      }).catch((e) => console.warn('Notifica non riuscita', String(e))));
    }
  }
  /** Dopo ogni cambiamento: è cambiato il turno, è finita la mano o si è ripartiti? */
  private tell() {
    const d = this.d!, m = d.match, was = d.told;
    const now = `${m.status}/${m.history.length}/${m.status === 'playing' ? m.hand!.turn : ''}/${m.turns ?? 0}`;
    if (now === was) return;
    d.told = now;
    if (was === undefined) return;
    const from = was.split('/')[0], name = (s: Seat) => m.names[other(s)] ?? 'Avversario';
    for (const s of [0, 1] as Seat[]) {
      const mine = m.hand?.turn === s, next = mine ? 'Tocca a te.' : `Tocca a ${name(s)}.`;
      if (m.status === 'playing' && from === 'waiting') this.notify(s, `${name(s)} è al tavolo`, `Si comincia! ${next}`);
      else if (m.status === 'playing' && from === 'over') this.notify(s, 'Si gioca la rivincita!', `${name(s)} ha accettato. ${next}`);
      else if (m.status === 'playing' && from === 'handover') this.notify(s, 'Si gioca la prossima mano', next);
      else if (m.status === 'playing' && mine) this.notify(s, 'Tocca a te', `${name(s)} ha giocato.`);
      else if (m.status === 'handover') this.notify(s, 'Mano finita', `Guarda i punti della partita con ${name(s)}.`);
      else if (m.status === 'over') this.notify(s, 'Partita finita', m.winner === 'draw' ? `Pareggio con ${name(s)}.` : m.winner === s ? `Hai vinto contro ${name(s)}!` : `Ha vinto ${name(s)}. Vuoi la rivincita?`);
    }
  }
  /** Il giocatore ha aperto la partita: riparte se era in pausa e siete pronti entrambi, altrimenti si avvisa l'altro. */
  private arrive(seat: Seat) {
    const d = this.d!, opp = other(seat);
    if (d.match.status !== 'playing') return;
    if (d.pause) return this.tryResume();
    d.nudged ??= [0, 0];
    if (this.hereSince(opp) === null && Date.now() - d.nudged[opp] > HERE_MS) {
      d.nudged[opp] = Date.now();
      this.notify(opp, `${d.match.names[seat]} è al tavolo`, d.match.hand?.turn === opp ? 'Aspetta la tua mossa.' : 'Ha ripreso la vostra partita.');
    }
  }
  private startPause(by: Seat) {
    const d = this.d!, t = d.timer;
    d.pauses ??= [0, 0];
    d.pauses[by]++;
    d.pause = { by, ready: [false, false], timer: t && { stage: t.stage, total: t.total, left: Math.max(1000, t.deadline - Date.now()) } };
    d.ask = null;
    d.timer = null;
    d.refused = [false, false];
  }
  /** Si riparte solo con entrambi pronti e davanti al tavolo, dai secondi che restavano. */
  private tryResume() {
    const d = this.d!, p = d.pause;
    if (!p || !p.ready[0] || !p.ready[1] || this.hereSince(0) === null || this.hereSince(1) === null) return;
    d.pause = null;
    if (p.timer) d.timer = { stage: p.timer.stage, total: p.timer.total, deadline: Date.now() + p.timer.left + RESUME_SECS * 1000 };
    else this.startTimer(RESUME_SECS);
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
    let seat: Seat | -1 = this.seatFor(d, msg.token) ?? -1;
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
      // L'inizio ha già il suo avviso: niente secondo "è al tavolo".
      d.nudged = [Date.now(), Date.now()];
      this.startTimer(3);
    }
    const hidden = msg.hidden === true;
    ws.serializeAttachment({ seat, at: Date.now(), hidden } satisfies Seen);
    const sub = msg.push && parseSub(msg.push, this.env.PUSH_TEST_HOST);
    if (sub) d.subs = { ...d.subs, [msg.token]: sub };
    // Tutti si erano disconnessi: il tempo era in pausa e riparte da capo.
    if (d.match.status === 'playing' && !d.timer && !d.pause) this.startTimer();
    if (!hidden) this.arrive(seat);
    await this.commit();
  }

  private async handle(ws: WebSocket, d: RoomData, seat: Seat, msg: ClientMsg) {
    const m = d.match;
    switch (msg.t) {
      case 'move': {
        if (d.pause) throw new RuleError('La partita è in pausa');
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
        if (m.status !== 'handover' || m.ready[seat]) return;
        this.confirm(m.ready, seat);
        if (m.ready[0] && m.ready[1]) {
          deal(m, rng);
          this.startTimer(3);
        } else this.notify(other(seat), `${m.names[seat]} ti aspetta`, 'Vuole giocare la prossima mano.');
        break;
      case 'rematch':
        if (m.status !== 'over' || m.ready[seat]) return;
        this.confirm(m.ready, seat);
        if (m.ready[0] && m.ready[1]) {
          startMatch(m, rng, m.starter);
          d.logged = false;
          d.pauses = [0, 0];
          this.startTimer(3);
        } else this.notify(other(seat), `${m.names[seat]} ti aspetta`, 'Vuole la rivincita.');
        break;
      case 'seen': {
        const s = this.seen(ws)!;
        if (typeof msg.on !== 'boolean' || msg.on === !s.hidden) return;
        ws.serializeAttachment({ seat, at: Date.now(), hidden: !msg.on } satisfies Seen);
        if (msg.on) this.arrive(seat);
        break;
      }
      case 'pause':
        if (m.status !== 'playing' || d.pause || d.ask) return;
        if (d.pauses?.[seat]) {
          d.ask = { by: seat };
          this.notify(other(seat), `${m.names[seat]} chiede una pausa`, 'Apri la partita per rispondere.');
        } else this.startPause(seat);
        break;
      case 'pause-cancel':
        if (d.ask?.by !== seat) return;
        d.ask = null;
        break;
      case 'pause-answer':
        if (d.ask?.by !== other(seat) || m.status !== 'playing') return;
        if (msg.ok === true) this.startPause(d.ask.by);
        else d.ask = null;
        break;
      case 'resume':
        if (!d.pause || d.pause.ready[seat]) return;
        this.confirm(d.pause.ready, seat);
        this.tryResume();
        if (d.pause) this.notify(other(seat), `${m.names[seat]} ti aspetta`, 'Vuole riprendere la partita in pausa.');
        break;
      case 'withdraw':
      case 'decline':
        if (!this.drop(seat, msg.t)) return;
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
        d.pause = null;
        break;
      case 'react':
        if (d.pause || !Number.isInteger(msg.i) || !REACTIONS[msg.i]) return;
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

  private confirm(ready: [boolean, boolean], seat: Seat) {
    ready[seat] = true;
    (this.d!.since ??= [0, 0])[seat] = Date.now();
    this.d!.refused = [false, false];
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
    const d = this.d!;
    this.record(d);
    if (d.match.status !== 'playing') d.ask = null;
    this.tell();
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
      if (s === null) continue;
      const base = viewFor(d.match, s), p = d.pause;
      this.send(w, { t: 'state', view: {
        ...base, ...(p && { hand: null, ev: null }),
        code: d.code, online, timer, react: this.reactFor(s), reactLeft: this.reactLeft(s),
        paused: p ? { by: p.by, ready: p.ready, here: this.hereSince(other(s)) !== null } : null,
        ask: d.ask ?? null, freePause: !d.pauses?.[s], refused: !!d.refused?.[s], created: d.created ?? d.touched,
      } });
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

/** Vuota: i tavoli da tre e da quattro esistono già su Cloudflare, e senza questa classe il ripristino verrebbe rifiutato. I loro dati restano. */
export class Table extends DurableObject<Env> {
  async fetch() { return new Response('Non disponibile', { status: 404 }); }
  async alarm() {}
}
