import { useEffect, useState } from 'preact/hooks';
import { other, type View } from '../shared/engine';
import { RESUME_SECS, type ClientMsg } from '../shared/protocol';
import { buzz, sfx } from './sound';

export function Ready({ names, ready, call, children }: { names: [string, string]; ready: [boolean, boolean]; call: boolean; children: string }) {
  return (
    <div class={`ready ${call ? 'call' : ''}`} role="status">
      <p>{children}</p>
      <ul>{names.map((n, i) => (
        <li key={i} class={ready[i] ? 'yes' : ''}><i aria-hidden="true">{ready[i] ? '✓' : ''}</i>{n}<span class="sr">{ready[i] ? ': confermato' : ': in attesa'}</span></li>
      ))}</ul>
    </div>
  );
}

/** Copre tutto il tavolo: durante la pausa il server non manda carte a nessuno. */
export function Pause({ view, lost, send, onExit }: { view: View; lost: boolean; send: (m: ClientMsg) => boolean; onExit: () => void }) {
  const p = view.paused!, you = view.you, opp = other(you), rival = view.names[opp] ?? 'Avversario';
  const me = p.ready[you], them = p.ready[opp], call = them && !me;
  useEffect(() => {
    if (!call) return;
    sfx('turn');
    buzz([40, 60, 40]);
    document.title = `${rival} ti aspetta! Burraco`;
    return () => { document.title = 'Burraco'; };
  }, [call]);
  return (
    <main class="home pause">
      <h1>Pausa</h1>
      <p class="lead">{p.by === you ? 'Hai messo in pausa la partita.' : `${rival} ha messo in pausa la partita.`} Carte coperte e tempo fermo per entrambi.</p>
      <Ready names={['Tu', rival]} ready={[me, them]} call={call}>
        {call ? `${rival} vuole riprendere`
          : me && them ? `Siete pronti: si riparte appena ${rival} torna al tavolo`
            : me ? (p.here ? `Fatto. Ora tocca a ${rival} confermare` : `Fatto. ${rival} non è al tavolo: si riparte quando rientra e conferma`)
              : view.refused ? `${rival} per ora non può. Puoi riprovare quando vuoi` : 'Si riparte quando confermate entrambi'}
      </Ready>
      <button class="btn main xl" disabled={me} onClick={() => send({ t: 'resume' })}>{me ? `Aspetto ${rival}…` : 'Riprendi'}</button>
      {me && <button class="btn xl" onClick={() => send({ t: 'withdraw' })}>Annulla la richiesta</button>}
      {call && <button class="btn xl" onClick={() => send({ t: 'decline' })}>Non ora</button>}
      <button class="btn xl" onClick={onExit}>Torna alla home</button>
      {lost && <p class="waiting" role="status"><i />Connessione persa, mi ricollego</p>}
    </main>
  );
}

export function Countdown({ onEnd }: { onEnd: () => void }) {
  const [n, setN] = useState(RESUME_SECS);
  useEffect(() => {
    if (!n) return onEnd();
    sfx('tick');
    const t = setTimeout(() => setN(n - 1), 1000);
    return () => clearTimeout(t);
  }, [n]);
  return <main class="count-in"><span key={n} role="timer" aria-label={`Si riparte tra ${n}`}>{n || ''}</span></main>;
}
