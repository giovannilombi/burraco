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


const A = await open(360, 740, true), B = await open(1280, 720, false, 1);
await A.goto(BASE); await A.getByText('Crea una partita').click(); await A.getByLabel('Il tuo nome').fill('Giovanni');
await A.getByRole('button', { name: /Chiusure/ }).click(); await A.getByRole('radio', { name: '60 secondi' }).click(); await A.getByText('Crea e invita').click();
await A.waitForSelector('.link'); const code = A.url().split('/').pop()!;
await B.goto(A.url()); await B.getByLabel('Il tuo nome').fill('Anna'); await B.getByText('Entra e gioca').click();
await A.waitForSelector('.hand .card'); await wait(1500);
const bots = [new Bot(code, await token(A)), new Bot(code, await token(B))];
while (!bots[0].view || !bots[1].view) await wait(20);
const synced = async () => { while (bots[0].view.ev!.n !== bots[1].view.ev!.n) await wait(5); };
const cur = () => bots.find((q) => q.view.you === q.view.hand!.turn)!;
const quick = async () => { await synced(); const q = cur(); await q.move({ t: 'draw' }); const h = q.view.hand!.mine; await q.move({ t: 'discard', card: h.find((c) => !isWild(c))! }); await synced(); };
for (let i = 0; i < 30; i++) await quick();
if (cur() !== bots[0]) await quick();
await wait(2800); await shot(A, '30-monte'); await shot(B, '30-monte-pc');
await A.getByRole('button', { name: /Raccogli/ }).click(); await wait(900); await shot(A, '31-mano');
let hand = bots[0].view.hand!.mine, tri: number[] | null = null;
for (const a of hand) for (const c of hand) for (const d of hand) if (!tri && a < c && c < d && !isWild(a) && !isWild(c) && !isWild(d) && arrange([a, c, d])) tri = [a, c, d];
for (const c of tri!) { const q = (await A.locator(`.hand [data-c="${c}"]`).boundingBox())!; await A.touchscreen.tap(q.x + 6, q.y + 12); await wait(220); }
await shot(A, '32-scelte');
await A.getByRole('button', { name: 'Cala', exact: true }).click(); await wait(500);
ok(bots[0].view.hand!.melds[0].length === 1, 'calata con il tocco');
ok(await A.locator('.zone.mine .laid').count() === 3 && await B.locator('.zone.theirs .laid').count() === 3, 'carte appena calate evidenziate per entrambi');
await shot(A, '34-calate'); await wait(2600);
const before = bots[0].view.hand!.mine.length;
const last = (await A.locator('.zone.mine .laid').first().boundingBox())!;
await A.touchscreen.tap(last.x + 10, last.y + 6); await wait(120); await shot(B, '35-ripresa-pc'); for (let i = 0; i < 100 && bots[0].view.hand!.melds[0].length; i++) await wait(50);
await wait(400);
ok(bots[0].view.hand!.melds[0].length === 0 && bots[0].view.hand!.mine.length === before + 3, 'tocco: carte riprese in mano');
await A.evaluate(() => document.querySelectorAll('.hand .sel').length).then((n) => ok(n === 0, 'nessuna selezione residua'));
await bots[0].move({ t: 'meld', cards: tri! }); await wait(400);
const n1 = bots[0].view.hand!.mine.length;
await A.waitForSelector('.sheet.alert', { timeout: 70000 }); await shot(A, '33-tempo'); await wait(400);
await A.getByRole('button', { name: 'OK' }).click();
for (let i = 0; i < 100 && bots[0].view.timer?.stage !== 'extra'; i++) await wait(50);
ok(bots[0].view.timer!.stage === 'extra' && bots[0].view.timer!.left > 13000, 'OK concede 15 secondi');
await wait(15500); await synced();
ok(cur() === bots[1] && bots[0].view.hand!.mine.length === n1 - 1, 'il sistema scarta alla fine dei secondi extra');
const n2 = bots[1].view.hand!.mine.length, st = bots[1].view.hand!.stock;
await B.waitForSelector('.sheet.alert', { timeout: 70000 }); await shot(B, '33-tempo-pc'); await wait(11000); await synced();
ok(cur() === bots[0] && bots[1].view.hand!.stock === st - 1 && bots[1].view.hand!.mine.length === n2, 'senza OK il sistema pesca e scarta');
console.log('errori', errors); await b.close(); process.exit(errors.length ? 1 : 0);
