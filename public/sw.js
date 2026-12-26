// Backline service worker: opens instantly from what it saved, and starts offline. Never touches Supabase
// (other origin), so messages and keys are never cached here.
const CACHE = 'backline-v4'
// Safari, and every browser on iPhone and iPad (they all run on Safari's engine).
const SAFARI = /AppleWebKit/.test(navigator.userAgent) && !/Chrome|Chromium|Android/.test(navigator.userAgent)

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/', '/manifest.webmanifest', '/icon-192.png'])))
  self.skipWaiting()
})

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (e) => {
  const req = e.request
  const url = new URL(req.url)
  if (req.method !== 'GET' || url.origin !== self.location.origin) return

  if (req.mode === 'navigate') {
    // Open instantly: show the saved page and fetch the newest one in the background, ready for next time.
    // A new version therefore shows on the open after the deploy. With nothing saved yet, wait for the network.
    const fresh = fetch(req).then(async (res) => {
      if (res.ok) await (await caches.open(CACHE)).put('/', res.clone())
      return res
    })
    e.waitUntil(fresh.catch(() => {}))
    e.respondWith(caches.match('/').then((hit) => hit || fresh))
    return
  }

  // Assets: show cached, refresh in the background.
  e.respondWith(
    caches.open(CACHE).then(async (c) => {
      const hit = await c.match(req)
      const fresh = fetch(req).then((res) => { if (res.ok) c.put(req, res.clone()); return res }).catch(() => hit)
      return hit || fresh
    }),
  )
})

// Push: the payload is fixed text ("new message"). Nothing private ever travels here.
self.addEventListener('push', (e) => {
  let d = { title: 'Backline', body: 'New message' }
  try { d = { ...d, ...e.data.json() } } catch { /* keep default */ }
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => {
      // If the app is open and visible, the in-app unread count already tells them. Safari still has
      // to show something: after three pushes without an alert it cancels the subscription.
      const open = cs.some((c) => c.visibilityState === 'visible')
      if (open && !SAFARI) return
      return self.registration.showNotification(d.title, {
        body: d.body, icon: '/icon-192.png', badge: '/icon-192.png', tag: 'backline-msg', renotify: !open, silent: open,
      })
    }),
  )
})

self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) =>
      cs.length ? cs[0].focus() : self.clients.openWindow('/')),
  )
})
