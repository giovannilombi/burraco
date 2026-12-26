// Giocatori automatici per le prove dei tavoli da tre e da quattro: parlano col server come l'app.
import { arrange, discardProblem, extend, finishProblem, type Move } from '../shared/engine';
import { isWild, type Card } from '../shared/cards';
import type { TableMsg, TableOptions, TableReply, TableView } from '../shared/tavolo';


export const U = process.env.BASE ?? 'http://localhost:8787';
export const ok = (c: unknown, m: string) => { if (!c) throw new Error('FALLITO: ' + m); console.log('ok', m); };
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const post = async (path: string, body: unknown) => { const r = await fetch(U + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, body: (await r.json()) as any }; };

export class P {
  ws!: WebSocket; view!: TableView; raw = ''; errs: string[] = []; last: TableReply | null = null; other: string[] = [];
  constructor(public name: string, public code: string, public token: string = crypto.randomUUID()) {}
  async open(hidden = false, link?: string) {
    this.ws = new WebSocket(`${U.replace('http', 'ws')}/api/tavoli/${this.code}/ws`);
    this.ws.onmessage = (e) => {
      const m = JSON.parse(e.data as string) as TableReply;
      this.last = m;
      if (m.t === 'state') { this.view = m.view; this.raw = e.data as string; } else if (m.t === 'err') this.errs.push(m.msg); else this.other.push(m.t);
    };
    await new Promise((r) => { this.ws.onopen = r; });
    this.send({ t: 'hello', token: this.token, name: this.name, hidden, link });
    for (let i = 0; i < 100 && !this.last; i++) await sleep(20);
    return this;
  }
  send(m: TableMsg | { t: string }) { this.ws.send(JSON.stringify(m)); }
  async close() { this.ws.close(); this.last = null; await sleep(120); }
}
export const until = async (f: () => unknown, what: string, ms = 5000) => { for (let t = 0; t < ms; t += 20) { if (f()) return; await sleep(20); } throw new Error('Non arriva: ' + what); };
export const O = (o: Partial<TableOptions>): TableOptions => ({ kind: 'solo', mode: { type: 'single' }, turnSecs: 0, ...o });
export async function table(o: TableOptions, names: string[]) {
  const host = new P(names[0], '');
  const r = await post('/api/tavoli', { name: names[0], options: o, token: host.token });
  host.code = r.body.code;
  await host.open();
  const all = [host];
  for (const n of names.slice(1)) all.push(await new P(n, host.code).open());
  await until(() => all.every((p) => p.view?.names.every(Boolean)), 'tavolo al completo');
  return all;
}
/** Prossima mossa, decisa solo da ciò che questo giocatore vede. */
export function think(v: TableView): Move {
  const h = v.hand!, s = h.side[v.you], melds = h.melds[s], took = h.took[s];
  if (h.phase === 'draw') return h.pile.length > 3 ? { t: 'take' } : { t: 'draw' };
  const rest = (cs: Card[]) => h.mine.filter((c) => !cs.includes(c));
  for (const c of h.mine) for (const m of melds) {
    const x = extend(m, [c]);
    if (x && !finishProblem(rest([c]), melds.map((o) => (o.id === m.id ? x : o)), took, h.forbidden)) return { t: 'add', meld: m.id, cards: [c] };
  }
  for (let i = 0; i < h.mine.length; i++) for (let j = i + 1; j < h.mine.length; j++) for (let k = j + 1; k < h.mine.length; k++) {
    const cards = [h.mine[i], h.mine[j], h.mine[k]], a = arrange(cards);
    if (a && !finishProblem(rest(cards), [...melds, { ...a, id: -1 }], took, h.forbidden)) return { t: 'meld', cards };
  }
  const good = h.mine.filter((c) => !discardProblem(c, h.mine, melds, took, h.forbidden));
  return { t: 'discard', card: good.find((c) => !isWild(c)) ?? good[0] };
}
/** Gioca finché la condizione è vera, controllando a ogni mossa che nessuno riceva carte altrui. */
export async function play(all: P[], go: () => boolean) {
  let moves = 0;
  while (go()) {
    const v = all[0].view, p = all.find((x) => x.view.you === v.hand!.turn)!, before = p.view.ev!.n;
    for (const a of all) for (const b of all) if (a !== b) {
      const h = a.view.hand!, seen = [...h.mine, ...h.pile, ...h.melds.flat().flatMap((m) => m.cards), ...h.drawn, ...h.laid];
      if (seen.some((c) => b.view.hand!.mine.includes(c))) throw new Error('Carte altrui visibili');
      if (h.counts[b.view.you] !== b.view.hand!.mine.length) throw new Error('Conteggio sbagliato');
    }
    p.send({ t: 'move', move: think(p.view) });
    await until(() => p.errs.length || all.every((x) => x.view.ev!.n > before), 'mossa');
    if (p.errs.length) throw new Error(p.errs.join());
    moves++;
  }
  return moves;
}
export const status = (all: P[]) => all[0].view.status;

