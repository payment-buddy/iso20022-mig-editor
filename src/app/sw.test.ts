import { readFileSync } from "node:fs"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// The service worker is a static script, so it is run here as the browser runs
// it: its source evaluated against a worker scope — a fake one, with a cache
// and a network the test controls.

const ORIGIN = "https://app.test"

type FakeRequest = { url: string; method: string; mode: string }
type Handler = (event: FakeFetchEvent) => void

const urlOf = (key: string | FakeRequest) =>
  new URL(typeof key === "string" ? key : key.url, `${ORIGIN}/`).href

class FakeCaches {
  stores = new Map<string, Map<string, Response>>()

  open = async (name: string) => {
    let store = this.stores.get(name)
    if (!store) this.stores.set(name, (store = new Map()))
    const entries = store
    return {
      put: async (key: string | FakeRequest, response: Response) => {
        entries.set(urlOf(key), response)
      },
      // A fresh `Response` per match, as a real cache hands out.
      match: async (key: string | FakeRequest) =>
        entries.get(urlOf(key))?.clone(),
    }
  }

  match = async (key: string | FakeRequest) => {
    for (const store of this.stores.values()) {
      const hit = store.get(urlOf(key))
      if (hit) return hit.clone()
    }
    return undefined
  }

  /** Plant a response, as an earlier visit would have. */
  async seed(path: string, body: string) {
    await (
      await this.open("iso20022-mig-editor-dev")
    ).put(path, new Response(body))
  }

  has(path: string) {
    return [...this.stores.values()].some((s) => s.has(urlOf(path)))
  }
}

class FakeFetchEvent {
  response: Promise<Response> | undefined
  waits: Promise<unknown>[] = []
  request: FakeRequest
  constructor(request: FakeRequest) {
    this.request = request
  }
  respondWith(response: Promise<Response>) {
    this.response = response
    // The browser reports a failed response itself; here nothing may leak.
    response.catch(() => {})
  }
  waitUntil(work: Promise<unknown>) {
    this.waits.push(work)
  }
  /** What the page gets: the body's text, or the network error it sees. */
  async text() {
    return (await this.response!).text()
  }
}

let caches: FakeCaches
let network: ReturnType<
  typeof vi.fn<(request: FakeRequest) => Promise<Response>>
>
let handlers: Record<string, Handler>

const offline = () => Promise.reject(new TypeError("Failed to fetch"))

/** Dispatch a fetch for `path`, as a page load (`navigate`) or a subresource. */
function request(
  path: string,
  { mode = "no-cors", method = "GET" } = {}
): FakeFetchEvent {
  const event = new FakeFetchEvent({
    url: new URL(path, `${ORIGIN}/`).href,
    method,
    mode,
  })
  handlers.fetch(event)
  return event
}

beforeEach(() => {
  vi.useFakeTimers()
  caches = new FakeCaches()
  network = vi.fn()
  handlers = {}
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, handler: Handler) => {
      handlers[type] = handler
    },
  }
  new Function("self", "caches", "fetch", readFileSync("public/sw.js", "utf8"))(
    self,
    caches,
    network
  )
})

afterEach(() => {
  vi.useRealTimers()
})

describe("service worker — fetch", () => {
  it("serves the network's answer and keeps a copy for offline", async () => {
    network.mockResolvedValue(new Response("fresh"))
    const event = request("icon.svg")

    expect(await event.text()).toBe("fresh")
    await Promise.all(event.waits)
    expect(await (await caches.match("icon.svg"))!.text()).toBe("fresh")
  })

  // An unawaited `cache.put` races the worker's shutdown: the browser may stop
  // an idle worker the moment the response is delivered.
  it("holds the worker open until the copy is stored", async () => {
    network.mockResolvedValue(new Response("fresh"))
    const event = request("icon.svg")
    await event.response

    expect(event.waits.length).toBeGreaterThan(0)
    await Promise.all(event.waits)
    expect(caches.has("icon.svg")).toBe(true)
  })

  it("doesn't keep an error response", async () => {
    network.mockResolvedValue(new Response("nope", { status: 500 }))
    const event = request("icon.svg")

    expect((await event.response)!.status).toBe(500)
    await Promise.all(event.waits)
    expect(caches.has("icon.svg")).toBe(false)
  })

  it("serves the cached copy offline", async () => {
    await caches.seed("icon.svg", "cached")
    network.mockImplementation(offline)

    expect(await request("icon.svg").text()).toBe("cached")
  })

  it("serves the app shell for an offline page load it has no copy of", async () => {
    await caches.seed("index.html", "the app")
    network.mockImplementation(offline)

    expect(await request("?utm=x", { mode: "navigate" }).text()).toBe("the app")
  })

  // The app shell is HTML. Handed to a `fetch()` or an `<img>` that asked for
  // something else, it is a 200 with the wrong content rather than a failure.
  it("fails an offline subresource it has no copy of, rather than serving HTML", async () => {
    await caches.seed("index.html", "the app")
    network.mockImplementation(offline)

    await expect(request("data.json").response).rejects.toThrow(
      "Failed to fetch"
    )
  })

  it("stops waiting for a stalled network when it has a copy", async () => {
    await caches.seed("index.html", "cached app")
    let arrive!: (response: Response) => void
    network.mockReturnValue(new Promise((resolve) => (arrive = resolve)))
    const event = request("index.html", { mode: "navigate" })

    await vi.advanceTimersByTimeAsync(3999)
    let served: string | undefined
    void event.text().then((text) => (served = text))
    await vi.advanceTimersByTimeAsync(0)
    expect(served).toBeUndefined()

    await vi.advanceTimersByTimeAsync(1)
    expect(served).toBe("cached app")

    // The late answer still refreshes the copy for next time.
    arrive(new Response("fresh app"))
    await Promise.all(event.waits)
    expect(await (await caches.match("index.html"))!.text()).toBe("fresh app")
  })

  it("keeps waiting for a slow network when it has nothing else to serve", async () => {
    let arrive!: (response: Response) => void
    network.mockReturnValue(new Promise((resolve) => (arrive = resolve)))
    const event = request("icon.svg")

    await vi.advanceTimersByTimeAsync(60_000)
    arrive(new Response("late"))
    expect(await event.text()).toBe("late")
  })

  it("leaves a request that isn't a GET to the browser", () => {
    const event = request("upload", { method: "POST" })
    expect(event.response).toBeUndefined()
    expect(network).not.toHaveBeenCalled()
  })

  it("leaves another origin's request to the browser", () => {
    const event = request("https://elsewhere.test/font.woff2")
    expect(event.response).toBeUndefined()
    expect(network).not.toHaveBeenCalled()
  })
})
