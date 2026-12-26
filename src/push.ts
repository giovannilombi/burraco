import type { PushSub } from '../shared/protocol';
import { load, savedGames, store, token } from './prefs';

/** 'install': su iPhone e iPad le notifiche esistono solo per l'app aggiunta alla schermata Home. */
export type PushState = 'on' | 'off' | 'denied' | 'install' | 'none';
const able = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const pushSub = () => load<PushSub | null>('push', null) ?? undefined;
export function pushState(): PushState {
  if (!able) return apple ? 'install' : 'none';
  if (Notification.permission === 'denied') return 'denied';
  return Notification.permission === 'granted' && pushSub() ? 'on' : 'off';
}

const plain = (s: PushSubscription): PushSub => {
  const k = s.toJSON().keys!;
  return { endpoint: s.endpoint, p256dh: k.p256dh, auth: k.auth };
};
/** Nessun passaggio può restare appeso: scaduto il tempo si dice che cosa non ha risposto. */
function within<T>(p: Promise<T>, secs: number, msg: string): Promise<T> {
  let t = 0;
  return Promise.race([p, new Promise<never>((_, no) => { t = window.setTimeout(() => no(new PushError(msg)), secs * 1000); })]).finally(() => clearTimeout(t));
}
/** Errore con un testo già adatto a chi legge. */
export class PushError extends Error {}
const OFFLINE = 'Il server non risponde. Controlla la connessione e riprova.';
async function post(path: string, body: unknown, secs = 12) {
  const r = await within(fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => { throw new PushError(OFFLINE); }), secs, OFFLINE);
  if (!r.ok) throw new PushError('Il server non ha accettato la richiesta. Riprova tra poco.');
}
async function tellServer(sub: PushSub | null) {
  const codes = (table: boolean) => savedGames().filter((g) => !!g.table === table).map((g) => g.code), tables = codes(true);
  await Promise.all([post('/api/push', { token, codes: codes(false), sub }), tables.length && post('/api/tavoli/push', { token, codes: tables, sub })]);
}
/** Notifica di prova: fa il giro completo, dal server al dispositivo. */
export const testPush = () => post('/api/push/test', { sub: pushSub() }, 30);

async function worker(): Promise<ServiceWorkerRegistration> {
  await navigator.serviceWorker.register('/sw.js').catch(() => { throw new PushError('Il browser non lascia lavorare l’app in background. Se la finestra è in incognito, riprova in una normale.'); });
  return within(navigator.serviceWorker.ready, 10, 'L’app non si è avviata in background. Ricarica la pagina e riprova.');
}
async function subscribe() {
  const reg = await worker();
  const { key } = (await within(fetch('/api/push').then((r) => r.json()), 12, OFFLINE).catch(() => { throw new PushError(OFFLINE); })) as { key: string | null };
  if (!key) throw new PushError('Le notifiche non sono disponibili in questo momento.');
  const raw = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const old = await reg.pushManager.getSubscription();
  const same = old?.options.applicationServerKey && new Uint8Array(old.options.applicationServerKey).join() === raw.join();
  if (old && !same) await old.unsubscribe();
  const refused = 'Il servizio di notifiche del browser non risponde. In Brave va attivato nelle impostazioni (Privacy, servizi Google per i messaggi push); altrimenti prova con Chrome.';
  // La prima volta il browser deve presentarsi al suo servizio: di solito pochi secondi, a volte più di mezzo minuto.
  let fresh = old && same ? old : null;
  for (let i = 0; !fresh; i++) {
    try {
      fresh = await within(reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw }), 75, refused);
    } catch (e) {
      if (e instanceof PushError || i === 2) throw new PushError(refused);
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  const sub = plain(fresh);
  await tellServer(sub);
  store('push', sub);
}

/** La risposta può arrivare dalla richiesta oppure dalle impostazioni del sito, anche dopo un po'. */
async function permission(): Promise<NotificationPermission> {
  if (Notification.permission !== 'default') return Notification.permission;
  let status: PermissionStatus | undefined;
  const changed = new Promise<void>((yes) => {
    navigator.permissions?.query({ name: 'notifications' }).then((s) => { status = s; s.onchange = () => yes(); }).catch(() => { /* resta la richiesta */ });
  });
  await Promise.race([Notification.requestPermission(), changed]);
  if (status) status.onchange = null;
  return Notification.permission;
}
/** Da chiamare al tocco di un pulsante. `onGranted` scatta quando il permesso c'è e resta solo da iscriversi. */
export async function enablePush(onGranted: () => void): Promise<void> {
  if (!able) return;
  const p = await permission();
  if (p === 'default') throw new PushError('Il browser ha chiuso la richiesta senza una risposta. Premi di nuovo Attiva e scegli Consenti.');
  if (p !== 'granted') return;
  onGranted();
  await subscribe();
  // Conferma visibile. Se non parte, l'iscrizione resta comunque valida.
  void testPush().catch(() => {});
}
export async function disablePush(): Promise<void> {
  await tellServer(null);
  store('push', null);
  await (await (await worker()).pushManager.getSubscription())?.unsubscribe();
}
/** Il browser può cambiare l'iscrizione da solo: all'avvio si controlla che sia ancora quella. */
export async function refreshPush() {
  if (pushState() !== 'on') return;
  const now = await (await worker()).pushManager.getSubscription();
  if (now?.endpoint !== pushSub()?.endpoint) await subscribe();
}
