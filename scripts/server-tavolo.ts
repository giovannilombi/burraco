// Prova del server dei tavoli da tre e da quattro, senza browser: partite intere, pause, assenze, segretezza.
// Uso: BASE=http://localhost:8787 sh scripts/e2e.sh server-tavolo
import { O, ok, P, play, post, sleep, status, table, think, until } from './tavolo-lib';

// Partite intere
for (const [o, names] of [[O({}), ['Anna', 'Marco', 'Lucia']], [O({ kind: 'ally', mode: { type: 'hands', count: 3 } }), ['Anna', 'Marco', 'Lucia']]] as const) {
  const all = await table(o, [...names]);
  await until(() => status(all) === 'playing', 'inizio automatico in tre');
  let moves = 0, allied = 0;
  while (status(all) !== 'over') {
    moves += await play(all, () => status(all) === 'playing');
    if (all[0].view.history.at(-1)!.sides.length === 2) allied++;
    if (status(all) === 'handover') { for (const p of all) p.send({ t: 'next' }); await until(() => all.every((p) => p.view.status === 'playing'), 'prossima mano'); }
  }
  const v = all[0].view;
  ok(v.winners.length >= 1 && v.scores.every((x, i) => x === v.history.reduce((a, r) => a + r.sides.find((s) => s.seats.includes(i))!.each, 0)), `${o.kind}: partita intera, ${moves} mosse, ${allied} mani con alleanza, punti ${v.scores.join(' ')}`);
  const st = await post('/api/tavoli/status', { token: all[1].token, codes: [all[1].code] }), s = st.body[all[1].code];
  ok(s.status === 'over' && s.past.length === 1 && s.past[0].table.length === 3 && s.past[0].table[0][0] === 'Tu' && s.past[0].mine === v.scores[1], 'storico per la home');
  ok((await post('/api/tavoli/status', { token: crypto.randomUUID(), codes: [all[1].code] })).body[all[1].code] === null, 'chi non è al tavolo non riceve nulla');
  for (const p of all) await p.close();
}

