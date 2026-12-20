// Lets the app install, and open from this device while the server is asleep.
// Trade data under /api is never cached.
const CACHE = 'trade-journal-shell-v2';
const SHELL = [
  '/', '/styles.css', '/app.js', '/calc.js', '/manifest.webmanifest', '/icon-192.png',
  '/fonts/manrope-latin-wght-normal.woff2', '/fonts/manrope-latin-ext-wght-normal.woff2',
];
const WAIT_MS = 2000;
// Once one file had to come from the saved copy, the rest do too, without each waiting in turn.
const STAY_SAVED_MS = 20000;
let savedUntil = 0;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name !== CACHE) await caches.delete(name);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;

  // The host shows its own "loading" page while the server sleeps. Only our files carry X-App.
  const fresh = fetch(event.request).then(async (res) => {
    if (!res.headers.has('X-App')) throw new Error('not from the app');
    if (res.ok) await (await caches.open(CACHE)).put(event.request, res.clone());
    return res;
  });
  event.waitUntil(fresh.catch(() => {}));

  // Network first, so updates show up straight away, but never wait long when there is a saved copy.
  event.respondWith((async () => {
    const saved = await caches.match(event.request);
    if (!saved) return fresh.catch(() => fetch(event.request));
    if (Date.now() < savedUntil) return saved;
    const slow = new Promise((resolve) => { setTimeout(resolve, WAIT_MS); });
    const answer = await Promise.race([fresh.catch(() => null), slow]);
    if (answer) return answer;
    savedUntil = Date.now() + STAY_SAVED_MS;
    return saved;
  })());
});
