import { useEffect, useState } from 'preact/hooks';
import { load, store } from './prefs';
import { disablePush, enablePush, PushError, pushState, testPush, type PushState } from './push';
import { Icon, Sheet } from './ui';

// Stato unico per tutta la pagina: invito, riga in fondo e finestra mostrano sempre la stessa cosa.
type Phase = '' | 'ask' | 'slow' | 'on' | 'link' | 'off' | 'test' | 'sent';
const now = { phase: '' as Phase, err: '', hidden: load('noPush', false) };
const subs = new Set<() => void>();
const set = (p: Partial<typeof now>) => { Object.assign(now, p); subs.forEach((f) => f()); };
let turn = 0;
async function run(what: 'on' | 'off' | 'test') {
  const me = ++turn, mine = (p: Partial<typeof now>) => { if (me === turn) set(p); };
  set({ phase: what === 'on' ? 'ask' : what, err: '' });
  // Molti browser mostrano la richiesta solo come una piccola icona: dopo un attimo si spiega dove guardare.
  const t = setTimeout(() => { if (now.phase === 'ask') mine({ phase: 'slow' }); }, 2500);
  try {
    if (what === 'on') await enablePush(() => { mine({ phase: 'on' }); setTimeout(() => { if (now.phase === 'on') mine({ phase: 'link' }); }, 3000); });
    else if (what === 'off') await disablePush();
    else await testPush();
    mine({ phase: what === 'test' ? 'sent' : '' });
  } catch (e) {
    mine({ phase: '', err: e instanceof PushError ? e.message : 'Qualcosa non ha funzionato. Ricarica la pagina e riprova.' });
  }
  clearTimeout(t);
}
function usePush() {
  const [, tick] = useState(0);
  useEffect(() => {
    const f = () => tick((n) => n + 1);
    subs.add(f);
    // Al ritorno dalle impostazioni del telefono il permesso può essere cambiato.
    document.addEventListener('visibilitychange', f);
    return () => { subs.delete(f); document.removeEventListener('visibilitychange', f); };
  }, []);
  return { ...now, state: pushState() };
}

const SLOW = 'Il browser aspetta il tuo permesso: scegli Consenti. Se non vedi la richiesta, tocca l’icona a sinistra dell’indirizzo (o la campanella) e attiva Notifiche.';
const LINK = 'Permesso ricevuto. Il browser si sta collegando al suo servizio di notifiche: la prima volta può volerci fino a un minuto.';
const LABEL: Record<PushState, string> = { on: 'Notifiche attive', off: 'Notifiche disattivate', denied: 'Notifiche bloccate', install: 'Notifiche disattivate', none: 'Notifiche non disponibili' };
const button = (phase: Phase) => (phase === 'ask' ? 'In attesa…' : phase === 'slow' ? 'Riprova' : phase === 'on' || phase === 'link' ? 'Attivo…' : 'Attiva');

/** Invito ad attivarle, dove servono davvero. Chiuso o accettato, al suo posto resta la riga in fondo. */
export function PushInvite({ text }: { text: string }) {
  const { state, phase, err, hidden } = usePush();
  if (hidden || state !== 'off') return null;
  return (
    <div class="invite">
      <p role="status">{err || (phase === 'slow' ? SLOW : phase === 'link' ? LINK : text)}</p>
      <button class="btn" disabled={phase === 'ask' || phase === 'on' || phase === 'link'} onClick={() => run('on')}>{button(phase)}</button>
      <button class="icon" aria-label="Chiudi l’invito alle notifiche" onClick={() => { store('noPush', true); set({ hidden: true }); }}><Icon n="close" /></button>
    </div>
  );
}

/** Finestra unica per attivarle, provarle e disattivarle. */
export function PushSheet({ onClose }: { onClose: () => void }) {
  const { state, phase, err } = usePush();
  const busy = phase !== '' && phase !== 'slow' && phase !== 'sent';
  return (
    <Sheet title={LABEL[state]} onClose={onClose}>
      {state === 'on' && (
        <>
          <p>Questo dispositivo ti avvisa quando tocca a te, quando qualcuno ti aspetta e quando chiede una pausa o la rivincita.</p>
          <button class="btn" disabled={busy} onClick={() => run('test')}>{phase === 'test' ? 'Mando…' : 'Manda una notifica di prova'}</button>
          {phase === 'sent' && <p role="status">Mandata. Se non la vedi entro pochi secondi, controlla che le notifiche del browser siano permesse nelle impostazioni del telefono o del computer e che non sia attivo “Non disturbare”.</p>}
          <button class="btn danger" disabled={busy} onClick={() => { store('noPush', true); set({ hidden: true }); void run('off'); }}>{phase === 'off' ? 'Disattivo…' : 'Disattiva le notifiche'}</button>
        </>
      )}
      {state === 'off' && (
        <>
          <p role="status">{phase === 'slow' ? SLOW : phase === 'link' ? LINK : 'Attivandole ti avviso quando tocca a te, quando qualcuno ti aspetta e quando chiede una pausa o la rivincita, anche ad app chiusa.'}</p>
          <button class="btn main" disabled={busy} onClick={() => run('on')}>{phase === '' ? 'Attiva le notifiche' : button(phase)}</button>
        </>
      )}
      {state === 'denied' && (
        <>
          <p>Il browser blocca le notifiche di questo sito, e solo tu puoi sbloccarle:</p>
          <ul class="steps">
            <li><b>Nel browser:</b> tocca l’icona a sinistra dell’indirizzo, poi Autorizzazioni o Impostazioni sito, e consenti le notifiche.</li>
            <li><b>App installata su Android:</b> tieni premuta l’icona di Burraco, poi Informazioni app, Notifiche.</li>
          </ul>
          <p class="dim">Poi torna qui e premi Attiva.</p>
        </>
      )}
      {state === 'install' && <p>Su iPhone e iPad le notifiche esistono solo per le app aggiunte alla schermata Home: in Safari tocca Condividi, poi Aggiungi alla schermata Home, e apri Burraco da lì.</p>}
      {state === 'none' && <p>Questo browser non permette le notifiche. Con Chrome, Edge o Firefox funzionano.</p>}
      {err && <p class="error" role="alert">{err}</p>}
    </Sheet>
  );
}

/** In fondo alla pagina: dice sempre se sono attive e apre la finestra. */
export function PushStatus() {
  const { state, hidden } = usePush();
  const [open, setOpen] = useState(false);
  // Finché l'invito è visibile, basta quello.
  const invited = state === 'off' && !hidden;
  return (
    <>
      {!invited && <button class="push-status" onClick={() => { set({ err: '', phase: now.phase === 'sent' ? '' : now.phase }); setOpen(true); }}>{LABEL[state]} <u>Modifica</u></button>}
      {open && <PushSheet onClose={() => setOpen(false)} />}
    </>
  );
}
/** Voce nelle impostazioni. */
export function PushSetting() {
  const { state } = usePush();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" class="toggle push-row" onClick={() => { set({ err: '' }); setOpen(true); }}><span>{LABEL[state]}</span><u>Modifica</u></button>
      {open && <PushSheet onClose={() => setOpen(false)} />}
    </>
  );
}
