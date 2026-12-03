// Service worker: rete prima, cache come riserva.
// Serve a far partire l'app anche senza connessione (i dati però vengono dal database online).
// Le richieste al database (supabase.co) NON passano di qui.
const CACHE = 'piazza-v4';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'config.js', 'schema.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];
const CDN = 'cdn.jsdelivr.net';

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  const mio = url.origin === location.origin;
  if (!mio && url.hostname !== CDN) return;   // tutto il resto va dritto in rete
  e.respondWith(
    fetch(e.request).then(res => {
      if (res.ok || res.type === 'opaque') {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(e.request, copy));
      }
      return res;
    }).catch(() => caches.match(e.request).then(r => r || (mio ? caches.match('index.html') : Response.error())))
  );
});
