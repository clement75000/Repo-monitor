// Offline shell (bump CACHE and V, and the ?v= in index.html, on each release): the app's own files are served network-first and cached, so a
// new version shows on the next launch and the app still opens without network.
// GitHub API calls are not touched (the page keeps its own cache).
const CACHE = 'repos-v24';
const V = '?v=24'; // keep in step with the ?v= in index.html
const SHELL = ['./', 'index.html', 'app.css' + V, 'app.js' + V, 'core.js' + V, 'monitor.js' + V, 'snapshot.js' + V, 'stats.js' + V, 'manifest.webmanifest', 'favicon.ico', 'icons/favicon.svg', 'icons/favicon-32.png', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  e.respondWith(
    // no-cache: always ask GitHub Pages whether the file changed, so a new
    // index.html never runs with an old script still in the browser cache.
    fetch(new Request(e.request.url, { cache: 'no-cache', credentials: 'same-origin' }))
      .then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('index.html')))
  );
});
