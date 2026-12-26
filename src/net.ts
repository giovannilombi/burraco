import type { ClientMsg, ServerMsg } from '../shared/protocol';
import { prefs, token } from './prefs';
import { pushSub } from './push';

export type NetStatus = 'connecting' | 'open' | 'lost' | 'closed';

export class Connection<In extends { t: string } = ServerMsg, Out extends { t: string } = ClientMsg> {
  private ws: WebSocket | null = null;
  private tries = 0;
  private dead = false;
  private retry = 0;
  private beat = 0;
  private lastPong = 0;
  private watch = 0;

  constructor(private code: string, private link: string | undefined, private onMsg: (m: In) => void, private onStatus: (s: NetStatus) => void, private path = 'rooms') {
    this.open();
    this.beat = window.setInterval(this.ping, 15000);
    document.addEventListener('visibilitychange', this.wake);
    addEventListener('online', this.wake);
  }
  private open() {
    clearTimeout(this.retry);
    this.onStatus(this.tries ? 'lost' : 'connecting');
    const ws = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/api/${this.path}/${this.code}/ws`);
    this.ws = ws;
    // Se non arriva la partita entro pochi secondi il collegamento è appeso: si ricomincia.
    clearTimeout(this.watch);
    this.watch = window.setTimeout(() => { if (ws === this.ws && !this.dead) this.reopen(); }, 6000);
    ws.onopen = () => {
      this.lastPong = Date.now();
      ws.send(JSON.stringify({ t: 'hello', token, name: prefs.name, link: this.link, hidden: document.hidden, push: pushSub() }));
    };
    ws.onmessage = (e) => {
      if (ws !== this.ws) return;
      this.lastPong = Date.now();
      if (e.data === 'pong') return;
      clearTimeout(this.watch);
      const m: In = JSON.parse(e.data);
      if (m.t === 'full' || m.t === 'gone' || m.t === 'badlink') this.close();
      else {
        this.tries = 0;
        this.onStatus('open');
      }
      this.onMsg(m);
    };
    ws.onclose = () => {
      if (ws !== this.ws || this.dead) return;
      clearTimeout(this.watch);
      this.onStatus('lost');
      this.retry = window.setTimeout(() => this.open(), Math.min(500 * 2 ** this.tries++, 8000));
    };
  }
  private ping = () => {
    if (this.dead || this.ws?.readyState !== WebSocket.OPEN) return;
    if (Date.now() - this.lastPong > 35000) this.reopen();
    else this.ws.send('ping');
  };
  private reopen() {
    const old = this.ws;
    this.ws = null;
    old?.close();
    this.tries = 1;
    this.open();
  }
  /** Android sospende i socket in background: al ritorno si verifica subito la connessione. */
  private wake = () => {
    if (this.dead) return;
    // Il server manda le notifiche solo a chi non ha la partita davanti.
    this.raw({ t: 'seen', on: !document.hidden });
    if (document.hidden) return;
    if (this.ws?.readyState !== WebSocket.OPEN) return this.reopen();
    const t = Date.now();
    this.ws.send('ping');
    window.setTimeout(() => {
      if (!this.dead && this.lastPong < t) this.reopen();
    }, 2500);
  };
  send(m: Out): boolean { return this.raw(m); }
  private raw(m: unknown): boolean {
    if (this.ws?.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(m));
    return true;
  }
  close() {
    this.dead = true;
    clearInterval(this.beat);
    clearTimeout(this.retry);
    clearTimeout(this.watch);
    document.removeEventListener('visibilitychange', this.wake);
    removeEventListener('online', this.wake);
    this.ws?.close();
    this.onStatus('closed');
  }
}
