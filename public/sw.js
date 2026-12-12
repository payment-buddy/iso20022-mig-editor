// Offline service worker. The app is a single self-contained HTML file plus a few
// small sidecars (manifest, icon), so caching is simple. Strategy: network-first
// — online users always get the freshest build — falling back to the cached app
// shell when the network is unavailable, so an offline reload still works.
// Relative URLs (resolved against the SW's scope) keep it deploy-location-agnostic.

// The build this worker belongs to. The build rewrites this line (see
// `stampServiceWorker` in vite.config.ts), which is also what makes the file
// differ from one build to the next — the only thing a browser looks at to
// decide a new worker should be installed. Unstamped, it serves `npm run dev`.
const BUILD = "dev"

const CACHE = `iso20022-mig-editor-${BUILD}`
const SHELL = ["./", "./index.html", "./manifest.json", "./icon.svg"]

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)))
  self.skipWaiting()
})

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))
        )
      )
  )
  self.clients.claim()
  // A tab left open on an older build keeps running it: tell every tab which
  // build is current now, so a stale one can offer to reload.
  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((clients) => clients.forEach(announceBuild))
  )
})

function announceBuild(client) {
  client.postMessage({ type: "build", build: BUILD })
}

// A page asks on start-up, in case it was loaded stale (from an HTTP cache)
// after this worker had already taken over and announced itself.
self.addEventListener("message", (event) => {
  if (event.data?.type === "build?" && event.source) announceBuild(event.source)
})

self.addEventListener("fetch", (event) => {
  const { request } = event
  if (request.method !== "GET") return
  event.respondWith(
    fetch(request)
      .then((response) => {
        // Keep same-origin responses fresh in the cache for offline use.
        if (
          response.ok &&
          new URL(request.url).origin === self.location.origin
        ) {
          const copy = response.clone()
          caches.open(CACHE).then((cache) => cache.put(request, copy))
        }
        return response
      })
      .catch(() =>
        caches
          .match(request)
          .then((cached) => cached || caches.match("./index.html"))
      )
  )
})
