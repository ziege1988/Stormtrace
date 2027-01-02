// Service Worker: App-Hülle offline verfügbar, Daten immer frisch aus dem Netz.
const CACHE = 'stormtrace-v24';
const SHELL = ['./', 'index.html', 'styles.css', 'app.js', 'manifest.webmanifest', 'icon.svg',
  'shared/analysis.js', 'shared/env.js', 'shared/radar-core.js', 'shared/demo.js', 'shared/archive.js', 'shared/storm.js', 'shared/records.js', 'shared/summary.js', 'shared/dwd.js', 'shared/windtext.js', 'shared/parcel.js', 'shared/eta.js', 'shared/hist.js', 'shared/phase.js'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL))); self.skipWaiting(); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))); self.clients.claim(); });
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.pathname.includes('/api/') || url.origin !== location.origin) return;
  // Netzwerk zuerst, bei Ausfall Cache
  e.respondWith(fetch(e.request).then((r) => { const c = r.clone(); caches.open(CACHE).then((ca) => ca.put(e.request, c)); return r; }).catch(() => caches.match(e.request)));
});

// ---------- Web Push: Meldung auf Sperrbildschirm / Mitteilungszentrale ----------
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: 'Stormtrace', body: e.data?.text() || '' }; }
  const p = d.priority || 3;
  e.waitUntil(self.registration.showNotification(d.title || 'Stormtrace', {
    body: d.body || '', icon: 'icon-192.png', badge: 'icon-192.png',
    tag: d.tag || undefined, renotify: !!d.tag, requireInteraction: p >= 5, silent: p <= 1,
    timestamp: d.t || Date.now(), data: { url: './' },
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => {
    for (const c of cs) if ('focus' in c) return c.focus();
    return self.clients.openWindow(e.notification.data?.url || './');
  }));
});
