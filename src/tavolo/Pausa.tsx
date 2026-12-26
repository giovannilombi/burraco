import { useEffect, useState } from 'preact/hooks';
import { AWAY_SECS, closers, list, type TableMsg, type TableView } from '../../shared/tavolo';
import { buzz, sfx } from '../sound';
import { Sheet } from '../ui';

/** Assenze aggiornate mentre si guarda: il server manda i millisecondi, qui il tempo continua a scorrere. */
function useAway(view: TableView, at: number) {
  const [, tick] = useState(0);
  useEffect(() => { const i = setInterval(() => tick((n) => n + 1), 5000); return () => clearInterval(i); }, []);
  return view.away.map((a) => (a === null ? null : a + performance.now() - at));
}
const isMissing = (view: TableView, away: (number | null)[]) => (i: number) => view.quit[i] || (away[i] ?? 0) >= AWAY_SECS * 1000 - 100;
function since(ms: number) {
  const m = Math.floor(ms / 60_000), h = Math.floor(m / 60);
  return m < 60 ? (m <= 1 ? 'un minuto' : `${m} minuti`) : h === 1 ? 'un’ora' : h < 48 ? `${h} ore` : `${Math.floor(h / 24)} giorni`;
}

/** Chi manca, e la possibilità di chiudere la partita se chi c'è è d'accordo. */
export function Missing({ view, at, send, always = false }: { view: TableView; at: number; send: (m: TableMsg) => boolean; always?: boolean }) {
  const away = useAway(view, at), [sure, setSure] = useState(false);
  const you = view.you, name = (i: number) => view.names[i]!, all = view.names.map((_, i) => i);
  const gone = all.filter((i) => i !== you && isMissing(view, away)(i)), need = closers(away, view.quit);
  const yes = all.filter((i) => view.closing[i]), them = yes.filter((i) => i !== you), left = (need ?? []).filter((i) => i !== you && !view.closing[i]);
  if (!always && !gone.length && !yes.length) return null;
  return (
    <>
      {!always && gone.length > 0 && <p>{gone.map((i) => (view.quit[i] ? `${name(i)} ha lasciato il tavolo.` : `${name(i)} non è al tavolo da ${since(away[i]!)}.`)).join(' ')}</p>}
      {them.length > 0 && !view.closing[you] ? (
        <div class="ready call" role="alert">
          <p>{list(them.map(name))} {them.length > 1 ? 'vogliono' : 'vuole'} chiudere la partita</p>
          <button class="btn" onClick={() => send({ t: 'close', on: true })}>Sono d’accordo: chiudi</button>
        </div>
      ) : view.closing[you] ? (
        <>
          <p role="status">Hai proposto di chiudere la partita. {left.length ? `Serve ancora il sì di ${list(left.map(name))}.` : ''}</p>
          <button class="btn" onClick={() => send({ t: 'close', on: false })}>Ci ripenso, aspettiamo</button>
        </>
      ) : <button class="btn quiet" onClick={() => setSure(true)}>Chiudi la partita, se siete tutti d’accordo</button>}
      {sure && (
        <Sheet title="Chiudere la partita?" onClose={() => setSure(false)}>
          {need ? <p>Finisce qui per tutti, senza vincitore. {left.length ? `Serve anche il sì di ${list(left.map(name))}.` : 'Non c’è nessun altro a cui chiederlo.'}</p>
            : <p>Al tavolo ci sei solo tu, e per chiudere serve il sì di almeno un’altra persona. Puoi aspettare che torni qualcuno oppure abbandonare.</p>}
          <div class="row">
            <button class="btn" onClick={() => setSure(false)}>Aspettiamo</button>
            {need && <button class="btn danger" onClick={() => { send({ t: 'close', on: true }); setSure(false); }}>{left.length ? 'Proponi di chiudere' : 'Chiudi la partita'}</button>}
          </div>
        </Sheet>
      )}
    </>
  );
}

/** Copre tutto il tavolo: durante la pausa il server non manda carte a nessuno. */
export function Pause({ view, at, lost, send, onExit }: { view: TableView; at: number; lost: boolean; send: (m: TableMsg) => boolean; onExit: () => void }) {
  const p = view.paused!, you = view.you, name = (i: number) => view.names[i]!, away = useAway(view, at), missing = isMissing(view, away);
  const order = view.names.map((_, i) => (you + i) % view.names.length), others = order.slice(1);
  const gone = others.filter(missing), ready = others.filter((i) => p.ready[i]), me = p.ready[you], auto = p.by === -1;
  const call = ready.length > 0 && !me, who = `${list(ready.map(name))} ${ready.length > 1 ? 'ti aspettano' : 'ti aspetta'}`;
  useEffect(() => {
    if (!call) return;
    sfx('turn');
    buzz([40, 60, 40]);
    document.title = `${who}! Burraco`;
    return () => { document.title = 'Burraco'; };
  }, [call, ready.length]);
  const state = (i: number): [string, string] =>
    view.quit[i] ? ['gone', 'ha lasciato il tavolo'] : missing(i) ? ['gone', `manca da ${since(away[i]!)}`] : away[i] !== null && i !== you ? ['', 'non è al tavolo'] : p.ready[i] ? ['yes', 'c’è'] : ['', 'da confermare'];
  const left = others.filter((i) => !p.ready[i] || away[i] !== null);
  return (
    <main class="home pause">
      <h1>{gone.length ? `${gone.length > 1 ? 'Mancano' : 'Manca'} ${list(gone.map(name))}` : 'Pausa'}</h1>
      <p class="lead">{auto ? (gone.length ? 'Il tavolo si è fermato da solo: carte coperte e tempo fermo. Si riparte da qui.' : 'Siete di nuovo tutti al tavolo.') : `${p.by === you ? 'Hai messo in pausa la partita.' : `${name(p.by)} ha messo in pausa la partita.`} Carte coperte e tempo fermo per tutti.`} {!gone.length && 'Si riparte quando confermate tutti.'}</p>
      <ul class="roll">{order.map((i) => {
        const [cls, text] = state(i);
        return <li key={i} class={cls}><i aria-hidden="true">{cls === 'yes' ? '✓' : cls === 'gone' ? '!' : ''}</i>{i === you ? 'Tu' : name(i)}<span>{text}</span></li>;
      })}</ul>
      {!me && view.refused !== null && view.refused !== you && <p role="status">{name(view.refused)} per ora non può. Puoi riprovare quando vuoi.</p>}
      <button class={`btn xl ${me ? '' : 'main'}`} disabled={me} onClick={() => send({ t: 'resume' })}>{me ? (left.length ? `Aspetto ${list(left.map(name))}…` : 'Si riparte…') : auto ? 'Ci sono, riprendiamo' : 'Riprendi'}</button>
      {me && <button class="btn xl" onClick={() => send({ t: 'withdraw' })}>Annulla la conferma</button>}
      {call && !auto && <button class="btn xl" onClick={() => send({ t: 'decline' })}>Non ora</button>}
      <button class="btn xl" onClick={onExit}>Torna alla home</button>
      <Missing view={view} at={at} send={send} always />
      {lost && <p class="waiting" role="status"><i />Connessione persa, mi ricollego</p>}
    </main>
  );
}
