// Prova end-to-end con due browser reali e un bot che gioca al posto loro.
import { chromium, type Page } from 'playwright';
import { arrange, extend, type Move, type View } from '../shared/engine';
import { isWild } from '../shared/cards';

const BASE = process.env.BASE ?? 'http://localhost:8787';
const OUT = process.env.OUT!;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ok = (c: unknown, m: string) => { if (!c) throw new Error('FALLITO: ' + m); console.log('ok', m); };

class Bot {
  view!: View; ws: WebSocket; n = 0;
  constructor(code: string, token: string) {
    this.ws = new WebSocket(`${BASE.replace('http', 'ws')}/api/rooms/${code}/ws`);
    this.ws.onopen = () => this.ws.send(JSON.stringify({ t: 'hello', token, name: 'x' }));
    this.ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.t === 'state') this.view = m.view; this.n++; };
  }
  async do(m: any) { const n = this.n; this.ws.send(JSON.stringify(m)); while (this.n === n) await wait(4); }
  move(move: Move) { return this.do({ t: 'move', move }); }
  async turn() {
    const me = this.view.you, mine = () => this.view.status === 'playing' && this.view.hand!.turn === me;
    await this.move(Math.random() < 0.55 && this.view.hand!.pile.length ? { t: 'take' } : { t: 'draw' });
    for (let again = true; again && mine();) {
      again = false;
      const h = this.view.hand!, hand = h.mine;
      const tryIt = async (mv: Move) => { const b = this.view.ev!.n; await this.move(mv); return this.view.ev!.n !== b; };
      a: for (const c of hand) for (const x of h.melds[me]) if (extend(x, [c]) && await tryIt({ t: 'add', meld: x.id, cards: [c] })) { again = true; break a; }
      if (again) continue;
      b: for (let i = 0; i < hand.length; i++) for (let j = i + 1; j < hand.length; j++) for (let k = j + 1; k < hand.length; k++) {
        const t = [hand[i], hand[j], hand[k]];
        if (arrange(t) && t.filter(isWild).length < 1 && await tryIt({ t: 'meld', cards: t })) { again = true; break b; }
      }
    }
    if (mine()) for (const c of [...this.view.hand!.mine].sort((a, b) => +isWild(a) - +isWild(b))) {
      await this.move({ t: 'discard', card: c });
      if (!mine()) break;
    }
  }
}
const b = await chromium.launch({ channel: 'chrome' });
const errors: string[] = [];
const open = async (w: number, h: number, touch: boolean, scale = 2) => {
  const c = await b.newContext({ viewport: { width: w, height: h }, hasTouch: touch, isMobile: touch, deviceScaleFactor: scale, locale: 'it-IT' });
  const p = await c.newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  return p;
};
const token = (p: Page) => p.evaluate(() => JSON.parse(localStorage.getItem('burraco.token')!));
const shot = (p: Page, n: string) => p.screenshot({ path: `${OUT}/${n}.png` });

const A = await open(412, 915, true), B = await open(1440, 900, false, 1);
await A.goto(BASE); await wait(900); await shot(A, '01-home');
await A.getByText('Crea una partita').click();
await A.getByLabel('Il tuo nome').fill('Giovanni');
await A.getByRole('button', { name: /3005/ }).click();
await wait(300); await shot(A, '02-nuova');
await A.getByText('Crea e invita').click();
await A.waitForSelector('.link'); await wait(900); await shot(A, '03-lobby');
const url = A.url(), code = url.split('/').pop()!;
await B.goto(url); await B.getByLabel('Il tuo nome').fill('Anna'); await shot(B, '04-invito');
await B.getByText('Entra e gioca').click();
await A.waitForSelector('.hand .card'); await wait(1600);
await shot(A, '05-inizio');
ok(await A.locator('.hand .card').count() >= 11, 'mano distribuita');

const C = await open(412, 915, true);
await C.goto(url); await C.waitForSelector('text=Tavolo al completo'); ok(true, 'terzo giocatore bloccato');
await C.context().close();

