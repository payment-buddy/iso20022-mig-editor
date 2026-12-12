import { defineConfig } from "@playwright/test"

// The browser smoke suite: the handful of journeys that only a real browser
// exercises end to end — the upload Worker, IndexedDB, the hash router, file
// downloads — run against the **built** single-file app, at a desktop and a
// phone width.
//
// Specs are named `*.e2e.ts`, not `*.test.ts` / `*.spec.ts`, so Vitest's
// default glob never picks them up (there is no Vitest config to exclude them).

const PORT = 4173
const isCI = Boolean(process.env.CI)

export default defineConfig({
  testDir: "e2e",
  testMatch: "**/*.e2e.ts",
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  reporter: isCI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    browserName: "chromium",
    // Every test starts on a fresh profile; a service worker would only add a
    // cache between the test and the build it is meant to be looking at.
    serviceWorkers: "block",
    trace: "retain-on-failure",
  },
  projects: [
    { name: "desktop", use: { viewport: { width: 1440, height: 900 } } },
    { name: "phone", use: { viewport: { width: 390, height: 844 } } },
  ],
  webServer: {
    // CI has just built; locally, build first so the suite never runs against
    // a stale `dist/`.
    command: `${isCI ? "" : "npm run build && "}npm run preview -- --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
})
