// Typed hash-router model. No dependency — the whole app has a handful of routes.
// The hash is the single source of truth.

/**
 * The e-Repository browser (`#browse`, `#browse/sets`). Its view state lives in
 * the URL so Back from a message lands where the user left: `tab` is absent on
 * the default Business Areas view, `open` names the group last expanded (an
 * area code, or a message-set name on the sets tab — spelled `?area=` /
 * `?set=`), and `q` is the filter text.
 */
export type BrowseRoute = {
  name: "browse"
  tab?: "sets"
  open?: string
  q?: string
}

export type Route =
  | { name: "home" } // MIG list
  | BrowseRoute
  // read-only explorer (#<shortCode|identifier>); `path` deep-links an element
  | { name: "message"; code: string; path?: string | undefined }
  // editor (#mig/<name:version>); `path` deep-links an element/constraint node
  | { name: "mig"; key: string; path?: string | undefined }
  | { name: "history"; key: string } // revision history (#history/<name:version>)
  | { name: "compare"; a: string; b: string } // compare two MIGs
  | { name: "merge"; key: string } // merge an uploaded MIG into this one (#merge/<name:version>)
  | { name: "trash" } // soft-deleted MIGs (#trash)
  // "Secret" maintenance page to wipe local storage (#reset). Intentionally not
  // linked anywhere in the UI — reachable only by typing the URL.
  | { name: "reset" }
  // A hash that is no route at all: a typo of a real one, or a percent-escape
  // that can't be decoded. `hash` is the raw text after `#`, kept for display.
  | { name: "notFound"; hash: string }

const BROWSE = "browse"
const BROWSE_SETS = "browse/sets"
const MIG_PREFIX = "mig/"
const HISTORY_PREFIX = "history/"
const COMPARE_PREFIX = "compare/"
const MERGE_PREFIX = "merge/"

// An optional `?path=<encoded xmlPath>` suffix on the message/mig routes that
// selects (and scrolls to) an element when the screen mounts — lets a search
// result, and a bookmark, deep-link a specific node. `?` can't appear in the
// (encodeURIComponent'd) code/key before it, so it's an unambiguous delimiter.
const SELECT_PATH_PARAM = "?path="

function splitSelectPath(s: string): {
  base: string
  path?: string | undefined
} {
  const i = s.indexOf(SELECT_PATH_PARAM)
  if (i === -1) return { base: s }
  const path = decodeURIComponent(s.slice(i + SELECT_PATH_PARAM.length))
  return { base: s.slice(0, i), path: path || undefined }
}

function selectSuffix(path: string | undefined): string {
  return path ? SELECT_PATH_PARAM + encodeURIComponent(path) : ""
}

/** `a=1&b=2` → its decoded pairs; a key without `=` reads as empty. */
function parseQuery(query: string): Map<string, string> {
  const params = new Map<string, string>()
  for (const pair of query.split("&")) {
    if (!pair) continue
    const eq = pair.indexOf("=")
    const key = eq === -1 ? pair : pair.slice(0, eq)
    const value = eq === -1 ? "" : pair.slice(eq + 1)
    params.set(decodeURIComponent(key), decodeURIComponent(value))
  }
  return params
}

/** Build a browse route, leaving out everything that is at its default. */
export function browseRoute(
  tab: "areas" | "sets",
  open?: string,
  q?: string
): BrowseRoute {
  const route: BrowseRoute = { name: "browse" }
  if (tab === "sets") route.tab = "sets"
  if (open) route.open = open
  if (q) route.q = q
  return route
}

function parseBrowse(raw: string): Route | null {
  const i = raw.indexOf("?")
  const base = i === -1 ? raw : raw.slice(0, i)
  if (base !== BROWSE && base !== BROWSE_SETS) return null
  const params = parseQuery(i === -1 ? "" : raw.slice(i + 1))
  const tab = base === BROWSE_SETS ? "sets" : "areas"
  return browseRoute(
    tab,
    params.get(tab === "sets" ? "set" : "area"),
    params.get("q")
  )
}

/**
 * What a message route's code can look like: a short code (`pacs.008`) or a
 * full identifier (`pacs.008.001.08`) — a business area, then dot-separated
 * numbers. Every definition in the e-Repository has this shape, so anything
 * else in the catch-all position is a mistyped route, not a missing message.
 */
const MESSAGE_CODE = /^[a-z]+(\.\d+)+$/i