// Gesti sulla mano
// La terza carta da sinistra: l'ordine nel DOM non è quello visibile.
const third = await A.evaluate(() => [...document.querySelectorAll<HTMLElement>('.hand .card')].find((e) => e.style.zIndex === '2')!.dataset.c);
const card = A.locator(`.hand [data-c="${third}"]`), box = (await card.boundingBox())!;
const x = box.x + 10, y = box.y + 30;
await A.mouse.move(x, y); await A.mouse.down(); await wait(550); await A.mouse.up();
ok(await A.locator('.hand .card.marked').count() === 1, 'pressione lunga segna lo scarto');
const orderOf = () => A.evaluate(() => [...document.querySelectorAll<HTMLElement>('.hand .card')].sort((a, b) => +a.style.zIndex - +b.style.zIndex).map((e) => e.dataset.c).join());
const o1 = await orderOf();
await A.mouse.move(x, y); await A.mouse.down(); await A.mouse.move(x + 60, y, { steps: 5 }); await A.mouse.move(x + 150, y, { steps: 5 }); await shot(A, '06-trascina'); await A.mouse.up(); await wait(250);
ok(o1 !== await orderOf(), 'trascinamento riordina');
await A.getByText('Pinelle a parte').click(); await A.getByRole('button', { name: 'Scala' }).click(); await wait(300); await shot(A, '07-scala');

const bots = [new Bot(code, await token(A)), new Bot(code, await token(B))];
while (!bots[0].view || !bots[1].view) await wait(20);
const synced = async () => { while (bots[0].view.ev!.n !== bots[1].view.ev!.n || bots[0].view.status !== bots[1].view.status) await wait(5); };
const cur = () => bots.find((q) => q.view.you === q.view.hand!.turn)!;
// Un turno giocato dall'interfaccia: pesca e scarta trascinando sul monte
if (cur() !== bots[0]) await cur().turn();
await A.getByRole('button', { name: 'Pesca', exact: true }).click(); await wait(500);
const pb = (await A.locator('.pile').boundingBox())!;
const plain = A.locator('.hand .card:not(.wild)').first(), cb = (await plain.boundingBox())!;
await A.mouse.move(cb.x + 8, cb.y + 20); await A.mouse.down(); await A.mouse.move(pb.x + 60, pb.y + 100, { steps: 4 }); await A.mouse.move(pb.x + 60, pb.y + 30, { steps: 6 }); await shot(A, '08-scarto'); await A.mouse.up();
await wait(500);
ok(bots[0].view.hand!.turn !== bots[0].view.you, 'scarto trascinato sul monte');

let hands = 0, t = 0, mid = 0;
while (hands < 2) {
  await synced();
  if (bots[0].view.status === 'handover') {
    hands++; await wait(1700); await shot(A, `20-risultato${hands}`);
    if (hands === 1) await shot(B, '21-risultato-pc');
    await A.getByRole('button', { name: 'Prossima mano' }).click();
    await B.waitForSelector('text=Giovanni ti aspetta per la prossima mano'); await A.waitForSelector('text=Ora tocca a Anna confermare');
    if (hands === 1) { ok(true, 'chi aspetta e chi è atteso lo vedono'); await wait(600); await shot(A, '60-pronto'); await shot(B, '61-atteso-pc'); }
    await B.getByRole('button', { name: 'Prossima mano' }).click();
    while (bots[0].view.status === 'handover') await wait(20);
    await wait(1500); continue;
  }
  if (bots[0].view.status === 'over') break;
  await cur().turn(); t++;
  const h = bots[0].view.hand!;
  const big = Math.max(...h.melds.map((m) => m.length));
  if (bots[0].view.status === 'playing' && ((mid === 0 && t === 8) || (mid === 1 && big >= 6) || (mid === 2 && h.stock < 14) || (mid === 3 && Math.max(...h.melds.map((m) => m.length)) >= 8))) {
    mid++; await wait(3000);
    await shot(A, `10-medio${mid}`); await shot(B, `11-medio${mid}-pc`);
    if (mid === 2) {
      await A.setViewportSize({ width: 360, height: 640 }); await wait(400); await shot(A, '12-piccolo');
      await A.setViewportSize({ width: 800, height: 360 }); await wait(400); await shot(A, '13-orizzontale');
      await A.setViewportSize({ width: 412, height: 915 });
      for (const th of ['notte', 'chiaro']) { await B.evaluate((x) => { document.documentElement.dataset.theme = x; }, th); await A.evaluate((x) => { document.documentElement.dataset.theme = x; }, th); await wait(200); await shot(B, `14-${th}-pc`); await shot(A, `14-${th}`); }
      for (const p of [A, B]) await p.evaluate(() => { document.documentElement.dataset.theme = 'verde'; });
    }
  }
  if (t > 600) throw new Error('partita troppo lunga');
}
await A.reload(); await A.waitForSelector('.hand .card'); ok(true, 'ricarica e rientro in partita');

