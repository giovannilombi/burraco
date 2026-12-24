// Collegamento appeso: i primi due WebSocket non rispondono mai. node scripts/e2e-net.mjs [url]
import { chromium } from 'playwright';
const U = process.argv[2] ?? 'http://localhost:8787';
const b = await chromium.launch({ channel: 'chrome' });
const p = await (await b.newContext()).newPage();
let n = 0;
await p.routeWebSocket(/\/ws$/, (ws) => { if (n++ >= 2) ws.connectToServer(); });
await p.goto(U); await p.getByText('Crea una partita').click(); await p.getByLabel('Il tuo nome').fill('Anna');
const t = Date.now(); await p.getByText('Crea e invita').click(); await p.waitForSelector('.link', { timeout: 25000 });
console.log(`ok ricollegato dopo ${n - 1} collegamenti appesi, ${Math.round((Date.now() - t) / 1000)} s`);
await b.close();
