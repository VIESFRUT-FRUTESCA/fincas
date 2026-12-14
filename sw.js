// Guarda la app (no los datos) para que abra rápido y se pueda instalar.
const CACHE = 'fincas-v6';
const ARCHIVOS = ['./', './index.html', './app.js', './config.js', './manifest.webmanifest',
  './icono-192.png', './icono-512.png', './icono-mask-512.png', './icono-180.png', './favicon.png'];

self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(ARCHIVOS))); self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;      // los datos siempre van en vivo
  // primero la red (versión nueva); sin señal, lo guardado
  e.respondWith(fetch(e.request).then(r => { const c = r.clone(); caches.open(CACHE).then(x => x.put(e.request, c)); return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true })));
});
