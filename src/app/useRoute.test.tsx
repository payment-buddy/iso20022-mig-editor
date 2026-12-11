// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest"
import { act, cleanup, renderHook } from "@testing-library/react"
import { browseRoute, replaceRoute } from "./routes"
import { useRoute } from "./useRoute"

afterEach(() => {
  cleanup()
  window.history.replaceState(null, "", "#")
})

/** Change the hash the way a link or `navigate` does, and let React see it. */
async function go(hash: string) {
  await act(async () => {
    window.location.hash = hash
    // jsdom raises `hashchange` asynchronously.
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

describe("useRoute", () => {
  it("starts from the hash the page was opened on", () => {
    window.history.replaceState(null, "", "#browse/sets")
    const { result } = renderHook(() => useRoute())
    expect(result.current).toEqual({ name: "browse", tab: "sets" })
  })

  it("follows a hash change", async () => {
    const { result } = renderHook(() => useRoute())
    expect(result.current).toEqual({ name: "home" })

    await go("#mig/EPC%3A2023")
    expect(result.current).toEqual({ name: "mig", key: "EPC:2023" })

    await go("#trash")
    expect(result.current).toEqual({ name: "trash" })
  })

  it("follows an in-place rewrite, which raises no hashchange", () => {
    window.history.replaceState(null, "", "#browse")
    const { result } = renderHook(() => useRoute())

    act(() => replaceRoute(browseRoute("areas", "pacs", "credit")))
    expect(result.current).toEqual({
      name: "browse",
      open: "pacs",
      q: "credit",
    })
  })

  it("stops listening once unmounted", async () => {
    const { result, unmount } = renderHook(() => useRoute())
    unmount()
    await go("#trash")
    expect(result.current).toEqual({ name: "home" })
  })
})
