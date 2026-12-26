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
  await A.getByRole('button', { name: 'Attiva' }).click(); await A.getByText('Notifiche attive').waitFor({ timeout: 30000 }); console.log('ok iscrizione reale:', await A.evaluate(() => new URL(JSON.parse(localStorage['burraco.push']).endpoint).hostname));
  if (await A.locator('.invite').count()) throw new Error('FALLITO: il riquadro resta dopo l’attivazione');
  if (process.argv[3]) await A.screenshot({ path: `${process.argv[3]}/80-attive.png` });
  await A.getByRole('button', { name: 'Modifica' }).click(); if (process.argv[3]) { await A.waitForTimeout(400); await A.screenshot({ path: `${process.argv[3]}/81-modifica.png` }); }
  await A.getByRole('button', { name: 'Disattiva le notifiche' }).click(); await A.locator('.push-status').waitFor({ state: 'detached' });
  if (await A.evaluate(async () => localStorage['burraco.push'] !== 'null' || !!(await (await navigator.serviceWorker.ready).pushManager.getSubscription()))) throw new Error('FALLITO: iscrizione ancora presente');
  console.log('ok revocate dal popup'); await A.evaluate(() => localStorage.removeItem('burraco.noPush')); await A.reload(); await A.getByRole('button', { name: 'Attiva' }).click(); await A.getByText('Notifiche attive').waitFor();
  await A.goto(`${U}/manifest.webmanifest`); // l'app non è più davanti
  const B = await (await b.newContext()).newPage(); await B.goto(url); await B.getByLabel('Il tuo nome').fill('Anna'); await B.getByText('Entra e gioca').click(); await B.waitForSelector('.hand .card');
  const P = await c.newPage(); await P.goto(U);
  let n = []; const t = Date.now();
  while (!n.length && Date.now() - t < 40000) { await P.waitForTimeout(500); n = await P.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((x) => `${x.title}: ${x.body}`)); }
  if (!n.length) throw new Error('FALLITO: nessuna notifica');
  console.log('ok ricevuta:', n.join(' | '), `(${Math.round((Date.now() - t) / 100) / 10} s)`);
} finally { await c.close(); await b.close(); rmSync(dir, { recursive: true, force: true }); }
