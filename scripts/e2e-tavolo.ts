// Tre e quattro giocatori nel browser vero, su telefoni da 5 e 6,5 pollici e sul computer.
// Uso: OUT=cartella-screenshot [BASE=https://…] sh scripts/e2e.sh e2e-tavolo
import { chromium, type Page } from 'playwright';
import type { TableOptions } from '../shared/tavolo';
import { O, ok, P, play, sleep, until } from './tavolo-lib';

const U = process.env.BASE ?? 'http://localhost:8787', OUT = process.env.OUT;
const SIZES = [[360, 640], [412, 915], [1440, 820], [360, 740]] as const;
const b = await chromium.launch({ channel: 'chrome' });
let errors = 0;
async function page(i: number, name: string) {
  const [width, height] = SIZES[i], token = crypto.randomUUID();
  const c = await b.newContext({ viewport: { width, height }, hasTouch: width < 900, deviceScaleFactor: 2 });
  await c.addInitScript(([t, n]) => { if (location.protocol !== 'about:' && !localStorage.getItem('burraco.token')) { localStorage.setItem('burraco.token', JSON.stringify(t)); localStorage.setItem('burraco.prefs', JSON.stringify({ name: n })); } }, [token, name]);
  const p = await c.newPage();
  p.on('pageerror', (e) => { errors++; console.log('ERRORE PAGINA', name, e.message); });
  p.on('console', (m) => { if (m.type() === 'error' && !/404|Failed to load/.test(m.text())) { errors++; console.log('ERRORE CONSOLE', name, m.text()); } });
  return { p, token, name };
}
type Pg = Awaited<ReturnType<typeof page>>;
const shot = (x: Pg, n: string) => OUT && x.p.waitForTimeout(450).then(() => x.p.screenshot({ path: `${OUT}/${n}.png` }));
/** Niente scorrimenti di lato, niente combinazioni tagliate, testo leggibile. */
async function check(x: Pg, what: string) {
  const r = await x.p.evaluate(() => {
    const bad: string[] = [], W = innerWidth, H = innerHeight;
    if (document.documentElement.scrollWidth > W + 1) bad.push(`pagina larga ${document.documentElement.scrollWidth}`);
    for (const z of document.querySelectorAll<HTMLElement>('.tavolo .zone')) {
      const a = z.getBoundingClientRect();
      if (z.classList.contains('list')) bad.push('riassunto');
      for (const m of z.querySelectorAll('.meld')) { const q = m.getBoundingClientRect(); if (q.right > a.right + 1 || q.bottom > a.bottom + 1 || q.left < a.left - 1) bad.push(`combinazione fuori ${Math.round(q.bottom - a.bottom)} ${Math.round(q.right - a.right)}`); }
    }
    for (const s of ['.bar.me', '.hand', '.sorter', '.cells', '.center']) { const q = document.querySelector(s)?.getBoundingClientRect(); if (q && (q.bottom > H + 1 || q.right > W + 1 || q.top < -1)) bad.push(`${s} fuori`); }
    for (const e of document.querySelectorAll<HTMLElement>('.act, .sorter button, .cell .count, .wait')) if (e.scrollWidth > e.clientWidth + 1 && !e.classList.contains('wait')) bad.push(`tagliato: ${e.textContent}`);
    return bad;
  });
  if (r.length) { errors++; console.log('PROBLEMA', what, x.name, [...new Set(r)].join('; ')); }
}
const forAll = async (all: Pg[], f: (x: Pg, i: number) => Promise<unknown>) => { await Promise.all(all.map(f)); };

