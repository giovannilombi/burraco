// Notifica vera, attraverso il servizio push di Chrome (apre una finestra): node scripts/e2e-push.mjs [url]
import { chromium } from 'playwright';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
const U = process.argv[2] ?? 'http://localhost:8787', dir = mkdtempSync(`${tmpdir()}/burraco-`);
const c = await chromium.launchPersistentContext(dir, { channel: 'chrome', headless: false, viewport: { width: 412, height: 800 }, ignoreDefaultArgs: ['--disable-background-networking', '--disable-component-update'] });
await c.grantPermissions(['notifications'], { origin: U });
const b = await chromium.launch({ channel: 'chrome' });
try {
  const A = await c.newPage(); await A.goto(U);
  await A.getByText('Crea una partita').click(); await A.getByLabel('Il tuo nome').fill('Giovanni'); await A.getByRole('button', { name: /Libero/ }).click(); await A.getByText('Crea e invita').click(); await A.waitForSelector('.link');
  const url = A.url();
  await A.getByRole('button', { name: 'Attiva' }).click(); await A.getByText('Notifiche attive').first().waitFor({ timeout: 90000 }).catch(async (e) => { console.log('Pagina:', await A.locator('main').innerText(), await A.evaluate(() => Notification.permission)); throw e; }); console.log('ok iscrizione reale:', await A.evaluate(() => new URL(JSON.parse(localStorage['burraco.push']).endpoint).hostname));
  const shown = (p) => p.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((x) => `${x.title}: ${x.body}`));
  const wait = async (p, re, what) => { const t = Date.now(); while (Date.now() - t < 40000) { const n = (await shown(p)).filter((x) => re.test(x)); if (n.length) return console.log(`ok ${what}: ${n[0]} (${Math.round((Date.now() - t) / 100) / 10} s)`); await p.waitForTimeout(300); } throw new Error(`FALLITO: ${what}`); };
  const clear = (p) => p.evaluate(async () => { for (const n of await (await navigator.serviceWorker.ready).getNotifications()) n.close(); });
  if (await A.locator('.invite').count()) throw new Error('FALLITO: il riquadro resta dopo l’attivazione');
  await wait(A, /^Notifiche attive/, 'conferma all’attivazione'); await clear(A);
  await A.locator('.push-status').click(); await A.getByRole('button', { name: 'Manda una notifica di prova' }).click(); await wait(A, /^Notifiche attive/, 'notifica di prova dalla finestra'); await clear(A);
  if (process.argv[3]) await A.screenshot({ path: `${process.argv[3]}/81-attive.png` });
  await A.getByRole('button', { name: 'Disattiva le notifiche' }).click(); await A.getByRole('button', { name: 'Attiva le notifiche' }).waitFor();
  if (await A.evaluate(async () => localStorage['burraco.push'] !== 'null' || !!(await (await navigator.serviceWorker.ready).pushManager.getSubscription()))) throw new Error('FALLITO: iscrizione ancora presente');
  await A.getByRole('button', { name: 'Chiudi', exact: true }).click(); await A.locator('.push-status', { hasText: 'Notifiche disattivate' }).click(); console.log('ok disattivate, e la riga in fondo permette di riattivarle');
  if (process.argv[3]) { await A.waitForTimeout(400); await A.screenshot({ path: `${process.argv[3]}/82-disattivate.png` }); }
  await A.getByRole('button', { name: 'Attiva le notifiche' }).click(); await A.getByRole('button', { name: 'Disattiva le notifiche' }).waitFor({ timeout: 90000 }); await wait(A, /^Notifiche attive/, 'riattivate'); await clear(A);
  await A.goto(`${U}/manifest.webmanifest`); // l'app non è più davanti
  const B = await (await b.newContext()).newPage(); await B.goto(url); await B.getByLabel('Il tuo nome').fill('Anna'); await B.getByText('Entra e gioca').click(); await B.waitForSelector('.hand .card');
  const P = await c.newPage(); await P.goto(U);
  await wait(P, /è al tavolo/, 'avversario al tavolo, ad app chiusa');
} finally { await c.close(); await b.close(); rmSync(dir, { recursive: true, force: true }); }
