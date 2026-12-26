// Guscio dell'app disponibile subito; le pagine vengono sempre chieste prima alla rete.
const CACHE = 'burraco-v2';
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.add('/')).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(
  caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  if (e.request.mode === 'navigate') {
    e.respondWith(fetch(e.request).then((r) => {
      if (r.ok) { const copy = r.clone(); e.waitUntil(caches.open(CACHE).then((c) => c.put('/', copy))); }
      return r;
    }).catch(() => caches.match('/')));
  } else if (url.pathname.startsWith('/assets/')) {
    e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request).then((r) => {
      const page = (r.headers.get('content-type') || '').startsWith('text/html');
      if (r.ok && !page) { const copy = r.clone(); e.waitUntil(caches.open(CACHE).then((c) => c.put(e.request, copy))); }
      return r;
    })));
  }
});

// Notifiche: arrivano anche ad app chiusa. Il server le manda solo a chi non ha la partita davanti.
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data.json(); } catch { /* messaggio illeggibile: resta il testo generico */ }
  const url = d.url || '/';
  e.waitUntil(self.registration.showNotification(d.title || 'Burraco', {
    body: d.body || 'C’è una novità in una tua partita.', tag: url, renotify: true, data: { url },
    icon: '/icon-192.png', badge: '/badge.png', lang: 'it', vibrate: [80, 60, 80],
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || '/', location.origin).href;
  e.waitUntil((async () => {
    const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const here = tabs.find((c) => c.url === url);
    if (here) return here.focus();
    const any = tabs[0];
    if (any) { try { await any.focus(); return await any.navigate(url); } catch { /* scheda non controllabile: se ne apre una nuova */ } }
    return self.clients.openWindow(url);
  })());
});