function parse(raw: string): Route {
  if (raw === "" || raw === "/") return { name: "home" }
  if (raw === "trash") return { name: "trash" }
  if (raw === "reset") return { name: "reset" }

  const browse = parseBrowse(raw)
  if (browse) return browse

  if (raw.startsWith(MIG_PREFIX)) {
    const { base, path } = splitSelectPath(raw.slice(MIG_PREFIX.length))
    const key = decodeURIComponent(base)
    if (!key) return { name: "home" }
    return path ? { name: "mig", key, path } : { name: "mig", key }
  }

  if (raw.startsWith(HISTORY_PREFIX)) {
    const key = decodeURIComponent(raw.slice(HISTORY_PREFIX.length))
    return key ? { name: "history", key } : { name: "home" }
  }

  if (raw.startsWith(COMPARE_PREFIX)) {
    const parts = raw.slice(COMPARE_PREFIX.length).split("/")
    if (parts.length === 2 && parts[0] && parts[1]) {
      return {
        name: "compare",
        a: decodeURIComponent(parts[0]),
        b: decodeURIComponent(parts[1]),
      }
    }
    return { name: "home" }
  }

  if (raw.startsWith(MERGE_PREFIX)) {
    const key = decodeURIComponent(raw.slice(MERGE_PREFIX.length))
    return key ? { name: "merge", key } : { name: "home" }
  }

  // What is left is a message short-code or identifier, which the page resolves
  // against the e-Repository — or nothing the app knows.
  const { base, path } = splitSelectPath(raw)
  const code = decodeURIComponent(base)
  if (!MESSAGE_CODE.test(code)) return { name: "notFound", hash: raw }
  return path ? { name: "message", code, path } : { name: "message", code }
}

/** Parse a raw `location.hash` (with or without the leading `#`) into a Route. */
export function parseHash(hash: string): Route {
  const raw = hash.startsWith("#") ? hash.slice(1) : hash
  try {
    return parse(raw)
  } catch (err) {
    // A malformed percent-escape (`#mig/100%`, a truncated `?path=` deep link)
    // makes `decodeURIComponent` throw. That is a bad link, not a crash.
    if (err instanceof URIError) return { name: "notFound", hash: raw }
    throw err
  }
}

/** Serialize a Route to a hash string including the leading `#` (for anchor hrefs). */
export function hashFor(route: Route): string {
  switch (route.name) {
    case "home":
      return "#"
    case "browse": {
      const params: string[] = []
      if (route.open) {
        const key = route.tab === "sets" ? "set" : "area"
        params.push(`${key}=${encodeURIComponent(route.open)}`)
      }
      if (route.q) params.push(`q=${encodeURIComponent(route.q)}`)
      return (
        "#" +
        (route.tab === "sets" ? BROWSE_SETS : BROWSE) +
        (params.length > 0 ? "?" + params.join("&") : "")
      )
    }
    case "trash":
      return "#trash"
    case "reset":
      return "#reset"
    case "message":
      return "#" + encodeURIComponent(route.code) + selectSuffix(route.path)
    case "mig":
      return (
        "#" +
        MIG_PREFIX +
        encodeURIComponent(route.key) +
        selectSuffix(route.path)
      )
    case "history":
      return "#" + HISTORY_PREFIX + encodeURIComponent(route.key)
    case "compare":
      return (
        "#" +
        COMPARE_PREFIX +
        encodeURIComponent(route.a) +
        "/" +
        encodeURIComponent(route.b)
      )
    case "merge":
      return "#" + MERGE_PREFIX + encodeURIComponent(route.key)
    case "notFound":
      return "#" + route.hash
  }
}

/** Imperatively navigate — updates `location.hash`, which fires the hashchange listener. */
export function navigate(route: Route): void {
  window.location.hash = hashFor(route)
}

/**
 * Fired on `window` by {@link replaceRoute}. `history.replaceState` raises no
 * `hashchange`, so `useRoute` listens for this as well.
 */
export const ROUTE_REPLACED_EVENT = "routereplaced"

/**
 * Rewrite the current history entry in place — for view state that belongs in
 * the URL (so Back and a bookmark restore it) but is not a step the user would
 * expect Back to undo: a filter keystroke, an expanded group, a tab.
 */
export function replaceRoute(route: Route): void {
  const hash = hashFor(route)
  if (hash === window.location.hash) return
  window.history.replaceState(window.history.state, "", hash)
  window.dispatchEvent(new Event(ROUTE_REPLACED_EVENT))
}
