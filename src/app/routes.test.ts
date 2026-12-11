// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  browseRoute,
  hashFor,
  parseHash,
  replaceRoute,
  ROUTE_REPLACED_EVENT,
  type Route,
} from "./routes"

describe("parseHash", () => {
  it("maps empty / '#' / '/' to home", () => {
    expect(parseHash("")).toEqual({ name: "home" })
    expect(parseHash("#")).toEqual({ name: "home" })
    expect(parseHash("#/")).toEqual({ name: "home" })
  })

  it("parses browse", () => {
    expect(parseHash("#browse")).toEqual({ name: "browse" })
  })

  it("parses the browser's tab, open group and filter", () => {
    expect(parseHash("#browse?area=pacs")).toEqual({
      name: "browse",
      open: "pacs",
    })
    expect(parseHash("#browse?area=pacs&q=credit%20transfer")).toEqual({
      name: "browse",
      open: "pacs",
      q: "credit transfer",
    })
    expect(parseHash("#browse/sets")).toEqual({ name: "browse", tab: "sets" })
    expect(parseHash("#browse/sets?set=SEPA%20%26%20Co&q=x")).toEqual({
      name: "browse",
      tab: "sets",
      open: "SEPA & Co",
      q: "x",
    })
  })

  it("reads only the group parameter that belongs to the tab", () => {
    // `?set=` means nothing on the areas tab, and `?area=` nothing on sets.
    expect(parseHash("#browse?set=Reporting")).toEqual({ name: "browse" })
    expect(parseHash("#browse/sets?area=pacs")).toEqual({
      name: "browse",
      tab: "sets",
    })
  })

  it("drops empty browse parameters", () => {
    expect(parseHash("#browse?area=&q=")).toEqual({ name: "browse" })
    expect(parseHash("#browse?")).toEqual({ name: "browse" })
  })

  it("parses trash", () => {
    expect(parseHash("#trash")).toEqual({ name: "trash" })
  })

  it("parses the secret reset route", () => {
    expect(parseHash("#reset")).toEqual({ name: "reset" })
  })

  it("parses a mig key, decoding the colon-version", () => {
    expect(parseHash("#mig/EPC-SCTInst%3A2023")).toEqual({
      name: "mig",
      key: "EPC-SCTInst:2023",
    })
  })

  it("parses a compare pair", () => {
    expect(parseHash("#compare/A%3A1/B%3A2")).toEqual({
      name: "compare",
      a: "A:1",
      b: "B:2",
    })
  })

  it("parses a merge target key", () => {
    expect(parseHash("#merge/EPC%3A1.0")).toEqual({
      name: "merge",
      key: "EPC:1.0",
    })
  })

  it("parses a history target key", () => {
    expect(parseHash("#history/EPC%3A1.0")).toEqual({
      name: "history",
      key: "EPC:1.0",
    })
  })

  it("falls back to home for malformed mig / compare / merge / history", () => {
    expect(parseHash("#mig/")).toEqual({ name: "home" })
    expect(parseHash("#compare/only-one")).toEqual({ name: "home" })
    expect(parseHash("#compare/a/b/c")).toEqual({ name: "home" })
    expect(parseHash("#merge/")).toEqual({ name: "home" })
    expect(parseHash("#history/")).toEqual({ name: "home" })
  })

  it("reads a short code or a full identifier as a message", () => {
    expect(parseHash("#pacs.008.001.08")).toEqual({
      name: "message",
      code: "pacs.008.001.08",
    })
    expect(parseHash("#pacs.008")).toEqual({
      name: "message",
      code: "pacs.008",
    })
  })

  it("sends anything that is neither a route nor a message code to notFound", () => {
    // A typo of a real route is not a missing message.
    for (const hash of ["trsh", "migs/EPC%3A1.0", "browse/nope", "pacs"]) {
      expect(parseHash("#" + hash)).toEqual({ name: "notFound", hash })
    }
    // The old skip link's target, which used to open as a message.
    expect(parseHash("#main-content")).toEqual({
      name: "notFound",
      hash: "main-content",
    })
  })

  it("survives a malformed percent-escape instead of throwing", () => {
    for (const hash of [
      "mig/100%",
      "history/100%",
      "merge/%E0%A4%A",
      "compare/a%/b",
      "pacs.008?path=%2FDoc%",
      "mig/EPC%3A1.0?path=%",
      "browse?area=%",
      "100%",
    ]) {
      expect(parseHash("#" + hash)).toEqual({ name: "notFound", hash })
    }
  })

  it("parses a deep-linked select path on message and mig routes", () => {
    expect(
      parseHash("#pacs.008.001.08?path=%2FDocument%2FFIToFICstmrCdtTrf")
    ).toEqual({
      name: "message",
      code: "pacs.008.001.08",
      path: "/Document/FIToFICstmrCdtTrf",
    })
    expect(
      parseHash("#mig/EPC%3A1.0?path=%2FDocument%2FGrpHdr%2FMsgId")
    ).toEqual({
      name: "mig",
      key: "EPC:1.0",
      path: "/Document/GrpHdr/MsgId",
    })
  })
})

