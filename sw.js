/*
 * App instalable: este programa solo hace que la aplicación abra aunque no haya conexión.
 * Siempre pide primero la versión de internet (así cada cambio publicado llega a la web y a la app a la vez)
 * y solo si no hay conexión usa la última copia guardada. Nunca guarda datos: OneDrive y Microsoft no pasan por aquí.
 */
const CACHE = 'presupuesto-casa';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return; // OneDrive, Microsoft…: sin tocar
  e.respondWith(
    fetch(req).then(resp => {
      if (resp.ok) { const copia = resp.clone(); caches.open(CACHE).then(c => c.put(req, copia)); }
      return resp;
    }).catch(() => caches.match(req, { ignoreSearch: req.mode === 'navigate' }).then(r => r || caches.match('./')))
  );
});
