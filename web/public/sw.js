/* Taskify Offline-First PWA Service Worker */
const CACHE_NAME = 'taskify-pwa-v2';
const APP_SHELL_URLS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/icon.svg',
  '/icon-192.png',
];

function isSupabaseOrApiRequest(url) {
  const path = url.pathname;
  return (
    path.includes('/rest/v1/') ||
    path.includes('/auth/v1/') ||
    path.includes('/realtime/v1/') ||
    path.includes('/storage/v1/') ||
    url.hostname.endsWith('.supabase.co') ||
    url.hostname.endsWith('.supabase.in')
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL_URLS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((staleKey) => caches.delete(staleKey))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Only handle GET requests
  if (request.method !== 'GET') {
    return;
  }

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // Only handle http(s) requests
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return;
  }

  // Never cache Supabase REST/Auth/Realtime/Storage API traffic so cloud sync stays fresh
  if (isSupabaseOrApiRequest(url)) {
    return;
  }

  // Only cache same-origin application assets
  if (url.origin !== self.location.origin) {
    return;
  }

  // Navigation requests: network-first with offline fallback to cached /index.html
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.ok) {
            const responseClone = networkResponse.clone();
            event.waitUntil(
              caches.open(CACHE_NAME).then((cache) => cache.put('/index.html', responseClone))
            );
          }
          return networkResponse;
        })
        .catch(async () => {
          const cachedIndex = await caches.match('/index.html');
          if (cachedIndex) return cachedIndex;
          const cachedRoot = await caches.match('/');
          return cachedRoot || Response.error();
        })
    );
    return;
  }

  // Vite hashed static build assets (/assets/*): cache-first with dynamic caching
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(request).then((cachedResponse) => {
        if (cachedResponse) {
          return cachedResponse;
        }
        return fetch(request).then((networkResponse) => {
          if (networkResponse && networkResponse.ok && networkResponse.type === 'basic') {
            const responseClone = networkResponse.clone();
            event.waitUntil(
              caches.open(CACHE_NAME).then((cache) => cache.put(request, responseClone))
            );
          }
          return networkResponse;
        });
      })
    );
    return;
  }

  // Other same-origin static files (icon, manifest, etc.): network-first with cache fallback
  event.respondWith(
    fetch(request)
      .then((networkResponse) => {
        if (networkResponse && networkResponse.ok && networkResponse.type === 'basic') {
          const responseClone = networkResponse.clone();
          event.waitUntil(
            caches.open(CACHE_NAME).then((cache) => cache.put(request, responseClone))
          );
        }
        return networkResponse;
      })
      .catch(async () => {
        const cached = await caches.match(request);
        return cached || Response.error();
      })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const data = (event.notification && event.notification.data) || {};
  const taskId = typeof data.taskId === 'string' ? data.taskId : '';
  const action = event.action || 'open';
  const fallbackUrl = typeof data.url === 'string' && data.url ? data.url : '/';
  const targetUrl = taskId
    ? `/?alarmTaskId=${encodeURIComponent(taskId)}&alarmAction=${encodeURIComponent(action)}`
    : fallbackUrl;

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then(async (clientList) => {
        const sameOriginClients = clientList.filter((client) => {
          try {
            return new URL(client.url).origin === self.location.origin;
          } catch {
            return true;
          }
        });
        const existingClient =
          sameOriginClients.find((client) => client.visibilityState === 'visible') ||
          sameOriginClients[0] ||
          clientList[0];

        if (existingClient) {
          if ('focus' in existingClient) {
            try {
              await existingClient.focus();
            } catch {
              // Still forward alarm action even if focus is restricted
            }
          }
          if (taskId) {
            existingClient.postMessage({
              type: 'TASKIFY_ALARM_ACTION',
              taskId,
              action,
            });
          }
          return existingClient;
        }

        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
        return undefined;
      })
  );
});