async function start(names: string[], kind: TableOptions['kind'], extra: (p: Page) => Promise<unknown> = async () => {}) {
  const all = await Promise.all(names.map((n, i) => page(i, n))), A = all[0].p;
  await A.goto(U);
  await A.getByText('Crea una partita').click();
  await A.getByRole('radio', { name: kind === 'pairs' ? '4' : '3', exact: true }).click();
  if (kind === 'ally') await A.getByRole('radio', { name: 'Con alleanza' }).click();
  await extra(A);
  await shot(all[0], `${kind}-0-nuova`);
  await A.getByText('Crea e invita').click();
  await A.waitForSelector('.link');
  await shot(all[0], `${kind}-1-invito`);
  for (const x of all.slice(1)) {
    await x.p.goto(A.url());
    await x.p.getByText('Siediti al tavolo').waitFor();
    if (x === all[1]) await shot(x, `${kind}-2-entra`);
    await x.p.getByText('Siediti al tavolo').click();
    await x.p.waitForSelector('.lobby, .hand .card');
  }
  return all;
}
/** Robot che giocano dagli stessi posti dei browser, per arrivare in fretta a metà mano. */
const robots = async (all: Pg[]) => { const code = all[0].p.url().slice(-6); return Promise.all(all.map((x) => new P(x.name, code, x.token).open())); };
const turnOf = (all: Pg[], r: P[]) => all[r.findIndex((p) => p.view.you === p.view.hand!.turn)];

// ── In quattro ───────────────────────────────────────────────────────────────
{
  const all = await start(['Anna', 'Marco', 'Giulia', 'Lucia'], 'pairs'), [A, M, G, L] = all;
  await A.p.getByText('Inizia la partita').waitFor();
  await forAll(all, (x, i) => shot(x, `pairs-3-posti-${i}`) as Promise<unknown>);
  ok(await M.p.getByText('Giochi in coppia con Lucia').count() === 1, 'il compagno è chi siede di fronte');
  await A.p.getByRole('button', { name: /^Marco/ }).click();
  await A.p.getByRole('button', { name: /^Giulia/ }).click();
  await A.p.getByText('Giochi in coppia con Marco').waitFor(); await G.p.getByText('Giochi in coppia con Lucia').waitFor(); ok(true, 'chi ha creato scambia due persone');
  await A.p.getByText('Inizia la partita').click();
  await forAll(all, (x) => x.p.waitForSelector('.hand .card'));
  const R = await robots(all);
  await forAll(all, (x, i) => shot(x, `pairs-4-inizio-${i}`) as Promise<unknown>); await forAll(all, (x) => check(x, 'inizio'));
  ok(await A.p.locator('.cell.vs').count() === 2 && await A.p.locator('.cell.ally').count() === 1, 'due avversari su fondo chiaro, il compagno no');
  // Un turno intero dall'interfaccia
  const t = turnOf(all, R);
  await t.p.getByRole('button', { name: 'Pesca', exact: true }).click(); await t.p.waitForTimeout(500);
  await t.p.locator('.hand .card:not(.wild)').first().click({ position: { x: 6, y: 14 } });
  await t.p.getByRole('button', { name: /^Scarta/ }).click(); await t.p.getByText(/^Tocca a/).first().waitFor(); ok(true, 'turno giocato dall’interfaccia');
  // Emoticon: le vedono tutti, con il nome
  await M.p.getByRole('button', { name: 'Manda una reazione' }).click(); await shot(M, 'pairs-5-emoticon'); await M.p.getByRole('button', { name: 'Manda 😂' }).click();
  await A.p.locator('.floats.named').waitFor(); await A.p.waitForTimeout(500); if (OUT) await A.p.screenshot({ path: `${OUT}/pairs-6-emoticon-ricevuta.png` });
  ok(await G.p.locator('.floats.named small').innerText() === 'Marco' && await L.p.locator('.floats.named').count() === 1, 'emoticon vista da tutti, con il nome');
  const deep = async (r: P[], stocks: number[]) => {
    for (const stock of stocks) {
      await play(r, () => r[0].view.status === 'playing' && r[0].view.hand!.stock > stock);
      if (r[0].view.status !== 'playing') break;
      await sleep(500); await forAll(all, (x) => check(x, `tallone ${stock}`)); await forAll(all, (x, i) => shot(x, `pairs-7-mano${stock}-${i}`) as Promise<unknown>);
    }
  };
  await deep(R, [34]);
  {
    const m = M.p;
    await m.getByRole('button', { name: 'Menu' }).click(); await shot(M, 'pairs-8-menu'); await m.getByRole('button', { name: 'Metti in pausa' }).click();
    await forAll(all, (x) => x.p.waitForSelector('.pause')); ok((await Promise.all(all.map((x) => x.p.locator('.card').count()))).every((n) => n === 0), 'in pausa nessuna carta su nessuno schermo'); await shot(A, 'pairs-9-pausa');
    for (const r of R) await r.close();
    for (const x of all) await x.p.getByRole('button', { name: 'Riprendi' }).click();
    await A.p.waitForSelector('.count-in'); await forAll(all, (x) => x.p.waitForSelector('.hand .card')); ok(true, 'si riprende con quattro conferme');
    // Una persona abbandona, poi torna
    await L.p.getByRole('button', { name: 'Menu' }).click(); await L.p.getByRole('button', { name: 'Abbandona la partita' }).click(); await shot(L, 'pairs-10-abbandona'); await L.p.getByRole('button', { name: 'Abbandona', exact: true }).click();
    await A.p.getByRole('heading', { name: 'Manca Lucia' }).waitFor(); await shot(A, 'pairs-11-manca'); await L.p.getByText('Sono al tavolo adesso').waitFor({ timeout: 10000 }); await shot(L, 'pairs-12-home');
    for (const x of [A, M, G]) await x.p.getByRole('button', { name: 'Ci sono, riprendiamo' }).click();
    // Chi ha lasciato il tavolo lo ritrova nella home, con gli altri che aspettano
    await L.p.getByText('Vogliono riprendere la partita in pausa').waitFor({ timeout: 12000 }); await shot(L, 'pairs-13-ti-aspettano');
    await L.p.getByRole('button', { name: 'Entra e riprendi' }).click(); await forAll(all, (x) => x.p.waitForSelector('.hand .card')); ok(true, 'chi torna rientra dalla home e si riparte');
    const R2 = await robots(all); await deep(R2, [24, 14, 5]); await play(R2, () => R2[0].view.status === 'playing'); for (const r of R2) await r.close();
  }
  await forAll(all, (x) => x.p.waitForSelector('.sheet.result')); await forAll(all, (x, i) => shot(x, `pairs-14-risultato-${i}`) as Promise<unknown>);
  await A.p.getByRole('button', { name: 'Prossima mano' }).click(); await M.p.getByText('Anna ti aspetta per la prossima mano').waitFor(); await shot(M, 'pairs-15-aspetta');
  for (const x of [M, G, L]) await x.p.getByRole('button', { name: 'Prossima mano' }).click();
  await forAll(all, (x) => x.p.waitForSelector('.act, .wait')); await A.p.locator('.sheet.result').waitFor({ state: 'detached' }); ok(true, 'prossima mano con quattro sì');
  for (const x of all) await x.p.context().close();
}

