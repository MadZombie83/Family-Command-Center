/* The service worker caches static assets and the local app shell.
 * Invitation, guest and public sign-in pages stay network-only.
 */
const VERSION = 'fcc-v5';
const WEATHER = ['clear','cloudy'].flatMap(condition => ['dawn','day','dusk','night'].map(phase => `/weather/countryside-v1/images/${condition}/${phase}.webp`));

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then(cache => cache.addAll(WEATHER)).catch(() => undefined).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return; // never cache household data in the SW
  if (url.pathname === '/manifest.webmanifest') return; // generated from the household's branding

  if (request.mode === 'navigate') {
    if (url.pathname.startsWith('/invite/') || url.pathname === '/household-invite') return;

    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok && response.headers.get('X-FCC-App-Shell') === 'local') {
            const copy = response.clone();
            caches.open(VERSION).then((cache) => cache.put('/index.html', copy));
          }
          return response;
        })
        .catch(async () => (await caches.match('/index.html')) ?? Response.error()),
    );
    return;
  }

  event.respondWith(
    caches.match(request).then(
      (cached) =>
        cached ??
        fetch(request)
          .then((response) => {
            if (response.ok && (url.pathname.match(/\.(js|css|png|svg|woff2?)$/))) {
              const copy = response.clone();
              caches.open(VERSION).then((cache) => cache.put(request, copy));
            }
            return response;
          })
          .catch(() => cached ?? Response.error()),
    ),
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'skip-waiting') self.skipWaiting();
});
