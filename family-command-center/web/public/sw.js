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

self.addEventListener('push', (event) => {
  let message = {};
  try {
    message = event.data ? event.data.json() : {};
  } catch {
    message = { title: 'Family Command Center', body: event.data ? event.data.text() : '' };
  }
  const title = typeof message.title === 'string' && message.title ? message.title : 'Family Command Center';
  const body = typeof message.body === 'string' ? message.body : '';
  const rawUrl = typeof message.url === 'string' ? message.url : '/';
  const url = rawUrl.startsWith('/') && !rawUrl.startsWith('//') ? rawUrl : '/';
  const options = {
    body,
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag: typeof message.tag === 'string' && message.tag ? message.tag : 'fcc-push',
    data: { url, kind: typeof message.kind === 'string' ? message.kind : '' },
  };
  event.waitUntil((async () => {
    // Show the system notification even when a page is visible so the alert
    // reaches the phone while the screen is locked.
    await self.registration.showNotification(title, options);
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const rawUrl = event.notification.data && typeof event.notification.data.url === 'string' ? event.notification.data.url : '/';
  const target = new URL(rawUrl.startsWith('/') && !rawUrl.startsWith('//') ? rawUrl : '/', self.location.origin).href;
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of clients) {
      if (new URL(client.url).origin !== self.location.origin) continue;
      await client.focus();
      if ('navigate' in client) {
        try {
          await client.navigate(target);
        } catch {
          /* the focused tab keeps its current page if navigation is refused */
        }
      }
      return;
    }
    await self.clients.openWindow(target);
  })());
});

self.addEventListener('message', (event) => {
  if (event.data === 'skip-waiting') self.skipWaiting();
});
