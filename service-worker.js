// ================================================
// SALDO FÁCIL — Service Worker
// Offline-first PWA caching strategy
// ================================================

const CACHE_VERSION = 'sf-v9';
const STATIC_CACHE  = `${CACHE_VERSION}-static`;
const DYNAMIC_CACHE = `${CACHE_VERSION}-dynamic`;

// Assets to pre-cache on install
const PRECACHE_ASSETS = [
  '/',
  '/index.html',
  '/app.html',
  '/pagamento.html',
  '/manifest.json',
  '/assets/css/splash.css',
  '/assets/js/splash.js',
  '/assets/img/logo.svg',
  '/src/styles/main.css',
  '/src/firebase/config.js',
  '/src/services/auth.service.js',
  '/src/services/firestore.service.js',
  '/src/services/notification.service.js',
  '/src/components/ui.js',
  '/src/pages/auth.js',
  '/src/pages/app.js',
  '/src/pages/billing.js',
  '/public/icons/icon-192.png',
  '/public/icons/icon-512.png'
];

// ─── Install ─────────────────────────────────────────
self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(STATIC_CACHE).then(cache => cache.addAll(PRECACHE_ASSETS))
  );
});

// ─── Activate ────────────────────────────────────────
self.addEventListener('activate', (event) => {
  event.waitUntil(
    Promise.all([
      // Remove old caches
      caches.keys().then(keys =>
        Promise.all(
          keys.filter(k => k !== STATIC_CACHE && k !== DYNAMIC_CACHE)
              .map(k => caches.delete(k))
        )
      ),
      self.clients.claim()
    ])
  );
});

// ─── Fetch ───────────────────────────────────────────
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Skip non-GET and cross-origin (Firebase API calls)
  if (request.method !== 'GET') return;
  if (!/^https?:\/\/(localhost(:\d+)?|.*\.saldofacil\.com)$/.test(url.origin)) return;

  // Network-first for HTML pages (always fresh)
  if (request.destination === 'document') {
    event.respondWith(networkFirst(request));
    return;
  }

  // Cache-first for static assets
  if (
    request.destination === 'style' ||
    request.destination === 'script' ||
    request.destination === 'image'
  ) {
    event.respondWith(cacheFirst(request));
    return;
  }

  // Default: network-first with dynamic cache fallback
  event.respondWith(networkFirst(request));
});

// ─── Strategies ──────────────────────────────────────

async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;

  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(STATIC_CACHE);
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    return new Response('Recurso indisponível offline.', { status: 503 });
  }
}

async function networkFirst(request) {
  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(DYNAMIC_CACHE);
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    const cached = await caches.match(request);
    if (cached) return cached;

    // Offline fallback for document requests
    if (request.destination === 'document') {
      const fallback = await caches.match('/index.html');
      if (fallback) return fallback;
    }
    return new Response('Sem conexão com a internet.', { status: 503 });
  }
}

// ─── Notification Click Handler ───────────────────
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = event.notification?.data?.url || '/app.html';

  if (event.action === 'open' || !event.action) {
    // Open app and focus
    event.waitUntil(
      clients.matchAll({ type: 'window', includeUncontrolled: true }).then(windowClients => {
        // Check if app is already open
        for (const client of windowClients) {
          if (client.url === new URL(targetUrl, self.location).href && 'focus' in client) {
            return client.focus();
          }
        }
        // If not open, open it
        if (clients.openWindow) {
          return clients.openWindow(targetUrl);
        }
      })
    );
  }
});

// ─── Push Handler (FCM/Web Push) ─────────────────
self.addEventListener('push', (event) => {
  if (!event.data) return;

  let payload = {};
  try {
    payload = event.data.json();
  } catch {
    payload = { notification: { body: event.data.text() } };
  }

  const notification = payload.notification || {};
  const title = notification.title || 'Saldo Facil';
  const options = {
    body: notification.body || 'Lembrete para registrar seus gastos de hoje.',
    icon: notification.icon || '/public/icons/icon-192.png',
    badge: notification.badge || '/public/icons/icon-192.png',
    tag: notification.tag || payload.data?.tag || 'saldo-facil-reminder',
    data: {
      url: payload?.fcmOptions?.link || payload?.data?.url || '/app.html'
    },
    actions: [
      { action: 'open', title: 'Abrir app' },
      { action: 'close', title: 'Fechar' }
    ]
  };

  event.waitUntil(self.registration.showNotification(title, options));
});
