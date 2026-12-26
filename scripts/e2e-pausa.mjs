// Pausa, "ti aspetta", storico e notifiche. Server locale con .dev.vars (VAPID_KEY, PUSH_TEST_HOST=127.0.0.1:8799).
// node scripts/e2e-pausa.mjs [url] [cartella screenshot]. Con un url remoto le notifiche non si provano.
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { createDecipheriv, createECDH, createHmac, randomBytes } from 'node:crypto';
const U = process.argv[2] ?? 'http://localhost:8787', OUT = process.argv[3], LOCAL = U.includes('localhost'), PORT = Number(process.env.PUSH_PORT ?? 8799);
const ok = (c, m) => { if (!c) throw new Error('FALLITO: ' + m); console.log('ok', m); };
const b = await chromium.launch({ channel: 'chrome' });
const mk = async (init, arg) => { const c = await b.newContext({ viewport: { width: 412, height: 915 } }); if (init) await c.addInitScript(init, arg); const p = await c.newPage(); p.on('pageerror', (e) => { console.log('ERRORE PAGINA', e.message); process.exitCode = 1; }); return p; };
const shot = (p, n) => OUT && p.waitForTimeout(500).then(() => p.screenshot({ path: `${OUT}/${n}.png` }));

// Finto servizio di notifica, con le chiavi del telefono di Anna.
const ec = createECDH('prime256v1'); ec.generateKeys(); const auth = randomBytes(16), got = [];
const mac = (k, d) => createHmac('sha256', k).update(d).digest();
const srv = createServer((q, r) => { const parts = []; q.on('data', (d) => parts.push(d)); q.on('end', () => {
  const m = Buffer.concat(parts), salt = m.subarray(0, 16), pub = m.subarray(21, 86), data = m.subarray(86), one = Buffer.from([1]);
  const ikm = mac(mac(auth, ec.computeSecret(pub)), Buffer.concat([Buffer.from('WebPush: info\0'), ec.getPublicKey(), pub, one])), prk = mac(salt, ikm);
  const key = mac(prk, Buffer.concat([Buffer.from('Content-Encoding: aes128gcm\0'), one])).subarray(0, 16), iv = mac(prk, Buffer.concat([Buffer.from('Content-Encoding: nonce\0'), one])).subarray(0, 12);
  const d = createDecipheriv('aes-128-gcm', key, iv); d.setAuthTag(data.subarray(-16)); const t = Buffer.concat([d.update(data.subarray(0, -16)), d.final()]);
  got.push({ ...JSON.parse(t.subarray(0, -1).toString()), signed: /^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]{87}$/.test(q.headers.authorization) }); r.writeHead(201).end(); }); });
if (LOCAL) await new Promise((r) => srv.listen(PORT, '127.0.0.1', r));
const push = async (re, m) => { if (!LOCAL) return; for (let i = 0; i < 40 && !got.some((g) => re.test(`${g.title} ${g.body}`)); i++) await new Promise((r) => setTimeout(r, 100)); ok(got.some((g) => re.test(`${g.title} ${g.body}`) && g.signed), `notifica: ${m} (${got.map((g) => g.title).join(' | ')})`); got.length = 0; };
const quiet = async (m) => { if (!LOCAL) return; await new Promise((r) => setTimeout(r, 700)); ok(!got.length, `nessuna notifica ${m}`); };

const A = await mk();
const B = await mk((s) => { if (!s || location.protocol === 'about:') return; localStorage.setItem('burraco.push', JSON.stringify(s)); }, LOCAL && { endpoint: `http://127.0.0.1:${PORT}/anna`, p256dh: ec.getPublicKey('base64url'), auth: auth.toString('base64url') });
await A.goto(U); await A.waitForTimeout(1200); await shot(A, '60-home');
await A.getByText('Crea una partita').click(); await A.getByLabel('Il tuo nome').fill('Giovanni'); await A.getByRole('button', { name: /Libero/ }).click(); await A.getByRole('radio', { name: '60 secondi' }).click(); await A.getByText('Crea e invita').click(); await A.waitForSelector('.link'); await shot(A, '61-invito');
await B.goto(A.url()); await B.getByLabel('Il tuo nome').fill('Anna'); await B.getByText('Entra e gioca').click(); await B.waitForSelector('.hand .card'); await A.waitForSelector('.hand .card');
const menu = (p, t) => p.getByRole('button', { name: 'Menu' }).click().then(() => p.getByRole('button', { name: t }).click());
const secs = async (p) => Number(await p.locator('.clock').innerText());

await A.waitForTimeout(7000);
await A.getByRole('button', { name: 'Menu' }).click(); await shot(A, '62-menu'); const before = await A.evaluate(() => Number(document.querySelector('.clock').textContent));
await A.getByRole('button', { name: 'Metti in pausa' }).click();
await A.waitForSelector('.pause'); await B.waitForSelector('.pause');
ok(await A.locator('.card').count() === 0 && await B.locator('.card').count() === 0, 'in pausa nessuna carta visibile a nessuno dei due');
await shot(B, '63-pausa'); await A.waitForTimeout(5000);
await A.getByRole('button', { name: 'Riprendi' }).click(); await B.getByText('Giovanni vuole riprendere').waitFor(); await shot(B, '64-riprendere'); ok(await A.locator('.pause').count() === 1, 'non riparte con un solo giocatore pronto');
await B.getByRole('button', { name: 'Riprendi' }).click(); await A.waitForSelector('.count-in'); await shot(A, '65-conto');
await A.waitForSelector('.hand .card'); await B.waitForSelector('.hand .card'); const after = await secs(A);
ok(Math.abs(after - before) <= 3, `il tempo riprende da dove era: ${before} → ${after}`);

