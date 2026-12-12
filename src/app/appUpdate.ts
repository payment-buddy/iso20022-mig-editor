// Noticing that a newer build of the app has been deployed.
//
// The app is one HTML file that a tab loads once and then runs for as long as
// it stays open, offline or not — so without this a tab can sit on a stale
// build for weeks. The service worker is what finds out: each build stamps its
// id into `sw.js`, the browser installs the changed worker, and the worker
// tells every tab which build it serves (`public/sw.js`). A tab whose own
// `__BUILD_ID__` differs is stale, and a reload is all it takes — the worker
// fetches network-first.

/** How long a tab goes without asking the browser to look for a new worker. */
const CHECK_INTERVAL_MS = 60 * 60 * 1000

type BuildMessage = { type: "build"; build: string }

function isBuildMessage(data: unknown): data is BuildMessage {
  return (
    typeof data === "object" &&
    data !== null &&
    (data as BuildMessage).type === "build" &&
    typeof (data as BuildMessage).build === "string"
  )
}

/**
 * Call `onUpdate` once a build other than this one is being served. Returns a
 * function that stops watching. Does nothing where there is no service worker
 * (an insecure origin, a browser without one): such a tab has no offline copy
 * either, so every load is already the current build.
 */
export function watchForUpdate(onUpdate: () => void): () => void {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    return () => {}
  }
  const sw = navigator.serviceWorker

  const onMessage = (event: MessageEvent<unknown>) => {
    if (isBuildMessage(event.data) && event.data.build !== __BUILD_ID__) {
      onUpdate()
    }
  }
  sw.addEventListener("message", onMessage)
  // The worker announces itself when it takes over; ask too, in case it did
  // that before this page was listening.
  sw.controller?.postMessage({ type: "build?" })

  // A browser looks for a changed worker when a page loads, which a
  // long-lived tab never does again. Coming back to the tab is the moment a
  // prompt is useful, so look then — at most once an hour.
  let lastCheck = Date.now()
  const onVisible = () => {
    if (document.visibilityState !== "visible") return
    if (Date.now() - lastCheck < CHECK_INTERVAL_MS) return
    lastCheck = Date.now()
    void sw
      .getRegistration()
      .then((registration) => registration?.update())
      // Offline, or the server is away: there is nothing newer to be had.
      .catch(() => {})
  }
  document.addEventListener("visibilitychange", onVisible)

  return () => {
    sw.removeEventListener("message", onMessage)
    document.removeEventListener("visibilitychange", onVisible)
  }
}
