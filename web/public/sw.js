// Lets the app open without a network. Scores themselves are kept by the page
// (see saved.ts), so this file only has to store the app's own files.
const CACHE = 'krikbuzz-shell-v2';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/', '/icon.svg', '/manifest.webmanifest'])).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  // Live data must never come from a cache.
  if (request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api')) return;

  if (url.pathname.startsWith('/assets/')) {
    // These names change whenever their content does, so a stored copy is always right.
    event.respondWith(caches.match(request).then((hit) => hit ?? fetch(request).then((response) => {
      if (response.ok) { const copy = response.clone(); event.waitUntil(caches.open(CACHE).then((c) => c.put(request, copy))); }
      return response;
    })));
  } else if (request.mode === 'navigate') {
    event.respondWith(fetch(request).then((response) => {
      if (response.ok) { const copy = response.clone(); event.waitUntil(caches.open(CACHE).then((c) => c.put('/', copy))); }
      return response;
    }).catch(() => caches.match('/')));
  }
});

/** Safari cancels alerts for good after a few pushes that show nothing, even if the fan is looking at the site. */
const MUST_ALWAYS_SHOW = /AppleWebKit/.test(navigator.userAgent) && !/Chrom(e|ium)\//.test(navigator.userAgent);

/** A wicket fell. This runs even when the site is closed. */
self.addEventListener('push', (event) => {
  let news;
  try { news = event.data.json(); } catch { return; }
  event.waitUntil((async () => {
    const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    // The scoreboard on screen already shows the wicket, so an alert would only be in the way.
    if (!MUST_ALWAYS_SHOW && pages.some((page) => page.visibilityState === 'visible')) return;
    await self.registration.showNotification(news.title, {
      body: news.body, icon: '/icon-192.png', badge: '/badge.png',
      // Each wicket replaces the one before, so a phone never fills up with old alerts.
      tag: 'wicket', renotify: true,
    });
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: 'window' }).then((open) =>
    (open[0] ? open[0].focus() : self.clients.openWindow('/'))));
});
