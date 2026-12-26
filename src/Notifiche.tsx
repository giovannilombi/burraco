import { useState } from 'preact/hooks';
import { load, store } from './prefs';
import { disablePush, enablePush, pushState } from './push';
import { Icon, Toggle } from './ui';

function usePush() {
  const [state, setState] = useState(pushState);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const run = async (on: boolean) => {
    setBusy(true);
    setErr('');
    try { setState(await (on ? enablePush() : disablePush())); } catch { setErr('Non sono riuscito a cambiare le notifiche. Controlla la connessione e riprova.'); }
    setBusy(false);
  };
  return { state, busy, err, run };
}
const HELP = {
  denied: 'Le notifiche sono bloccate per questo sito: riattivale dalle impostazioni del browser o dell’app.',
  install: 'Per ricevere notifiche su iPhone e iPad aggiungi prima Burraco alla schermata Home.',
  none: 'Questo browser non permette le notifiche.',
};

/** Voce nelle impostazioni. */
export function PushSetting() {
  const { state, busy, err, run } = usePush();
  if (state !== 'on' && state !== 'off') return <p class="dim">{HELP[state]}</p>;
  return (
    <>
      <Toggle on={state === 'on'} set={(on) => { if (!busy) void run(on); }}>Notifiche: tocca a te, rivincita, pausa</Toggle>
      {err && <p class="error" role="alert">{err}</p>}
    </>
  );
}

/** Invito ad attivarle, dove servono davvero. Una volta chiuso non torna. */
export function PushInvite({ text }: { text: string }) {
  const { state, busy, err, run } = usePush();
  const [asked] = useState(state === 'off');
  const [hidden, setHidden] = useState(() => load('noPush', false));
  if (!asked || hidden) return null;
  return (
    <div class="invite" role="status">
      <p>{err || (state === 'on' ? 'Notifiche attive su questo dispositivo.' : state === 'denied' ? HELP.denied : text)}</p>
      {state === 'off' && <button class="btn" disabled={busy} onClick={() => run(true)}>{busy ? 'Attivo…' : 'Attiva'}</button>}
      {state === 'off' && <button class="icon" aria-label="Non ora" onClick={() => { store('noPush', true); setHidden(true); }}><Icon n="close" /></button>}
    </div>
  );
}
