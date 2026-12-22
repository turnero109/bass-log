// Keeps the app itself on the phone so it opens with no signal.
// Data and photos are handled by the app (they are not cached here, except photos already viewed).
const VERSION = 'basslog-v6';
const SHELL = [
  './', 'index.html', 'styles.css', 'config.js', 'manifest.webmanifest',
  'js/main.js', 'js/store.js', 'js/conditions.js', 'js/lures.js', 'js/oldmap.js',
  'vendor/supabase.js', 'vendor/leaflet.js', 'vendor/leaflet.css',
  'vendor/images/marker-icon.png', 'vendor/images/marker-icon-2x.png', 'vendor/images/marker-shadow.png',
  'icons/icon-192.png', 'icons/apple-touch-icon.png', 'img/group.jpg'
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== VERSION && k !== 'photos').map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Photos from Supabase storage: keep a copy once seen (signed links stay the same for a week).
  if (url.pathname.includes('/storage/v1/object/sign/')) {
    e.respondWith(caches.open('photos').then(async (c) => {
      const hit = await c.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) {
        await c.put(req, res.clone());
        const keys = await c.keys();
        for (const k of keys.slice(0, Math.max(0, keys.length - 400))) await c.delete(k);
      }
      return res;
    }));
    return;
  }

  // The app's own files: use the network when possible so updates arrive, fall back to the copy.
  if (url.origin === self.location.origin) {
    e.respondWith(fetch(req).then((res) => {
      if (res.ok) caches.open(VERSION).then((c) => c.put(req, res.clone()));
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then((r) => r || caches.match('index.html'))));
  }
});
