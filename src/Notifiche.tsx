import { useEffect, useState } from 'preact/hooks';
import { load, store } from './prefs';
import { disablePush, enablePush, pushState } from './push';
import { Icon, Sheet, Toggle } from './ui';

// Stato condiviso: attivandole dall'invito, si aggiorna anche la riga in fondo alla pagina.
const subs = new Set<() => void>();
function usePush() {
  const [state, setState] = useState(pushState);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    const f = () => setState(pushState());
    subs.add(f);
    return () => void subs.delete(f);
  }, []);
  const run = async (on: boolean) => {
    setBusy(true);
    setErr('');
    try {
      await (on ? enablePush() : disablePush());
      // Chi le spegne non vuole ritrovarsi l'invito: restano nelle impostazioni.
      if (!on) store('noPush', true);
    } catch { setErr('Non sono riuscito a cambiare le notifiche. Controlla la connessione e riprova.'); }
    setBusy(false);
    subs.forEach((f) => f());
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

/** Invito ad attivarle, dove servono davvero. Sparisce appena sono attive o se lo si chiude. */
export function PushInvite({ text }: { text: string }) {
  const { state, busy, err, run } = usePush();
  const [asked] = useState(state === 'off');
  const [hidden, setHidden] = useState(() => load('noPush', false));
  if (!asked || hidden || state === 'on') return null;
  return (
    <div class="invite" role="status">
      <p>{err || (state === 'denied' ? HELP.denied : text)}</p>
      {state === 'off' && <button class="btn" disabled={busy} onClick={() => run(true)}>{busy ? 'Attivo…' : 'Attiva'}</button>}
      {state === 'off' && <button class="icon" aria-label="Chiudi l’invito alle notifiche" onClick={() => { store('noPush', true); setHidden(true); }}><Icon n="close" /></button>}
    </div>
  );
}

/** In fondo alla pagina, quando sono attive. */
export function PushStatus() {
  const { state, busy, err, run } = usePush();
  const [open, setOpen] = useState(false);
  if (state !== 'on') return null;
  return (
    <div class="push-status">Notifiche attive <button onClick={() => setOpen(true)}>Modifica</button>
      {open && (
        <Sheet title="Notifiche attive" onClose={() => setOpen(false)}>
          <p>Questo dispositivo ti avvisa quando tocca a te, quando qualcuno ti aspetta e quando chiede una pausa o la rivincita.</p>
          {err && <p class="error" role="alert">{err}</p>}
          <button class="btn danger" disabled={busy} onClick={() => run(false)}>{busy ? 'Disattivo…' : 'Disattiva le notifiche'}</button>
          <p class="dim">Puoi riattivarle dalle impostazioni.</p>
        </Sheet>
      )}
    </div>
  );
}
