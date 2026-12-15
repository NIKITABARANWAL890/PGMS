/*
 * Minimal service worker. Its only job is to make the app installable and to
 * show a friendly page when there is no connection.
 *
 * It deliberately caches nothing else: the app's data comes from the API and
 * must always be live, and a cached page or response could show someone else's
 * (or yesterday's) numbers after a sign-out. Only page navigations are
 * touched, and only when the network fails.
 */
const CACHE = 'pgms-offline-v1'
const OFFLINE_URL = '/offline.html'

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll([OFFLINE_URL, '/icon-192.png']))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  if (event.request.mode !== 'navigate') return
  event.respondWith(fetch(event.request).catch(() => caches.match(OFFLINE_URL)))
})