// ── In tre ───────────────────────────────────────────────────────────────────
for (const kind of ['solo', 'ally'] as const) {
  const all = await start(['Anna', 'Marco', 'Giulia'], kind, async (p) => { await p.getByRole('button', { name: kind === 'ally' ? /^2005/ : /Libero/ }).click(); if (kind === 'ally') await p.getByText('Finale tutti contro tutti').click(); });
  const [A, M, G] = all;
  await forAll(all, (x) => x.p.waitForSelector('.hand .card')); ok(true, `${kind}: in tre si parte appena arriva l’ultimo`);
  const R = await robots(all); await forAll(all, (x) => check(x, 'inizio')); await forAll(all, (x, i) => shot(x, `${kind}-4-inizio-${i}`) as Promise<unknown>);
  ok(await A.p.locator('.cell.vs').count() === 0, 'tutti contro tutti: tavolo verde');
  if (kind === 'ally') {
    for (let hand = 0; hand < 6 && R[0].view.hand?.alone === -1; hand++) {
      await play(R, () => R[0].view.status === 'playing' && R[0].view.hand!.alone === -1);
      if (R[0].view.status === 'playing') break;
      for (const r of R) r.send({ t: 'next' }); await until(() => R.every((r) => r.view.status === 'playing'), 'mano nuova');
    }
    const alone = R.findIndex((r) => r.view.you === r.view.hand!.alone);
    ok(alone >= 0, 'nasce l’alleanza'); await A.p.waitForTimeout(500);
    if (OUT) await Promise.all(all.map((x, i) => x.p.screenshot({ path: `${OUT}/ally-5-momento-${i}.png` })));
    ok(await all[alone].p.locator('.cell.vs').count() === 2 && await all[(alone + 1) % 3].p.locator('.cell.vs').count() === 1 && await all[(alone + 1) % 3].p.getByText('con te').count() === 1, 'chi è solo ha due avversari, gli altri uno e un alleato');
    await A.p.waitForTimeout(7200);
  }
  for (const [k, stock] of [30, 16, 6].entries()) {
    await play(R, () => R[0].view.status === 'playing' && R[0].view.hand!.stock > stock);
    if (R[0].view.status !== 'playing') break;
    await sleep(500); await forAll(all, (x) => check(x, `tallone ${stock}`)); await forAll(all, (x, i) => shot(x, `${kind}-7-mano${k}-${i}`) as Promise<unknown>);
    if (kind === 'solo' && k === 1) { await A.p.locator('.cell').first().click(); await A.p.waitForSelector('.zoom'); await shot(A, 'solo-8-ingrandito'); await A.p.getByRole('button', { name: 'Chiudi' }).click(); ok(await A.p.locator('.zoom').count() === 0, 'toccando un avversario il suo tavolo si ingrandisce'); }
  }
  await play(R, () => R[0].view.status === 'playing'); for (const r of R) await r.close();
  await forAll(all, (x) => x.p.waitForSelector('.sheet.result')); await forAll(all, (x, i) => shot(x, `${kind}-14-risultato-${i}`) as Promise<unknown>);
  if (kind === 'solo') {
    await M.p.getByRole('button', { name: 'Rivincita' }).click(); await A.p.getByRole('button', { name: 'Rifiuta' }).click(); await M.p.getByText('Anna per ora non vuole la rivincita').waitFor(); ok(true, 'rivincita rifiutata');
    await G.p.getByRole('button', { name: 'Torna alla home' }).click(); await G.p.getByRole('button', { name: 'Storico' }).click(); await G.p.getByText('Al tavolo con').waitFor(); await shot(G, 'solo-15-storico'); ok(true, 'storico');
    for (const x of [A, M]) await x.p.getByRole('button', { name: 'Rivincita' }).click();
    await G.p.getByRole('button', { name: 'Chiudi', exact: true }).click(); await G.p.getByText('Anna e Marco ti aspettano').waitFor({ timeout: 12000 }); await shot(G, 'solo-16-rivincita');
    await G.p.getByRole('button', { name: 'Accetta e gioca' }).click(); await G.p.getByRole('button', { name: 'Accetta la rivincita' }).click(); await G.p.waitForSelector('.hand .card'); ok(true, 'rivincita accettata dalla home');
    // Cambio dispositivo con il codice scritto a mano
    await A.p.locator('.sheet.result').waitFor({ state: 'detached' }); await A.p.getByRole('button', { name: 'Menu' }).click(); await A.p.getByRole('button', { name: 'Cambia dispositivo' }).click(); const code = (await A.p.locator('.code-big').innerText()).replace('-', '');
    const D = await page(2, 'Altro'); await D.p.goto(U); await D.p.getByText('Continua da un altro dispositivo').click(); await D.p.getByLabel('Codice').fill(code); await D.p.getByRole('button', { name: 'Riprendi la partita' }).click(); await D.p.waitForSelector('.tavolo .hand .card'); ok(D.p.url().includes('/t/'), 'codice scritto a mano: riconosce il tavolo da tre');
  }
  for (const x of all) await x.p.context().close();
}
await b.close();
ok(!errors, `nessun errore (${errors})`);
process.exit(0);
