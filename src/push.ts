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
async function tellServer(sub: PushSub | null) {
  const r = await fetch('/api/push', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token, codes: savedGames().map((g) => g.code), sub }) });
  if (!r.ok) throw new Error('Il server non ha registrato le notifiche');
}
async function subscribe() {
  const reg = await navigator.serviceWorker.ready;
  const { key } = (await (await fetch('/api/push')).json()) as { key: string | null };
  if (!key) throw new Error('Notifiche non disponibili sul server');
  const raw = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const old = await reg.pushManager.getSubscription();
  const same = old?.options.applicationServerKey && new Uint8Array(old.options.applicationServerKey).join() === raw.join();
  if (old && !same) await old.unsubscribe();
  const sub = plain(old && same ? old : await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw }));
  await tellServer(sub);
  store('push', sub);
}

/** Da chiamare al tocco di un pulsante: il browser chiede il permesso. */
export async function enablePush(): Promise<PushState> {
  if (!able) return pushState();
  if ((await Notification.requestPermission()) === 'granted') await subscribe();
  return pushState();
}
export async function disablePush(): Promise<PushState> {
  await tellServer(null);
  store('push', null);
  await (await (await navigator.serviceWorker.ready).pushManager.getSubscription())?.unsubscribe();
  return pushState();
}
/** Il browser può cambiare l'iscrizione da solo: all'avvio si controlla che sia ancora quella. */
export async function refreshPush() {
  if (pushState() !== 'on') return;
  const now = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
  if (now?.endpoint !== pushSub()?.endpoint) await subscribe();
}
