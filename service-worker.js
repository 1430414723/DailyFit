(() => {
const CACHE_PREFIX = 'dailyfit-static-';
const CACHE_VERSION = 'v4';
const CACHE_NAME = `${CACHE_PREFIX}${CACHE_VERSION}`;
const PRECACHE_PATHS = Object.freeze([
  './',
  './index.html',
  './training.html',
  './manifest.webmanifest',
  './style.css',
  './training.css',
  './training-records.js',
  './training-store.js',
  './training-calendar.js',
  './training-analytics.js',
  './daily-notes-store.js',
  './daily-note-panel.js',
  './daily-rest-days-store.js',
  './user-context.js',
  './user-data-migration.js',
  './app.js',
  './visual.js',
  './exercise-catalog.js',
  './exercise-library-store.js',
  './exercise-directory.js',
  './training-page.js',
  './data-manager.js',
  './home-date-time.js',
  './pwa.js',
  './local-data-adapter.js',
  './data-client.js',
  './backup-reminder.js',
  './assets/dailyfit-background.png',
  './assets/dailyfit-icon-192.png',
  './assets/dailyfit-icon-512.png',
  './assets/dailyfit-icon-512-maskable.png',
  './assets/dailyfit-icon-180.png'
]);
if (typeof self === 'undefined') {
  if (typeof module !== 'undefined' && module.exports) module.exports = { CACHE_PREFIX, CACHE_VERSION, CACHE_NAME, PRECACHE_PATHS };
  return;
}

const PRECACHE_URLS = new Set(PRECACHE_PATHS.map((path) => new URL(path, self.registration.scope).href));
const INDEX_URL = new URL('./index.html', self.registration.scope).href;
const TRAINING_URL = new URL('./training.html', self.registration.scope).href;

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    try {
      const cache = await caches.open(CACHE_NAME);
      await cache.addAll([...PRECACHE_URLS].map((url) => new Request(url, { cache: 'reload' })));
    } catch (error) {
      await caches.delete(CACHE_NAME);
      throw error;
    }
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const cacheNames = await caches.keys();
    await Promise.all(cacheNames
      .filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)
      .map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (!request || request.method !== 'GET') return;

  const requestUrl = new URL(request.url);
  if (requestUrl.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    const navigationUrl = requestUrl.pathname.replace(/\/$/, '');
    const scopePath = new URL(self.registration.scope).pathname.replace(/\/$/, '');
    const isHome = navigationUrl === scopePath || navigationUrl === new URL(INDEX_URL).pathname;
    const isTraining = navigationUrl === new URL(TRAINING_URL).pathname;
    if (!isHome && !isTraining) return;
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response.ok) {
          const cache = await caches.open(CACHE_NAME);
          await cache.put(isHome ? INDEX_URL : TRAINING_URL, response.clone());
        }
        return response;
      } catch (_) {
        const cache = await caches.open(CACHE_NAME);
        return (await cache.match(isHome ? INDEX_URL : TRAINING_URL))
          || (await cache.match(isHome ? TRAINING_URL : INDEX_URL))
          || Response.error();
      }
    })());
    return;
  }

  const canonicalUrl = new URL(requestUrl.href);
  canonicalUrl.search = '';
  canonicalUrl.hash = '';
  if (!PRECACHE_URLS.has(canonicalUrl.href)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    return (await cache.match(canonicalUrl.href)) || fetch(request);
  })());
});

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { CACHE_PREFIX, CACHE_VERSION, CACHE_NAME, PRECACHE_PATHS };
}
})();
