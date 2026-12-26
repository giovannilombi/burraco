# Burraco

Gioca: https://burraco.giovanni-lombi.workers.dev

Burraco in due, in tre (ognuno per sé o con alleanza) e in quattro a coppie, nel browser e installabile come app su Android. Si crea una partita, si manda il link e si gioca in tempo reale.

- `shared/`: regole e punteggi, usati sia dal server sia dal client. `engine.ts` è il gioco a due, `tavolo.ts` quello in tre e in quattro
- `worker/`: Cloudflare Worker e un Durable Object per ogni partita, che custodisce le carte e verifica le mosse
- `src/`: interfaccia (Preact, Vite)
- `test/`: test delle regole, con partite simulate
- `scripts/`: prove end-to-end con browser reali e generazione delle icone

```sh
npm install
npm run dev      # http://localhost:8787
npm test
npm run deploy         # richiede `npx wrangler login`
npm run deploy:prova   # sito di prova separato: https://burraco-prova.giovanni-lombi.workers.dev
```

## Tornare alla versione di prima

Il tag `v1-uno-contro-uno` è il sito com'era prima dei tavoli. Per ripubblicarlo si usa il ramo `ripristino-1vs1`, che è lo stesso gioco con in più quanto serve a Cloudflare per accettarlo dopo i tavoli:

```sh
git switch ripristino-1vs1 && npm run deploy   # poi: git switch main
```

Le partite a due restano; i tavoli non si aprono, ma i loro dati non si perdono.

## Notifiche

Il Worker firma e cifra da solo le notifiche push. Serve una chiave privata, da creare una volta sola:

```sh
node scripts/vapid.mjs | npx wrangler secret put VAPID_KEY
```

In locale la stessa variabile va in `.dev.vars`, che resta fuori dal repository. Anche il ritratto della home (`src/assets/regina.webp`) resta fuori: senza, compare una normale donna di cuori.

## Prove

`node scripts/e2e-pausa.mjs` prova pausa, rivincita, storico e notifiche; `node scripts/e2e-push.mjs` manda una notifica vera attraverso Chrome. Le prove end-to-end richiedono Google Chrome e il server di sviluppo attivo: `OUT=/tmp/shots sh scripts/e2e.sh` e `OUT=/tmp/shots sh scripts/e2e.sh e2e-timer`. Per i tavoli da tre e da quattro: `server-tavolo` (protocollo) ed `e2e-tavolo` (browser), sempre con `scripts/e2e.sh`.
