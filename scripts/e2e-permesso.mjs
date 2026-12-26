// Attivazione delle notifiche quando qualcosa non risponde (apre finestre): node scripts/e2e-permesso.mjs [url] [cartella screenshot]
import { chromium } from 'playwright';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
const U = process.argv[2] ?? 'http://localhost:8787', OUT = process.argv[3];
const ok = (c, m) => { if (!c) { console.log('FALLITO', m); process.exitCode = 1; } else console.log('ok', m); };
async function open(fn, { grant, init } = {}) {
  const dir = mkdtempSync(`${tmpdir()}/burraco-`), c = await chromium.launchPersistentContext(dir, { channel: 'chrome', headless: false, viewport: { width: 390, height: 844 }, ignoreDefaultArgs: ['--disable-background-networking', '--disable-component-update'] });
  try {
    if (grant) await c.grantPermissions(['notifications'], { origin: U });
    if (init) await c.addInitScript(init);
    const p = await c.newPage(); p.on('pageerror', (e) => ok(false, e.message)); await p.goto(U);
    await p.getByText('Crea una partita').click(); await p.getByLabel('Il tuo nome').fill('Prova'); await p.getByText('Crea e invita').click(); await p.waitForSelector('.link'); await p.getByText('Torna alla home').click(); await p.locator('.invite').waitFor();
    await fn(p, c);
  } finally { await c.close(); rmSync(dir, { recursive: true, force: true }); }
}
const has = (p, t, ms = 25000) => p.getByText(t).first().waitFor({ timeout: ms }).then(() => true, () => false);
await open(async (p, c) => {
  await p.getByRole('button', { name: 'Attiva' }).click();
  ok(await has(p, 'Il browser aspetta il tuo permesso', 6000) && await p.getByRole('button', { name: 'Riprova' }).isEnabled(), 'richiesta senza risposta: spiega dove guardare e il pulsante resta vivo'); if (OUT) await p.screenshot({ path: `${OUT}/85-permesso.png` });
  await c.grantPermissions(['notifications'], { origin: U });
  ok(await has(p, 'Notifiche attive') && await p.locator('.invite').count() === 0, 'permesso dato dopo: si completa da solo e il riquadro sparisce'); if (OUT) await p.screenshot({ path: `${OUT}/86-attive.png` });
});
await open(async (p) => {
  await p.getByRole('button', { name: 'Chiudi l’invito alle notifiche' }).click();
  ok(await has(p, 'Notifiche disattivate', 3000) && await p.locator('.invite').count() === 0, 'chiuso con la ✕: in fondo resta “Notifiche disattivate”'); if (OUT) await p.screenshot({ path: `${OUT}/87-chiuso.png` });
  await p.locator('.push-status').click(); ok(await p.getByRole('button', { name: 'Attiva le notifiche' }).isVisible(), 'e da lì si attivano');
});
await open(async (p) => { await p.getByRole('button', { name: 'Attiva' }).click(); ok(await has(p, 'non si è avviata in background'), 'app in background ferma: messaggio, non attesa infinita'); }, { grant: true, init: () => Object.defineProperty(ServiceWorkerContainer.prototype, 'ready', { get: () => new Promise(() => {}) }) });
await open(async (p) => { await p.getByRole('button', { name: 'Attiva' }).click(); ok(await has(p, 'può volerci fino a un minuto', 8000), 'collegamento lento: lo spiega'); if (OUT) await p.screenshot({ path: `${OUT}/89-lento.png` }); ok(await has(p, 'servizio di notifiche del browser non risponde', 90000), 'servizio del browser muto: messaggio finale'); }, { grant: true, init: () => { PushManager.prototype.subscribe = () => new Promise(() => {}); } });
await open(async (p) => { ok(await has(p, 'Notifiche bloccate', 1000) === false, 'stato iniziale'); await p.getByRole('button', { name: 'Attiva' }).click(); ok(await has(p, 'Notifiche bloccate', 5000), 'permesso negato: stato visibile'); await p.locator('.push-status').click(); ok(await has(p, 'solo tu puoi sbloccarle', 3000), 'con le istruzioni per sbloccarle'); if (OUT) { await p.waitForTimeout(400); await p.screenshot({ path: `${OUT}/88-bloccate.png` }); } }, { init: () => { let v = 'default'; Object.defineProperty(Notification, 'permission', { get: () => v }); Notification.requestPermission = async () => (v = 'denied'); } });