// In quattro: posti, inizio, pausa a maggioranza
const four = await table(O({ kind: 'pairs', mode: { type: 'points', target: 1005 } }), ['Anna', 'Marco', 'Anna', 'Lucia']);
const [A, M, A2, L] = four;
ok(status(four) === 'waiting' && A.view.names.join() === 'Anna,Marco,Anna 2,Lucia', 'in quattro si aspetta il via; nomi uguali distinti');
const late = await new P('Quinto', A.code).open();
ok(late.other[0] === 'full', 'il quinto non entra');
M.send({ t: 'swap', a: 0, b: 1 }); M.send({ t: 'start' }); await sleep(150);
ok(A.view.names[0] === 'Anna' && status(four) === 'waiting', 'solo chi ha creato sposta e dà il via');
A.send({ t: 'swap', a: 0, b: 3 });
await until(() => L.view.you === 0 && A.view.you === 3 && A.view.host === 3, 'scambio di posti');
ok(true, 'chi ha creato scambia due posti, e resta chi dà il via');
L.send({ t: 'quit' });
await until(() => A.view.names[0] === null, 'posto liberato');
M.send({ t: 'sit', seat: 0 });
await until(() => M.view.you === 0 && M.view.names[1] === null, 'nuovo posto');
const L2 = await new P('Lucia', A.code).open();
await until(() => A.view.names.every(Boolean), 'di nuovo al completo');
ok(L2.view.you === 1 && M.view.you === 0, 'ci si sposta su un posto libero, e chi esce lo libera');
A.send({ t: 'start' });
const now = [M, L2, A2, A];
await until(() => now.every((p) => p.view.status === 'playing'), 'inizio');
await play(now, () => A.view.history.length === 0 && (A.view.hand?.stock ?? 0) > 30);
const saved = JSON.stringify(now.map((p) => p.view.hand!.mine));
M.send({ t: 'pause' });
await until(() => now.every((p) => p.view.paused), 'prima pausa libera');
ok(now.every((p) => p.view.hand === null && p.view.ev === null && !/"mine"|"pile"/.test(p.raw)), 'in pausa nessuna carta a nessuno');
for (const p of now.slice(0, 3)) p.send({ t: 'resume' });
await sleep(200);
ok(!!A.view.paused && A.view.paused.ready.filter(Boolean).length === 3, 'con tre su quattro non si riparte');
A.send({ t: 'decline' });
await until(() => M.view.refused === 3 && !M.view.paused!.ready.some(Boolean), 'rifiuto');
for (const p of now) p.send({ t: 'resume' });
await until(() => now.every((p) => p.view.status === 'playing' && !p.view.paused), 'ripresa');
ok(JSON.stringify(now.map((p) => p.view.hand!.mine)) === saved, 'si riprende con le stesse carte');
M.send({ t: 'pause' });
await until(() => A.view.ask, 'richiesta');
L2.send({ t: 'pause-answer', ok: true }); await sleep(120);
ok(!A.view.paused, 'un sì su tre non basta');
A2.send({ t: 'pause-answer', ok: false }); A.send({ t: 'pause-answer', ok: true });
await until(() => A.view.paused, 'maggioranza');
ok(true, 'due sì su tre bastano');
for (const p of now) p.send({ t: 'resume' });
await until(() => !A.view.paused, 'ripresa');
M.send({ t: 'pause' }); await until(() => A.view.ask, 'richiesta');
A.send({ t: 'pause-answer', ok: false }); A2.send({ t: 'pause-answer', ok: false });
await until(() => !A.view.ask, 'bocciata');
ok(!A.view.paused, 'due no: si continua');
for (let i = 0; i < 4; i++) A.send({ t: 'react', i });
await until(() => A.errs.length, 'limite emoticon');
ok(A2.view.reacts.find((r) => r.seat === 3)!.n === 3 && M.view.reacts.length === 1, 'emoticon: al massimo tre, le vedono tutti');
M.send({ t: 'move', move: { t: 'discard', card: 1 } }); await until(() => M.errs.length, 'mossa rifiutata'); ok(true, `mossa non valida rifiutata (${M.errs[0]})`);

// Cambio dispositivo
A.send({ t: 'link' });
await until(() => A.last?.t === 'link', 'codice');
const B2 = await new P('', A.code).open(false, (A.last as any).code);
ok(B2.view.you === 3 && B2.view.hand!.mine.join() === A.view.hand!.mine.join() && A.other.includes('linked'), 'si continua da un altro dispositivo');
ok((await new P('', A.code).open(false, 'ZZZZ')).other[0] === 'badlink', 'codice sbagliato rifiutato');
await B2.close();

