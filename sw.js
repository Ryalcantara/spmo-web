// App shell offline. The registry itself lives in the 'spmo-data' cache, written by app.js.
const SHELL = 'spmo-shell-v7';
const FILES = [
  './', 'app.js', 'history.js', 'search.js', 'app.css', 'manifest.webmanifest', 'icon.svg', 'icon-180.png', 'icon-192.png', 'icon-512.png',
  'vendor/framework7-bundle.min.js', 'vendor/framework7-bundle.min.css', 'vendor/jsQR.js',
];

self.addEventListener('install', e => e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('spmo-shell') && k !== SHELL).map(k => caches.delete(k))))
    .then(() => self.clients.claim()),
));

// Answer from the cache, refresh it in the background: opens offline, new versions show on the next open.
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  const key = req.mode === 'navigate' ? './' : req;
  e.respondWith(caches.open(SHELL).then(async c => {
    const hit = await c.match(key, { ignoreSearch: true });
    const net = fetch(req).then(r => { if (r.ok) c.put(key, r.clone()); return r; });
    if (!hit) return net;
    e.waitUntil(net.catch(() => {}));
    return hit;
  }));
});
