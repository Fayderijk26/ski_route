// Service worker: app werkt ook met slecht/geen bereik op de berg.
const APP = 'skiroute-app-v1';
const TILES = 'skiroute-tiles-v1';
const SHELL = ['./', 'index.html', 'style.css', 'app.js', 'router.js', 'manifest.webmanifest', 'icon.svg', 'icon-192.png',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css', 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'];

self.addEventListener('install', (e) => { e.waitUntil(caches.open(APP).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(self.clients.claim()); });

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return; // Overpass (POST) gaat altijd via internet; data wordt in de app bewaard
  const url = new URL(req.url);
  // kaarttegels: eerst uit cache (bekeken stukken kaart blijven beschikbaar)
  if (/tile\.opentopomap\.org|tile\.openstreetmap\.org|tiles\.opensnowmap\.org/.test(url.hostname)) {
    e.respondWith(caches.open(TILES).then(async (c) => {
      const hit = await c.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok || res.type === 'opaque') c.put(req, res.clone());
      return res;
    }));
    return;
  }
  if (url.hostname.includes('nominatim')) return;
  // app zelf: eerst internet (zodat updates doorkomen), anders cache
  e.respondWith(fetch(req).then((res) => {
    if (res.ok) caches.open(APP).then((c) => c.put(req, res.clone()));
    return res;
  }).catch(() => caches.match(req).then((r) => r || caches.match('index.html'))));
});