describe("hashFor", () => {
  it("serializes each route", () => {
    expect(hashFor({ name: "home" })).toBe("#")
    expect(hashFor({ name: "browse" })).toBe("#browse")
    expect(hashFor({ name: "browse", open: "pacs", q: "a b" })).toBe(
      "#browse?area=pacs&q=a%20b"
    )
    expect(hashFor({ name: "browse", tab: "sets", open: "A & B" })).toBe(
      "#browse/sets?set=A%20%26%20B"
    )
    expect(hashFor({ name: "notFound", hash: "trsh" })).toBe("#trsh")
    expect(hashFor({ name: "trash" })).toBe("#trash")
    expect(hashFor({ name: "reset" })).toBe("#reset")
    expect(hashFor({ name: "message", code: "pacs.008.001.08" })).toBe(
      "#pacs.008.001.08"
    )
    expect(hashFor({ name: "mig", key: "EPC-SCTInst:2023" })).toBe(
      "#mig/EPC-SCTInst%3A2023"
    )
    expect(hashFor({ name: "compare", a: "A:1", b: "B:2" })).toBe(
      "#compare/A%3A1/B%3A2"
    )
    expect(hashFor({ name: "merge", key: "EPC:1.0" })).toBe("#merge/EPC%3A1.0")
    expect(hashFor({ name: "history", key: "EPC:1.0" })).toBe(
      "#history/EPC%3A1.0"
    )
  })

  it("appends an encoded ?path= for deep-linked routes", () => {
    expect(
      hashFor({
        name: "message",
        code: "pacs.008.001.08",
        path: "/Document/GrpHdr",
      })
    ).toBe("#pacs.008.001.08?path=%2FDocument%2FGrpHdr")
    expect(
      hashFor({ name: "mig", key: "EPC:1.0", path: "/Document/GrpHdr" })
    ).toBe("#mig/EPC%3A1.0?path=%2FDocument%2FGrpHdr")
  })
})

describe("round-trip", () => {
  const routes: Route[] = [
    { name: "home" },
    { name: "browse" },
    { name: "browse", open: "pacs" },
    { name: "browse", q: "credit transfer " },
    { name: "browse", tab: "sets" },
    { name: "browse", tab: "sets", open: "SEPA & Co = 100%", q: "a&b=c" },
    { name: "notFound", hash: "trsh" },
    { name: "trash" },
    { name: "reset" },
    { name: "message", code: "pacs.008.001.08" },
    { name: "mig", key: "EPC-SCTInst:2023" },
    { name: "compare", a: "EPC:1.0", b: "CSM:2.0" },
    { name: "merge", key: "EPC:1.0" },
    {
      name: "message",
      code: "pacs.008.001.08",
      path: "/Document/GrpHdr/MsgId",
    },
    { name: "mig", key: "EPC:1.0", path: "/Document/GrpHdr/MsgId" },
  ]

  it("parseHash(hashFor(route)) === route", () => {
    for (const route of routes) {
      expect(parseHash(hashFor(route))).toEqual(route)
    }
  })
})

describe("browseRoute", () => {
  it("leaves out everything at its default", () => {
    expect(browseRoute("areas")).toEqual({ name: "browse" })
    expect(browseRoute("areas", "", "")).toEqual({ name: "browse" })
    expect(browseRoute("sets", "Reporting", "x")).toEqual({
      name: "browse",
      tab: "sets",
      open: "Reporting",
      q: "x",
    })
  })
})

describe("replaceRoute", () => {
  afterEach(() => window.history.replaceState(null, "", "#"))

  it("rewrites the current entry and announces it, without adding history", () => {
    window.history.replaceState(null, "", "#browse")
    const before = window.history.length
    const onReplaced = vi.fn()
    window.addEventListener(ROUTE_REPLACED_EVENT, onReplaced)
    try {
      replaceRoute({ name: "browse", open: "pacs" })
      expect(window.location.hash).toBe("#browse?area=pacs")
      expect(window.history.length).toBe(before)
      expect(onReplaced).toHaveBeenCalledOnce()

      // Already there: nothing to rewrite, nothing to announce.
      replaceRoute({ name: "browse", open: "pacs" })
      expect(onReplaced).toHaveBeenCalledOnce()
    } finally {
      window.removeEventListener(ROUTE_REPLACED_EVENT, onReplaced)
    }
  })
})
