/* KakiFlow SG service worker.
 *
 * Deliberately conservative: a stale-while-revalidate cache for the app shell
 * and static assets, and NETWORK-ONLY for anything that touches data. Caching
 * Supabase responses in a CRM would mean an agent acting on a stale MOP date
 * or a slot that has since been booked, so those requests are never cached.
 */

const VERSION = 'kakiflow-v1';
const SHELL_CACHE = `${VERSION}-shell`;

// Only the offline fallback is precached. Precaching real route HTML would
// reintroduce the staleness problem described above.
const SHELL_ASSETS = ['/offline'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      // addAll rejects if ANY request fails, so add individually and tolerate misses.
      .then((cache) => Promise.allSettled(SHELL_ASSETS.map((url) => cache.add(url))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k)),
      ))
      .then(() => self.clients.claim()),
  );
});

function isDataRequest(url) {
  return (
    url.pathname.startsWith('/api/') ||
    url.hostname.endsWith('.supabase.co') ||
    url.hostname.endsWith('.supabase.in')
  );
}

/**
 * Only immutable, content-hashed assets are ever cached.
 *
 * This is narrower than it looks on purpose. An earlier version cached any
 * same-origin GET with stale-while-revalidate, which also caught Next's RSC
 * prefetches (`/dashboard?_rsc=...`). After a redeploy those stale payloads
 * referenced chunk filenames that no longer existed, and every prefetch
 * returned 400 until the user cleared site data. Hashed assets under
 * /_next/static are safe to cache forever precisely because their name
 * changes when their content does.
 */
function isCacheableAsset(url, request) {
  if (url.origin !== self.location.origin) return false;
  if (url.searchParams.has('_rsc')) return false;
  if (url.pathname.startsWith('/_next/static/')) return true;
  if (url.pathname.startsWith('/icons/')) return true;
  return ['style', 'font', 'image'].includes(request.destination);
}

function isRscRequest(request, url) {
  return (
    url.searchParams.has('_rsc') ||
    request.headers.get('RSC') === '1' ||
    (request.headers.get('accept') || '').includes('text/x-component')
  );
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Data and RSC payloads: always straight to the network. A stale CRM record
  // is worse than no record, and a stale RSC payload breaks the whole route.
  if (isDataRequest(url) || isRscRequest(request, url)) return;

  // Navigations: network first, cached shell as the offline fallback.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            void caches.open(SHELL_CACHE).then((c) => c.put(request, copy));
          }
          return response;
        })
        .catch(async () => (await caches.match(request)) ?? (await caches.match('/offline')) ??
          new Response(
            '<!doctype html><meta charset="utf-8"><title>Offline</title>' +
            '<body style="font-family:system-ui;padding:2rem;color:#334155">' +
            '<h1 style="font-size:1rem">You are offline</h1>' +
            '<p style="font-size:.85rem">KakiFlow needs a connection to load your leads. ' +
            'Reconnect and reload.</p></body>',
            { headers: { 'Content-Type': 'text/html; charset=utf-8' } },
          )),
    );
    return;
  }

  if (!isCacheableAsset(url, request)) return;

  // Hashed assets: cache first, since the filename changes when content does.
  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        if (response.ok) {
          const copy = response.clone();
          void caches.open(SHELL_CACHE).then((c) => c.put(request, copy));
        }
        return response;
      });
    }),
  );
});

/* ------------------------------------------------------------- web push --- */
self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { title: 'KakiFlow SG', body: event.data ? event.data.text() : '' };
  }

  const title = payload.title || 'KakiFlow SG';
  event.waitUntil(
    self.registration.showNotification(title, {
      body: payload.body || '',
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      tag: payload.tag || 'kakiflow',
      renotify: true,
      data: { url: payload.url || '/dashboard' },
      actions: [{ action: 'open', title: 'Open radar' }],
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || '/dashboard';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      for (const win of windows) {
        if (win.url.includes(target) && 'focus' in win) return win.focus();
      }
      return self.clients.openWindow(target);
    }),
  );
});
