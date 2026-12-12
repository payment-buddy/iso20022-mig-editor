import { randomUUID } from "node:crypto"
import { readFileSync, writeFileSync } from "node:fs"
import path from "path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig, type Plugin } from "vite"
import { viteSingleFile } from "vite-plugin-singlefile"

/** The line of `public/sw.js` that names the build it belongs to. */
const SW_BUILD_LINE = 'const BUILD = "dev"'

/**
 * Give a build an identity the app and its service worker share.
 *
 * `sw.js` is a static file, byte-identical from one build to the next — so a
 * browser never saw a reason to install a new worker, and a tab left open ran
 * whatever build it had loaded, for weeks, with no way to know. Stamping the
 * id into the built worker makes each build's worker a new one; the worker
 * announces its id, and a page whose own `__BUILD_ID__` differs offers to
 * reload (`src/app/appUpdate.ts`).
 *
 * The dev server and the tests keep the id `"dev"`, which is what the
 * unstamped `public/sw.js` says too.
 */
function buildStamp(): Plugin {
  let id = "dev"
  let outDir = "dist"
  return {
    name: "build-stamp",
    config(_config, { command }) {
      if (command === "build") id = randomUUID()
      return { define: { __BUILD_ID__: JSON.stringify(id) } }
    },
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir)
    },
    // After `public/` has been copied beside the bundle.
    closeBundle() {
      if (id === "dev") return
      const file = path.join(outDir, "sw.js")
      const source = readFileSync(file, "utf8")
      if (!source.includes(SW_BUILD_LINE)) {
        throw new Error(
          `build-stamp: ${file} has no \`${SW_BUILD_LINE}\` line to stamp`
        )
      }
      writeFileSync(
        file,
        source.replace(SW_BUILD_LINE, `const BUILD = ${JSON.stringify(id)}`)
      )
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), viteSingleFile(), tailwindcss(), buildStamp()],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
})