// Abbandono, ritorno, assenza di un minuto, chiusura concordata
L2.send({ t: 'quit' }); await L2.close();
await until(() => A.view.paused && A.view.quit[1], 'abbandono');
ok(A.view.paused!.by === -1, 'chi abbandona ferma il tavolo');
for (const p of [M, A2, A]) p.send({ t: 'resume' });
await L2.open();
await until(() => A.view.status === 'playing' && !A.view.paused, 'ritorno');
ok(!A.view.quit[1], 'torna, e se gli altri sono pronti si riparte da sola');
await L2.close();
await until(() => A.view.away[1] !== null, 'assenza vista');
ok(!A.view.paused, 'uscire un attimo non ferma il tavolo');
console.log('… aspetto un minuto');
await until(() => A.view.paused, 'pausa per assenza', 70_000);
ok(A.view.paused!.by === -1 && A.view.away[1]! >= 59_000, 'dopo un minuto si ferma da solo');
const home = (await post('/api/tavoli/status', { token: M.token, codes: [A.code] })).body[A.code];
ok(home.paused && home.table.missing.join() === 'Lucia' && home.rival === 'Lucia, Anna 2 e Anna', 'la home dice chi manca');
M.send({ t: 'close', on: true }); A2.send({ t: 'close', on: true });
await until(() => A.view.closing.filter(Boolean).length === 2, 'due d’accordo');
ok(A.view.status === 'playing', 'per chiudere servono tutti i presenti');
M.send({ t: 'close', on: false }); await until(() => !A.view.closing[0], 'ripensamento'); M.send({ t: 'close', on: true }); A.send({ t: 'close', on: true });
await until(() => A.view.status === 'over', 'chiusura');
ok(A.view.aborted && !A.view.winners.length, 'chiusa di comune accordo, senza vincitore');
const past = (await post('/api/tavoli/status', { token: L2.token, codes: [A.code] })).body[A.code].past[0];
ok(past.aborted && past.won === null && past.table.length === 2, 'nello storico: interrotta');
await L2.open();
for (const p of now) p.send({ t: 'rematch' });
await until(() => now.every((p) => p.view.status === 'playing'), 'rivincita');
ok(A.view.scores.every((x) => x === 0) && A.view.names.join() === 'Marco,Lucia,Anna 2,Anna' && A.view.freePause, 'rivincita: stessi posti, si riparte da zero');
for (const p of now) await p.close();

// Solo al tavolo non si chiude per gli altri
const solo = await table(O({}), ['Anna', 'Marco', 'Lucia']);
await until(() => status(solo) === 'playing', 'inizio');
solo[1].send({ t: 'quit' }); await until(() => solo[0].view.paused, 'pausa'); await solo[2].close();
solo[0].send({ t: 'close', on: true }); await sleep(200);
ok(solo[0].view.status === 'playing', 'chi è momentaneamente fuori conta ancora');
await solo[2].open(); solo[2].send({ t: 'close', on: true }); await until(() => solo[0].view.status === 'over', 'chiusura in due'); ok(true, 'con chi c’è si può chiudere');
for (const p of solo) await p.close();

// Tempo: avviso, OK, secondi extra e mossa automatica
const timed = await table(O({ turnSecs: 60 }), ['Anna', 'Marco', 'Lucia']);
await until(() => status(timed) === 'playing' && timed[0].view.timer, 'tempo');
console.log('… aspetto il tempo del turno');
await until(() => timed[0].view.timer!.stage === 'alert', 'avviso', 70_000);
const who = timed.find((p) => p.view.you === p.view.hand!.turn)!, turn = who.view.hand!.turn;
who.send({ t: 'ack' });
await until(() => who.view.timer!.stage === 'extra', 'secondi extra');
await until(() => who.view.hand!.turn !== turn, 'mossa automatica', 20_000);
ok(who.view.ev!.type === 'discard' && who.view.ev!.auto && who.view.hand!.turn === (turn + 1) % 3, 'tempo scaduto: pesca e scarta da solo');
for (const p of timed) await p.close();
for (const [path, body, want] of [['/api/tavoli', { name: 'A', token: 'x' }, 400], ['/api/tavoli/answer', { token: 'x'.repeat(30), code: 'AAAAAA', action: 'decline' }, 404], ['/api/tavoli/altro', { token: 'x'.repeat(30) }, 404]] as const) ok((await post(path, body)).status === want, `${path}: ${want}`);

