/* SafeCommerce admin service worker — installable app + new-order push alerts.
 * Network-first for pages (never a stale panel), cache-first only for the
 * content-hashed /admin/assets/ files. The API is never cached. */
const CACHE = 'sc-admin-v3';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  if (url.pathname.startsWith('/admin/assets/')) {
    event.respondWith(caches.open(CACHE).then(async (c) => {
      const hit = await c.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) c.put(req, res.clone());
      return res;
    }));
    return;
  }
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const res = await fetch(req);
        const c = await caches.open(CACHE);
        c.put('/admin/', res.clone());
        return res;
      } catch {
        const c = await caches.open(CACHE);
        return (await c.match('/admin/')) || new Response('<h3 style="font-family:sans-serif;padding:20px">You are offline.</h3>', { headers: { 'Content-Type': 'text/html' } });
      }
    })());
  }
});

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { title: 'SafeCommerce', body: event.data ? event.data.text() : '' }; }
  const title = data.title || 'SafeCommerce';
  event.waitUntil((async () => {
    // An open panel plays the order sound itself (web notifications can't pick a sound).
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) w.postMessage({ type: 'push', tag: data.tag || '', title });
    await self.registration.showNotification(title, {
    body: data.body || '',
    icon: '/admin/icon-192.png',
    badge: '/admin/badge-96.png',
    tag: data.tag || undefined,
    renotify: !!data.tag,
    vibrate: [120, 60, 120, 60, 400],
    silent: false,
    timestamp: Date.now(),
    data: { url: data.url || '/admin/orders' },
    });
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || '/admin/orders', self.location.origin).href;
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) {
      if (w.url.startsWith(self.location.origin + '/admin')) {
        await w.focus();
        try { await w.navigate(target); } catch { w.postMessage({ type: 'navigate', url: target }); }
        return;
      }
    }
    await self.clients.openWindow(target);
  })());
});
