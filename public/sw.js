// Offline service worker. The app is a single self-contained HTML file plus a few
// small sidecars (manifest, icon), so caching is simple. Strategy: network-first
// — online users always get the freshest build — falling back to the cached app
// shell when the network is unavailable or stalled, so an offline reload still
// works.
// Relative URLs (resolved against the SW's scope) keep it deploy-location-agnostic.

// The build this worker belongs to. The build rewrites this line (see
// `buildStamp` in vite.config.ts), which is also what makes the file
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

// How long a request may wait on the network before a cached copy is served
// instead. A connection that is up but going nowhere (a captive portal, one
// bar of signal) never fails — without this, neither does it ever fall back.
const NETWORK_TIMEOUT_MS = 4000

self.addEventListener("fetch", (event) => {
  const { request } = event
  if (request.method !== "GET") return
  // Nothing of another origin's is cached here, so there is nothing to add.
  if (new URL(request.url).origin !== self.location.origin) return

  const network = fetch(request)
  // Keep the answer for offline use. Under `waitUntil`: the browser may stop
  // an idle worker as soon as the response is delivered, write or no write —
  // and the write outlives the response whenever the cache answered first.
  event.waitUntil(
    network.then(
      (response) => {
        if (!response.ok) return
        const copy = response.clone()
        return caches.open(CACHE).then((cache) => cache.put(request, copy))
      },
      () => {} // offline: nothing to keep
    )
  )
  event.respondWith(respond(request, network))
})

const TIMED_OUT = Symbol("timed out")

async function respond(request, network) {
  const timeout = new Promise((resolve) =>
    setTimeout(resolve, NETWORK_TIMEOUT_MS, TIMED_OUT)
  )
  try {
    const first = await Promise.race([network, timeout])
    if (first !== TIMED_OUT) return first
  } catch {
    // Offline — the cache is all there is.
  }
  // Without a copy only the network can answer: wait it out, or — if it has
  // already failed — fail the request the way the network did.
  return (await cached(request)) ?? network
}

async function cached(request) {
  const copy = await caches.match(request)
  if (copy) return copy
  // The app is one page, so any page load can be answered with it. Only a
  // page load, though: to a `fetch()` or an `<img>` the shell would be a 200
  // carrying the wrong content, where a failure is the truth.
  if (request.mode === "navigate") return caches.match("./index.html")
  return undefined
}
