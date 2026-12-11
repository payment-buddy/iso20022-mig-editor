// @vitest-environment jsdom
import { readFileSync } from "node:fs"
import { afterEach, describe, expect, it, vi } from "vitest"

// index.html applies the stored theme in an inline script, ahead of React, so
// a dark-theme user never sees a light first paint. It duplicates what
// ThemeProvider does in an effect; these tests run the script as shipped.
const html = readFileSync("index.html", "utf8")
const script = /<script id="theme-boot">([\s\S]*?)<\/script>/.exec(html)?.[1]

function boot(stored: string | null, systemDark: boolean) {
  if (stored === null) localStorage.removeItem("theme")
  else localStorage.setItem("theme", stored)
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === "(prefers-color-scheme: dark)" && systemDark,
  }))
  new Function(script!)()
  return [...document.documentElement.classList]
}

describe("theme boot script", () => {
  afterEach(() => {
    document.documentElement.className = ""
    localStorage.clear()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it("is inline in the head, before the app's module script", () => {
    expect(script).toBeTruthy()
    const head = html.slice(0, html.indexOf("</head>"))
    expect(head).toContain('<script id="theme-boot">')
  })

  it("applies a stored theme whatever the system prefers", () => {
    expect(boot("dark", false)).toEqual(["dark"])
    document.documentElement.className = ""
    expect(boot("light", true)).toEqual(["light"])
  })

  it("follows the system for 'system', nothing stored, or junk", () => {
    for (const stored of ["system", null, "purple"]) {
      document.documentElement.className = ""
      expect(boot(stored, true)).toEqual(["dark"])
      document.documentElement.className = ""
      expect(boot(stored, false)).toEqual(["light"])
    }
  })

  it("falls back to the system theme when storage is blocked", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("denied", "SecurityError")
    })
    expect(boot(null, true)).toEqual(["dark"])
  })
})
