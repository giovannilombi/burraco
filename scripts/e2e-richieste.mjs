// Più richieste insieme nella home: node scripts/e2e-richieste.mjs [url] [cartella screenshot]
import { chromium } from 'playwright';
const U = process.argv[2] ?? 'http://localhost:8787', OUT = process.argv[3];
const ok = (c, m) => { if (!c) throw new Error('FALLITO: ' + m); console.log('ok', m); };
const b = await chromium.launch({ channel: 'chrome' });
const ctx = (o) => b.newContext({ viewport: { width: 390, height: 844 }, ...o });
const me = await ctx({ hasTouch: true, isMobile: true }), P = await me.newPage(); P.on('pageerror', (e) => { console.log('ERRORE', e.message); process.exitCode = 1; });
for (const [name, secs] of [['Marco', 'Senza limite'], ['Lucia', '60 secondi'], ['Paolo', '90 secondi'], ['Anna', '60 secondi']]) {
  const R = await (await ctx()).newPage(); await R.goto(U); await R.getByText('Crea una partita').click(); await R.getByLabel('Il tuo nome').fill(name); await R.getByRole('button', { name: /Libero/ }).click(); await R.getByRole('radio', { name: secs }).click(); await R.getByText('Crea e invita').click(); await R.waitForSelector('.link');
  await P.goto(R.url()); const f = P.getByLabel('Il tuo nome'); await f.waitFor(); await f.fill('Giovanni'); await P.getByText('Entra e gioca').click(); await P.waitForSelector('.hand .card'); await P.goto(U);
  await R.waitForSelector('.hand .card'); await R.getByRole('button', { name: 'Menu' }).click(); await R.getByText('Abbandona la partita').click(); await R.getByRole('button', { name: 'Abbandona', exact: true }).click(); await R.getByRole('button', { name: 'Rivincita' }).click(); await R.getByText(/Aspetto Giovanni/).waitFor();
}
await P.goto(U); await P.waitForFunction(() => document.querySelectorAll('.hot').length === 4); await P.waitForTimeout(1200);
const cur = () => P.locator('.dots button').evaluateAll((d) => d.findIndex((x) => x.getAttribute('aria-current') === 'true'));
const seen = () => P.evaluate(() => [...document.querySelectorAll('.hot')].filter((x) => { const r = x.getBoundingClientRect(); return r.left >= -1 && r.right <= innerWidth + 1; }).length);
ok(await P.locator('.dots button').count() === 4 && await cur() === 0 && await seen() === 1 && !(await P.locator('.arrow').first().isVisible()), 'telefono: una scheda, quattro pallini, niente frecce');
ok(await P.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'telefono: la pagina non scorre di lato'); if (OUT) await P.screenshot({ path: `${OUT}/90-telefono.png` });
// Scorrimento con il dito verso sinistra.
const box = await P.locator('.strip').boundingBox(), cdp = await me.newCDPSession(P);
await cdp.send('Input.synthesizeScrollGesture', { x: box.x + 300, y: box.y + 40, xDistance: -260, yDistance: 0, gestureSourceType: 'touch', speed: 1200 }); await P.waitForTimeout(900);
ok(await cur() === 1, 'dito a sinistra: seconda scheda e secondo pallino'); if (OUT) await P.screenshot({ path: `${OUT}/91-scorsa.png` });
await P.locator('.dots button').nth(3).click(); await P.waitForTimeout(900); ok(await cur() === 3, 'i pallini si possono toccare');
await P.locator('.hot').nth(3).getByRole('button', { name: 'Rifiuta' }).click(); await P.waitForFunction(() => document.querySelectorAll('.hot').length === 3); await P.waitForTimeout(600); ok(await cur() === 2 && await seen() === 1, 'rifiutata l’ultima, si vede la precedente');
const D = await b.newContext({ viewport: { width: 1280, height: 800 }, storageState: await me.storageState() }), Q = await D.newPage(); await Q.goto(U); await Q.waitForFunction(() => document.querySelectorAll('.hot').length === 3); await Q.waitForTimeout(1200);
const seenQ = () => Q.evaluate(() => [...document.querySelectorAll('.hot')].filter((x) => { const r = x.getBoundingClientRect(), s = x.parentElement.getBoundingClientRect(); return r.left >= s.left - 1 && r.right <= s.right + 1; }).length);
ok(await seenQ() === 3 && await Q.locator('.arrow').count() === 0 && !(await Q.locator('.dots').isVisible()), 'computer: tre affiancate, senza frecce né pallini'); if (OUT) await Q.screenshot({ path: `${OUT}/92-computer.png` });
await Q.setViewportSize({ width: 1000, height: 800 }); await Q.waitForTimeout(500); ok(await seenQ() === 2 && await Q.locator('.arrow.next').isVisible(), 'finestra stretta: due, con la freccia'); if (OUT) await Q.screenshot({ path: `${OUT}/93-stretta.png` });
await Q.locator('.arrow.next').click(); await Q.waitForTimeout(900); ok(await Q.locator('.arrow.prev').isVisible() && await Q.locator('.arrow.next').count() === 0, 'la freccia porta alle altre');
await b.close();