// Cambio dispositivo
await A.getByRole('button', { name: 'Menu' }).click(); await A.getByText('Cambia dispositivo').click();
await A.waitForSelector('.qr svg'); await wait(300); await shot(A, '40-dispositivo');
const link = (await A.locator('.sheet .code-big').getAttribute('data-url'))!;
const D = await open(1280, 720, false, 1);
await D.goto(link); await D.waitForSelector('.hand .card'); await wait(400);
const handOf = (p: Page) => p.evaluate(() => [...document.querySelectorAll<HTMLElement>('.hand .card')].map((e) => e.dataset.c).sort().join());
ok(await handOf(D) === await handOf(A), 'secondo dispositivo: stessa mano'); ok(!D.url().includes('#'), 'codice tolto dall’indirizzo');
ok(await A.locator('.sheet').count() === 0, 'primo dispositivo avvisato');
await D.reload(); await D.waitForSelector('.hand .card'); ok(true, 'secondo dispositivo rientra senza link');
const E = await open(412, 915, true);
await E.goto(link); await E.waitForSelector('text=Codice non valido'); ok(true, 'link usabile una volta sola');
// Dal telefono al Mac: codice scritto a mano nella home
await A.getByRole('button', { name: 'Menu' }).click(); await A.getByText('Cambia dispositivo').click(); await A.waitForSelector('.code-big');
const typed = (await A.locator('.code-big').textContent())!;
const M = await open(1440, 900, false, 1); await M.goto(BASE);
await M.getByText('Continua da un altro dispositivo').click(); await M.getByLabel('Codice', { exact: true }).pressSequentially(typed.toLowerCase()); await wait(500); await shot(M, '41-codice-pc');
await M.getByText('Riprendi la partita').click(); await M.waitForSelector('.hand .card'); await wait(400);
ok(await handOf(M) === await handOf(A), 'codice breve: dal telefono al Mac');
// Cinque tentativi sbagliati annullano il codice
await A.getByRole('button', { name: 'Menu' }).click(); await A.getByText('Cambia dispositivo').click(); await A.waitForSelector('.code-big');
const right = (await A.locator('.code-big').textContent())!.split('-')[1];
const attempt = (link: string) => new Promise<string>((res) => { const w = new WebSocket(`${BASE.replace('http', 'ws')}/api/rooms/${code}/ws`); w.onopen = () => w.send(JSON.stringify({ t: 'hello', token: crypto.randomUUID(), name: 'x', link })); w.onmessage = (e) => { res(JSON.parse(e.data).t); w.close(); }; });
for (let i = 0; i < 5; i++) await attempt('0000');
ok(await attempt(right) === 'badlink', 'cinque errori annullano il codice');
await A.locator('.sheet .icon').click();
const nB = await handOf(B); await A.getByRole('button', { name: 'Menu' }).click(); await A.getByText('Cambia dispositivo').click(); await A.waitForSelector('.qr svg');
await B.goto((await A.locator('.sheet .code-big').getAttribute('data-url'))!); await B.waitForSelector('.hand .card'); await wait(300);
ok(await handOf(B) === nB, 'l’avversario che apre il link vede solo le proprie carte');
console.log('turni', t, 'errori', errors);
await b.close(); process.exit(errors.length ? 1 : 0);
