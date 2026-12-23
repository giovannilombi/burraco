# Burraco

Gioca: https://burraco.giovanni-lombi.workers.dev

Burraco uno contro uno nel browser, installabile come app su Android. Si crea una partita, si manda il link e si gioca in tempo reale.

- `shared/`: regole e punteggi, usati sia dal server sia dal client
- `worker/`: Cloudflare Worker e un Durable Object per ogni partita, che custodisce le carte e verifica le mosse
- `src/`: interfaccia (Preact, Vite)
- `test/`: test delle regole, con partite simulate
- `scripts/`: prove end-to-end con browser reali e generazione delle icone

```sh
npm install
npm run dev      # http://localhost:8787
npm test
npm run deploy   # richiede `npx wrangler login`
```

Le prove end-to-end richiedono Google Chrome e il server di sviluppo attivo: `OUT=/tmp/shots sh scripts/e2e.sh` e `OUT=/tmp/shots sh scripts/e2e.sh e2e-timer`.
