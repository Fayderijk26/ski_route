// Service worker: app werkt ook met slecht/geen bereik op de berg.
const APP = 'piste-app-v4';
const TILES = 'piste-tiles-v1';
const LIBS = 'piste-libs-v1';
const SHELL = ['./', 'index.html', 'css/app.css', 'js/router.js', 'js/analyze.js', 'js/util.js', 'js/map.js', 'js/area.js',
  'js/cloud.js', 'js/route.js', 'js/track.js', 'js/share.js', 'js/account.js', 'js/app.js',
  'manifest.webmanifest', 'icon.svg', 'icon-192.png'];

self.addEventListener('install', (e) => { e.waitUntil(caches.open(APP).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('skiroute-') || (k.startsWith('piste-app-') && k !== APP)).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

const TILE_HOSTS = /tiles\.openfreemap\.org|elevation-tiles-prod|arcgisonline\.com|tile\.opentopomap\.org/;
const LIB_HOSTS = /unpkg\.com|cdn\.jsdelivr\.net|fonts\.googleapis\.com|fonts\.gstatic\.com/;

async function cacheFirst(cacheName, req, max) {
  const c = await caches.open(cacheName);
  const hit = await c.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok || res.type === 'opaque') {
    c.put(req, res.clone());
    if (max && Math.random() < 0.02) trim(c, max);
  }
  return res;
}
async function trim(c, max) {
  const keys = await c.keys();
  for (let i = 0; i < keys.length - max; i++) await c.delete(keys[i]);
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return; // Overpass/Supabase-schrijfacties gaan altijd via internet
  const url = new URL(req.url);
  if (url.hostname.includes('supabase.co') || url.hostname.includes('nominatim')) return;
  // stijl-JSON van de kaart: liefst vers, anders uit cache
  if (url.hostname === 'tiles.openfreemap.org' && (url.pathname.startsWith('/styles/') || url.pathname === '/planet')) {
    e.respondWith(fetch(req).then((res) => { const cl = res.clone(); caches.open(TILES).then((c) => c.put(req, cl)); return res; }).catch(() => caches.match(req)));
    return;
  }
  if (TILE_HOSTS.test(url.hostname)) { e.respondWith(cacheFirst(TILES, req, 6000)); return; }
  if (LIB_HOSTS.test(url.hostname)) { e.respondWith(cacheFirst(LIBS, req)); return; }
  if (url.origin !== location.origin) return;
  // app zelf: eerst internet (zodat updates doorkomen), anders cache
  e.respondWith(fetch(req).then((res) => {
    if (res.ok) { const cl = res.clone(); caches.open(APP).then((c) => c.put(req, cl)); }
    return res;
  }).catch(() => caches.match(req, { ignoreSearch: true }).then((r) => r || caches.match('index.html'))));
});
