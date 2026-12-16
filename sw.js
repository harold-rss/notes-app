// Service worker: keeps a copy of the app's own files so it opens offline.
// Bump VERSION whenever app files change so phones pick up the update.
const VERSION = 'notes-v23';
const FILES = [
  './', 'index.html', 'css/app.css', 'manifest.webmanifest',
  'js/app.js', 'js/db.js', 'js/note.js', 'js/github.js', 'js/sync.js', 'js/md.js', 'js/doodle.js', 'js/lock.js', 'js/media.js', 'js/version.js', 'js/swipe.js',
  'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// App files: network first (so updates arrive), fall back to the cache offline.
// 'no-cache' asks GitHub Pages every time, so a phone never mixes a new page with old scripts
// from the browser's own cache (that broke the list on 2026-12-16, as it once broke Lightfoot's menu).
// GitHub API calls are never cached.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' })
      .then((res) => {
        const copy = res.clone();
        caches.open(VERSION).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('index.html'))),
  );
});
