const scope = new URL(self.registration.scope);
const cachePrefix = `fiados-${scope.pathname}-`;
const cacheName = `${cachePrefix}v8`;
const shell = [
  './', './index.html', './styles.css', './app.js', './records.js', './backups.js',
  './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png',
  './icons/icon-maskable.png', './icons/apple-touch-icon.png'
].map((path) => new URL(path, scope).href);
const assets = new Set(shell);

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

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.mode === 'navigate') url.search = '';
  if (request.method !== 'GET' || !assets.has(url.href)) return;

  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    return await cache.match(url.href) ?? fetch(request);
  })());
});

