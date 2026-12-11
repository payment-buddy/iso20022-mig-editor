// The worker half of `repositoryLoader.ts`: parses the uploaded file and
// persists the result off the main thread, so the upload screen stays live (and
// can show real progress) for the ~10 s the full e-Repository takes.
//
// There is no cancel message: parsing rarely yields to the event loop, so one
// would sit unread until the parse was over. The page cancels by terminating
// the worker — which is why the save waits for the page's go-ahead.

import { parseRepository } from "@/core/erepository/eRepository"
import { saveERepository } from "@/core/storage/eRepositoryStore"
import type { ERepository } from "@/core/types/types"
import type { LoaderEvent, LoaderRequest } from "./repositoryLoader"

const post = (event: LoaderEvent) => self.postMessage(event)

const describe = (err: unknown) =>
  err instanceof Error ? err.message : String(err)

let parsed: ERepository | null = null

async function parse(file: File): Promise<void> {
  // One event per whole percent, not one per chunk.
  let lastPercent: number | null | undefined
  try {
    parsed = await parseRepository(file, (fraction) => {
      const percent = fraction === null ? null : Math.floor(fraction * 100)
      if (percent === lastPercent) return
      lastPercent = percent
      post({ type: "progress", percent })
    })
    post({ type: "parsed" })
  } catch (err) {
    console.error("Failed to parse e-Repository:", err)
    post({ type: "error", stage: "parse", message: describe(err) })
  }
}

async function save(): Promise<void> {
  if (!parsed) return
  try {
    await saveERepository(parsed)
    post({ type: "done", repo: parsed })
  } catch (err) {
    console.error("Failed to store e-Repository:", err)
    post({ type: "error", stage: "save", message: describe(err) })
  }
}

self.onmessage = ({ data }: MessageEvent<LoaderRequest>) => {
  if (data.type === "parse") void parse(data.file)
  else void save()
}
