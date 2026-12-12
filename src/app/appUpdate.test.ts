// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { watchForUpdate } from "./appUpdate"

/** The slice of `navigator.serviceWorker` the watcher touches. */
class FakeServiceWorkerContainer extends EventTarget {
  controller: { postMessage: (message: unknown) => void } | null = {
    postMessage: vi.fn(),
  }
  update = vi.fn(async () => {})
  getRegistration = vi.fn(async () => ({ update: this.update }))

  /** What a worker's `client.postMessage(data)` delivers to the page. */
  deliver(data: unknown) {
    this.dispatchEvent(new MessageEvent("message", { data }))
  }
}

let sw: FakeServiceWorkerContainer
let visibility: DocumentVisibilityState

function show(state: DocumentVisibilityState) {
  visibility = state
  document.dispatchEvent(new Event("visibilitychange"))
}

beforeEach(() => {
  vi.useFakeTimers()
  sw = new FakeServiceWorkerContainer()
  vi.stubGlobal("navigator", { serviceWorker: sw })
  visibility = "visible"
  vi.spyOn(document, "visibilityState", "get").mockImplementation(
    () => visibility
  )
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const HOUR = 60 * 60 * 1000

describe("watchForUpdate", () => {
  it("reports a worker that serves another build", () => {
    const onUpdate = vi.fn()
    watchForUpdate(onUpdate)

    sw.deliver({ type: "build", build: "a-newer-build" })
    expect(onUpdate).toHaveBeenCalledOnce()
  })

  it("stays quiet when the worker serves this very build", () => {
    const onUpdate = vi.fn()
    watchForUpdate(onUpdate)

    sw.deliver({ type: "build", build: __BUILD_ID__ })
    expect(onUpdate).not.toHaveBeenCalled()
  })

  it("ignores messages that aren't a build announcement", () => {
    const onUpdate = vi.fn()
    watchForUpdate(onUpdate)

    sw.deliver(null)
    sw.deliver("build")
    sw.deliver({ type: "other", build: "x" })
    sw.deliver({ type: "build" })
    expect(onUpdate).not.toHaveBeenCalled()
  })

  it("asks the controlling worker for its build on start-up", () => {
    watchForUpdate(() => {})
    expect(sw.controller!.postMessage).toHaveBeenCalledWith({ type: "build?" })
  })

  it("copes with a page no worker controls yet", () => {
    sw.controller = null
    expect(() => watchForUpdate(() => {})).not.toThrow()
  })

  it("looks for a new worker on returning to a tab left open for an hour", async () => {
    watchForUpdate(() => {})

    show("hidden")
    vi.advanceTimersByTime(HOUR - 1)
    show("visible")
    expect(sw.getRegistration).not.toHaveBeenCalled()

    show("hidden")
    vi.advanceTimersByTime(1)
    show("visible")
    await vi.waitFor(() => expect(sw.update).toHaveBeenCalledOnce())

    // …and not again until another hour has gone by.
    show("hidden")
    show("visible")
    expect(sw.getRegistration).toHaveBeenCalledOnce()
  })

  it("doesn't look while the tab is going into the background", () => {
    watchForUpdate(() => {})
    vi.advanceTimersByTime(HOUR)
    show("hidden")
    expect(sw.getRegistration).not.toHaveBeenCalled()
  })

  it("shrugs off a failed check (offline)", async () => {
    sw.getRegistration.mockRejectedValue(new Error("offline"))
    watchForUpdate(() => {})
    vi.advanceTimersByTime(HOUR)
    show("visible")
    // No unhandled rejection: the run would fail on one.
    await vi.waitFor(() => expect(sw.getRegistration).toHaveBeenCalledOnce())
  })

  it("stops watching when told to", () => {
    const onUpdate = vi.fn()
    const stop = watchForUpdate(onUpdate)
    stop()

    sw.deliver({ type: "build", build: "a-newer-build" })
    vi.advanceTimersByTime(HOUR)
    show("visible")
    expect(onUpdate).not.toHaveBeenCalled()
    expect(sw.getRegistration).not.toHaveBeenCalled()
  })

  it("does nothing where there is no service worker", () => {
    vi.stubGlobal("navigator", {})
    const onUpdate = vi.fn()
    expect(() => watchForUpdate(onUpdate)()).not.toThrow()
  })
})