await menu(A, 'Chiedi una pausa'); await B.getByText('Giovanni chiede una pausa').waitFor(); await shot(B, '66-richiesta'); ok(await A.locator('.hand .card').count() > 0, 'la seconda pausa va accettata');
await B.getByRole('button', { name: 'Continua a giocare' }).click(); await A.getByText('Anna preferisce continuare').waitFor(); ok(true, 'rifiuto comunicato');
await menu(A, 'Chiedi una pausa'); await B.getByRole('button', { name: 'Accetta' }).click(); await A.waitForSelector('.pause'); ok(true, 'accettata: pausa');
const room = B.url(); await quiet('mentre Anna guarda il tavolo'); await B.goto('about:blank'); await A.waitForTimeout(400);
await A.getByRole('button', { name: 'Riprendi' }).click(); await push(/Giovanni ti aspetta.*pausa/, 'vuole riprendere');
await B.goto(U); await B.getByText('Giovanni ti aspetta').waitFor(); await shot(B, '67-attesa-pausa');
await B.getByRole('button', { name: 'Entra e riprendi' }).click(); await B.getByRole('button', { name: 'Riprendi' }).click(); await B.waitForSelector('.hand .card'); ok(true, 'ripresa dalla home');

// Chi torna alla home vede l'altro al tavolo; quando tocca a lui arriva la notifica.
await A.waitForSelector('.hand .card'); const mine = () => A.getByRole('button', { name: 'Pesca', exact: true }).count();
const play = async (p) => { await p.getByRole('button', { name: 'Pesca', exact: true }).click(); await p.waitForTimeout(600); await p.locator('.hand .card:not(.wild)').first().click({ position: { x: 6, y: 14 } }); await p.getByRole('button', { name: /^Scarta/ }).click(); await p.waitForTimeout(500); };
if (!(await mine())) await play(B);
await B.goto('about:blank'); await A.waitForTimeout(400); got.length = 0; await play(A); await push(/Tocca a te/, 'tocca a te');
await B.goto(U); await B.getByText('È al tavolo adesso, tocca a te').waitFor(); ok(true, 'home: è al tavolo, tocca a te'); await B.goto('about:blank');
await menu(A, 'Abbandona la partita'); await A.getByRole('button', { name: 'Abbandona', exact: true }).click(); await A.waitForSelector('.sheet.result'); await push(/Partita finita/, 'partita finita');
await A.getByRole('button', { name: 'Rivincita' }).click(); await push(/rivincita/, 'rivincita'); await A.getByRole('button', { name: 'Torna alla home' }).click();
await A.getByText('Rivincita proposta').waitFor(); ok(true, 'chi l’ha proposta lo vede nel suo elenco');
await B.goto(U); await B.getByText('Vuole la rivincita').waitFor(); ok(/Proposta (adesso|un minuto fa)/.test(await B.locator('.hot small').innerText()), 'rivincita in cima, con il tempo trascorso'); await shot(B, '68-rivincita');
await B.getByRole('button', { name: 'Storico' }).click(); await B.getByText('Vinta con Giovanni').waitFor(); await shot(B, '69-storico'); ok(true, 'storico'); await B.getByRole('button', { name: 'Chiudi', exact: true }).click();
await A.getByRole('button', { name: 'Annulla', exact: true }).click(); await B.locator('.hot').waitFor({ state: 'detached', timeout: 12000 }); ok(true, 'proposta annullata dalla home: sparisce all’altro');
await A.getByText('Con Anna').click(); await A.getByRole('button', { name: 'Rivincita' }).click(); await A.getByRole('button', { name: 'Annulla la proposta' }).click(); await A.getByRole('button', { name: 'Rivincita' }).click();
await B.getByText('Vuole la rivincita').waitFor({ timeout: 12000 }); await B.getByRole('button', { name: 'Rifiuta' }).click(); await B.locator('.hot').waitFor({ state: 'detached' }); await A.getByText('Anna per ora non vuole la rivincita').waitFor(); await shot(A, '68b-rifiutata'); await shot(B, '68c-dopo'); ok(true, 'rifiutata dalla home: l’altro lo sa e può riproporla');
await A.getByRole('button', { name: 'Rivincita' }).click(); await A.getByRole('button', { name: 'Torna alla home' }).click(); await B.getByText('Vuole la rivincita').waitFor({ timeout: 12000 });
await B.getByRole('button', { name: 'Accetta e gioca' }).click(); await B.getByRole('button', { name: 'Accetta la rivincita' }).click(); await B.waitForSelector('.hand .card'); ok(B.url() === room, 'si gioca di nuovo allo stesso tavolo');
await A.getByText('Anna ti aspetta').waitFor({ timeout: 12000 }); ok(true, 'la home si aggiorna da sola');
await menu(B, 'Metti in pausa'); await B.waitForSelector('.pause'); ok(true, 'nella nuova partita la prima pausa è di nuovo libera');
await A.getByRole('button', { name: 'Nascondi' }).click(); await A.locator('.hot').waitFor({ state: 'detached' }); ok(true, '“è al tavolo” si può nascondere');
await B.getByRole('button', { name: 'Riprendi' }).click(); await A.getByRole('button', { name: 'Non ora' }).click({ timeout: 12000 }); await B.getByText('Giovanni per ora non può').waitFor(); ok(true, 'ripresa rimandata');
await b.close(); srv.close();
