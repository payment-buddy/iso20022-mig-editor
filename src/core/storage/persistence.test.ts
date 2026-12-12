import { afterEach, describe, expect, it, vi } from "vitest"
import { getPersistence, requestPersistence } from "./persistence"

/** A `navigator.storage` that is `persisted` or not, and grants or refuses. */
function stubStorage({
  persisted,
  grants,
}: {
  persisted: boolean
  grants: boolean
}) {
  const manager = {
    persisted: vi.fn(async () => persisted),
    persist: vi.fn(async () => grants),
  }
  vi.stubGlobal("navigator", { storage: manager })
  return manager
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("getPersistence", () => {
  it("reports what the browser says", async () => {
    stubStorage({ persisted: true, grants: false })
    expect(await getPersistence()).toBe("persisted")

    stubStorage({ persisted: false, grants: false })
    expect(await getPersistence()).toBe("best-effort")
  })

  it("is unknown where there is no Storage API", async () => {
    vi.stubGlobal("navigator", {})
    expect(await getPersistence()).toBe("unknown")
  })

  it("is unknown when the browser fails to answer", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {})
    const manager = stubStorage({ persisted: false, grants: false })
    manager.persisted.mockRejectedValue(new Error("SecurityError"))

    expect(await getPersistence()).toBe("unknown")
    expect(logged).toHaveBeenCalled()
  })
})

describe("requestPersistence", () => {
  it("asks, and reports a grant", async () => {
    const manager = stubStorage({ persisted: false, grants: true })
    expect(await requestPersistence()).toBe("persisted")
    expect(manager.persist).toHaveBeenCalledOnce()
  })

  it("reports a refusal as still best-effort", async () => {
    stubStorage({ persisted: false, grants: false })
    expect(await requestPersistence()).toBe("best-effort")
  })

  // Firefox answers `persist()` with a permission prompt.
  it("doesn't ask again once storage is persistent", async () => {
    const manager = stubStorage({ persisted: true, grants: true })
    expect(await requestPersistence()).toBe("persisted")
    expect(manager.persist).not.toHaveBeenCalled()
  })

  it("is unknown, and silent, where there is no Storage API", async () => {
    vi.stubGlobal("navigator", {})
    expect(await requestPersistence()).toBe("unknown")
  })

  it("never throws: a failed request leaves things as they were", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {})
    const manager = stubStorage({ persisted: false, grants: true })
    manager.persist.mockRejectedValue(new Error("boom"))

    expect(await requestPersistence()).toBe("best-effort")
    expect(logged).toHaveBeenCalled()
  })
})
