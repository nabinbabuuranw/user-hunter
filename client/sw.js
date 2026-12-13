// USER HUNTER — EXTREME · PWA shell cache
// App shell is cache-first; Three.js CDN + fonts are cached opportunistically
// (stale-while-revalidate) so offline play works after the first load.
// Socket.IO traffic is never cached.
const SHELL_CACHE = 'uh-shell-v1';
const RUNTIME_CACHE = 'uh-runtime-v1';
const SHELL = [
  '/', '/index.html', '/manifest.json', '/css/style.css',
  '/js/main.js', '/js/city3d.js', '/js/player.js', '/js/ai.js', '/js/hud.js',
  '/js/weather.js', '/js/audio.js', '/js/network.js', '/js/offline.js',
  '/shared/constants.js', '/shared/city.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then(cache => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting()) // never block install on one missing file
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => ![SHELL_CACHE, RUNTIME_CACHE].includes(k)).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET') return;
  if (url.pathname.startsWith('/socket.io/')) return; // live traffic only

  const isCDN = url.hostname === 'unpkg.com' || url.hostname.endsWith('googleapis.com') || url.hostname.endsWith('gstatic.com');
  if (isCDN) {
    // stale-while-revalidate: instant (offline-capable) + fresh in background
    event.respondWith(
      caches.open(RUNTIME_CACHE).then(async (cache) => {
        const cached = await cache.match(event.request);
        const network = fetch(event.request)
          .then(res => { if (res.ok || res.type === 'opaque') cache.put(event.request, res.clone()); return res; })
          .catch(() => cached);
        return cached || network;
      })
    );
    return;
  }
  if (url.origin === self.location.origin) {
    // shell: cache-first, fall back to network, then to index for navigations
    event.respondWith(
      caches.match(event.request).then(cached => cached || fetch(event.request)
        .then(res => {
          const copy = res.clone();
          caches.open(SHELL_CACHE).then(cache => cache.put(event.request, copy));
          return res;
        })
        .catch(() => event.request.mode === 'navigate'
          ? caches.match('/index.html')
          : new Response('', { status: 504 })))
    );
  }
});