// Notifiche: finto servizio in locale (.dev.vars: PUSH_TEST_HOST=127.0.0.1:8799; altra porta con PUSH_PORT), una coda per persona
if ((process.env.BASE ?? 'localhost').includes('localhost')) {
  const PORT = Number(process.env.PUSH_PORT ?? 8799);
  const { createServer } = await import('node:http'), { createDecipheriv, createECDH, createHmac, randomBytes } = await import('node:crypto');
  const ec = createECDH('prime256v1'); ec.generateKeys(); const auth = randomBytes(16), got: Record<string, { title: string; body: string; url: string }[]> = {};
  const mac = (k: Buffer, d: Buffer) => createHmac('sha256', k).update(d).digest(), one = Buffer.from([1]);
  createServer((q, r) => { const parts: Buffer[] = []; q.on('data', (d) => parts.push(d)); q.on('end', () => {
    const m = Buffer.concat(parts), salt = m.subarray(0, 16), pub = m.subarray(21, 86), data = m.subarray(86);
    const prk = mac(salt, mac(mac(auth, ec.computeSecret(pub)), Buffer.concat([Buffer.from('WebPush: info\0'), ec.getPublicKey(), pub, one])));
    const c = createDecipheriv('aes-128-gcm', mac(prk, Buffer.concat([Buffer.from('Content-Encoding: aes128gcm\0'), one])).subarray(0, 16), mac(prk, Buffer.concat([Buffer.from('Content-Encoding: nonce\0'), one])).subarray(0, 12));
    c.setAuthTag(data.subarray(-16)); const t = Buffer.concat([c.update(data.subarray(0, -16)), c.final()]);
    (got[q.url!.slice(1)] ??= []).push(JSON.parse(t.subarray(0, -1).toString())); r.writeHead(201).end(); }); }).listen(PORT, '127.0.0.1');
  const heard = async (who: string, re: RegExp) => { await until(() => got[who]?.some((x) => re.test(`${x.title}: ${x.body}`)), `notifica ${re} (${JSON.stringify(got[who])})`); const x = got[who].find((y) => re.test(`${y.title}: ${y.body}`))!; ok(/^\/t\/[A-Z2-9]{6}$/.test(x.url), `notifica a ${who}: ${x.title}: ${x.body}`); got[who] = []; };
  const sub = (who: string) => ({ endpoint: `http://127.0.0.1:${PORT}/${who}`, p256dh: ec.getPublicKey('base64url'), auth: auth.toString('base64url') });
  const host = new P('Anna', ''); host.code = (await post('/api/tavoli', { name: 'Anna', options: O({ kind: 'pairs' }), token: host.token })).body.code; await host.open();
  ok((await post('/api/tavoli/push', { token: host.token, codes: [host.code], sub: sub('anna') })).status === 200, 'iscrizione accettata');
  await host.close();
  const rest: P[] = [];
  for (const n of ['Marco', 'Giulia', 'Lucia']) rest.push(await new P(n, host.code).open());
  await heard('anna', /Marco è al tavolo: Mancano ancora 2 persone/).catch(() => heard('anna', /è al tavolo/)); await until(() => rest[0].view.names.every(Boolean), 'pieno'); await sleep(300);
  await host.open(); await until(() => host.view?.names.every(Boolean), 'pieno'); await post('/api/tavoli/push', { token: rest[2].token, codes: [host.code], sub: sub('lucia') }); await rest[2].close();
  got.lucia = []; host.send({ t: 'start' }); await heard('lucia', /Siete tutti al tavolo: Si comincia/);
  const [M1, G1, L1] = rest; await until(() => host.view.status === 'playing', 'via');
  const three = [host, M1, G1], first = host.view.hand!.turn; while (host.view.hand!.turn !== 3) { const p = three.find((x) => x.view.you === host.view.hand!.turn)!, n = host.view.ev!.n; p.send({ t: 'move', move: think(p.view) }); await until(() => host.view.ev!.n > n, 'mossa'); }
  if (first !== 3) await heard('lucia', /Tocca a te/); // altrimenti l'ha già detto l'avviso d'inizio
  M1.send({ t: 'pause' }); await until(() => host.view.paused, 'pausa'); for (const p of three) p.send({ t: 'resume' }); await heard('lucia', /ti aspettano: Vogliono riprendere la partita in pausa\. Manchi solo tu/);
  G1.send({ t: 'quit' }); await heard('lucia', /Giulia ha lasciato il tavolo/);
  ok(L1.other.length === 0, 'nessun messaggio inatteso');
}
console.log('Tutto a posto');
process.exit(0);
