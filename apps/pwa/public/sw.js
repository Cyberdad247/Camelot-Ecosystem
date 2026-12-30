// SPDX-License-Identifier: MIT
// Browsers run this file as it is, so it must stay plain JavaScript.

const CACHE_NAME = 'sovereign-pwa-v3';
const PRECACHE_ASSETS = [
  '/',
  '/?tab=voice',
  '/?tab=citadel',
  '/manifest.webmanifest',
  '/icon.svg',
  '/offline',
];

// Saves a page together with the scripts, styles and fonts it names. A saved
// page without its scripts crashes when it opens offline.
async function precache(cache, url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  await cache.put(url, response.clone());
  if (!(response.headers.get('content-type') || '').includes('text/html')) return;
  const html = await response.text();
  const assets = new Set(html.match(/\/_next\/static\/[^"'\\\s)]+/g) || []);
  await Promise.allSettled([...assets].map((asset) => cache.add(asset)));
}

// 1. Installation: Precache Core App Shell and Critical Offline Assets
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      // Use cache.addAll with individual catch to tolerate optional paths during dev
      return Promise.allSettled(
        PRECACHE_ASSETS.map((url) =>
          precache(cache, url).catch((err) => {
            console.warn(`[SW] Precache failed for ${url}:`, err);
          })
        )
      );
    }).then(() => self.skipWaiting())
  );
});

// 2. Activation: Clean Up Obsolete Caches and Claim Clients
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME) {
            return caches.delete(key);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

// 3. Fetch Strategy: APIs go straight to the network, Stale-While-Revalidate for Static Assets
self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);

  // Bypass non-GET requests
  if (request.method !== 'GET') {
    return;
  }

  // Never cache API answers, WebSocket upgrades or other sites. They can hold
  // private or live data, and the last rule below would serve them forever.
  if (
    url.origin !== self.location.origin ||
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/bifrost-ws') ||
    url.pathname.includes('/ws')
  ) {
    return;
  }

  // Next.js static assets (_next/static/...) -> Stale-While-Revalidate
  if (url.pathname.startsWith('/_next/static/') || url.pathname.endsWith('.svg') || url.pathname.endsWith('.png')) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cachedResponse = await cache.match(request);
        const fetchPromise = fetch(request)
          .then((networkResponse) => {
            if (networkResponse && networkResponse.status === 200) {
              cache.put(request, networkResponse.clone());
            }
            return networkResponse;
          })
          .catch(() => cachedResponse);

        return cachedResponse || fetchPromise;
      })
    );
    return;
  }

  // Navigation requests (HTML pages) -> Network-First with Offline Fallback
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const responseToCache = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(request, responseToCache);
            });
          }
          return networkResponse;
        })
        .catch(async () => {
          const cache = await caches.open(CACHE_NAME);
          const cachedResponse = await cache.match(request);
          if (cachedResponse) {
            return cachedResponse;
          }
          // Redirect instead of answering with the offline page's HTML: Next.js
          // crashes when a page is served under another address.
          if (url.pathname !== '/offline' && (await cache.match('/offline'))) {
            return Response.redirect('/offline', 302);
          }
          return new Response(
            '<html><body style="background:#050507;color:#D4AF37;font-family:monospace;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;"><div style="text-align:center;"><h2>SOVEREIGN DISCONNECTED</h2><p style="color:#aaa;">Dark Mesh offline. Stored living tissue cached locally.</p></div></body></html>',
            { headers: { 'Content-Type': 'text/html' } }
          );
        })
    );
    return;
  }

  // Standard runtime fetch: Cache with Network Fallback
  event.respondWith(
    caches.match(request).then((cachedResponse) => {
      if (cachedResponse) {
        return cachedResponse;
      }
      return fetch(request).then((networkResponse) => {
        if (!networkResponse || networkResponse.status !== 200 || networkResponse.type !== 'basic') {
          return networkResponse;
        }
        const responseToCache = networkResponse.clone();
        caches.open(CACHE_NAME).then((cache) => {
          cache.put(request, responseToCache);
        });
        return networkResponse;
      }).catch(() => {
        return new Response('', { status: 504, statusText: 'Gateway Timeout / Offline' });
      });
    })
  );
});
