// Hält nur die Oberfläche vor, damit die App auch bei schlechtem Netz startet. Eure Zahlen laufen hier nie durch.
const CACHE = 'haushalt-6a81784fd7';
const DATEIEN = ['./', 'index.html', 'config.js', 'verbindung.js', 'app.js', 'manifest.webmanifest', 'icon-192.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(DATEIEN)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys()
  .then(ks => Promise.all(ks.filter(k => k.startsWith('haushalt-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
// Benachrichtigung: Das Signal kommt ohne Inhalt, den Text holt das Gerät selbst ab. Klappt das nicht, erscheint ein neutraler Satz.
self.addEventListener('push', e => e.waitUntil(caches.match('zugang', { cacheName: 'zugang' }).then(r => r.json())
  .then(z => fetch(z.api, { method: 'POST', body: JSON.stringify({ fn: 'apiPushText', args: [], schluessel: z.schluessel }), headers: { 'Content-Type': 'text/plain;charset=utf-8' }, credentials: 'omit', signal: AbortSignal.timeout(15000) }))
  .then(r => r.json()).then(j => j.data).catch(() => ({}))
  .then(d => self.registration.showNotification('Haushalt', { ...(d.nr ? { tag: 'h' + d.nr } : {}), body: d.text || 'Es gibt etwas Neues.', icon: 'icon-192.png', lang: 'de' }))));
self.addEventListener('notificationclick', e => { e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(l => l.length ? l[0].focus() : self.clients.openWindow('./'))); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => {
    if (r.ok) { const k = r.clone(); caches.open(CACHE).then(c => c.put(e.request, k)); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || Response.error())));
});
