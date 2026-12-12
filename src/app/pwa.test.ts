import { existsSync, readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

// These PWA sidecars are static files (not bundled), so guard them with a plain
// read-from-disk test — they previously shipped broken (stub SW, dead
// registration check, external icon URLs).
const read = (p: string) => readFileSync(p, "utf8")

describe("PWA assets", () => {
  it("manifest is valid, self-contained, and relative", () => {
    const manifest = JSON.parse(read("public/manifest.json"))
    expect(manifest.name).toBeTruthy()
    expect(manifest.display).toBe("standalone")
    expect(manifest.start_url).toBeTruthy()
    expect(manifest.icons.length).toBeGreaterThan(0)
    // No external icon URLs — they wouldn't load offline.
    for (const icon of manifest.icons) {
      expect(icon.src).not.toMatch(/^https?:/)
    }
  })

  it("index.html registers the service worker without the dead protocol check", () => {
    const html = read("index.html")
    expect(html).toContain("serviceWorker")
    expect(html).toMatch(/\.register\(['"]sw\.js['"]\)/)
    expect(html).toContain('href="manifest.json"')
    // Regression: the old guard `protocol === 'https'` is always false.
    expect(html).not.toContain("=== 'https'")
  })

  it("service worker actually caches (not the no-op stub)", () => {
    const sw = read("public/sw.js")
    expect(sw).toMatch(/addEventListener\(['"]install['"]/)
    expect(sw).toMatch(/addEventListener\(['"]fetch['"]/)
    expect(sw).toContain("caches.open")
  })

  // The build finds this exact line and writes its id into it; that id is how
  // a tab left open learns a newer build exists (`src/app/appUpdate.ts`).
  it("service worker carries the build id the build stamps, and announces it", () => {
    const sw = read("public/sw.js")
    expect(sw).toContain('const BUILD = "dev"')
    expect(read("vite.config.ts")).toContain(`'const BUILD = "dev"'`)
    // A cache per build, so activating a new worker drops the old shell.
    expect(sw).toMatch(/const CACHE = `[^`]*\$\{BUILD\}`/)
    expect(sw).toContain('postMessage({ type: "build", build: BUILD })')
  })

  // `cache.addAll` rejects on a single 404, which fails the install and leaves
  // the app with no offline support at all. Everything in public/ is copied to
  // the build's root beside index.html, so that is where each entry must be.
  it("service worker precaches only files the build ships", () => {
    const list = /const SHELL = (\[[^\]]*\])/.exec(read("public/sw.js"))
    expect(list).not.toBeNull()
    const shell = JSON.parse(list![1]) as string[]
    expect(shell).toContain("./index.html")
    for (const entry of shell) {
      expect(entry).toMatch(/^\.\//)
      const file = entry.slice(2)
      // "./" is the directory itself; index.html is the build's own output.
      if (file === "" || file === "index.html") continue
      expect(existsSync(`public/${file}`), `${entry} is not in public/`).toBe(
        true
      )
    }
  })

  it("manifest icons are files the build ships", () => {
    const manifest = JSON.parse(read("public/manifest.json"))
    for (const icon of manifest.icons) {
      expect(existsSync(`public/${icon.src}`), icon.src).toBe(true)
    }
  })

  it("ships a self-hosted icon", () => {
    expect(read("public/icon.svg")).toContain("<svg")
  })
})
