const scope = new URL(self.registration.scope);
const cachePrefix = `fiados-${scope.pathname}-`;
const cacheName = `${cachePrefix}v11`;
const shell = [
  './', './index.html', './styles.css', './app.js', './records.js', './backups.js',
  './firebase-config.js', './firebase-sdk.js', './cloud.js', './accounts.js', './outbox.js',
  './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png',
  './icons/icon-maskable.png', './icons/apple-touch-icon.png'
].map((path) => new URL(path, scope).href);
const assets = new Set(shell);
const firebaseSdk = new Set(['app', 'auth', 'firestore'].map((part) =>
  `https://www.gstatic.com/firebasejs/12.19.0/firebase-${part}.js`));

self.addEventListener('install', (event) => {
  const requests = shell.map((url) => new Request(url, { cache: 'reload' }));
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    await cache.addAll(requests);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith(cachePrefix) && key !== cacheName)
      .map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data !== 'cache-firebase-sdk') return;
  event.waitUntil(caches.open(cacheName).then((cache) =>
    cache.addAll([...firebaseSdk].map((url) => new Request(url, { mode: 'cors' })))
  ).catch(() => {}));
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.mode === 'navigate') url.search = '';
  if (request.method !== 'GET' || (!assets.has(url.href) && !firebaseSdk.has(url.href))) return;

  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    const cached = await cache.match(url.href);
    if (cached) return cached;
    const response = await fetch(request);
    if (firebaseSdk.has(url.href) && response.ok) await cache.put(request, response.clone());
    return response;
  })());
});

