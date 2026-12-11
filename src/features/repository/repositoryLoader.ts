// Loads an uploaded e-Repository file — parse, then persist — in a Web Worker,
// reporting progress. The worker is inlined into the bundle (`?worker&inline`),
// so the build stays a single self-contained HTML file.
//
// Two steps, each started from here: "parse", then — once the worker reports
// "parsed" — "save". That hand-back is what makes cancelling safe. A cancel
// terminates the worker, and this side always knows whether the write has been
// asked for: before, nothing has touched storage; after, the cancel is ignored
// and the load completes. What the caller is told always matches what is stored.

import type { ERepository } from "@/core/types/types"
import RepositoryLoaderWorker from "./repositoryLoader.worker?worker&inline"

export type LoadProgress =
  /** `percent` is 0–100, or `null` when the file's total size isn't known. */
  | { stage: "parsing"; percent: number | null }
  /** Writing to IndexedDB: one write, so no percentage — and no way back. */
  | { stage: "saving" }

export type LoaderRequest = { type: "parse"; file: File } | { type: "save" }

export type LoaderEvent =
  | { type: "progress"; percent: number | null }
  | { type: "parsed" }
  | { type: "done"; repo: ERepository }
  /** `stage` says which step failed: reading the file, or storing the result. */
  | { type: "error"; stage: "parse" | "save"; message: string }

export interface LoadRepositoryOptions {
  onProgress?: (progress: LoadProgress) => void
  /**
   * Aborting stops the load at once and rejects with an `AbortError` — unless
   * the repository is already being saved, when the abort is ignored and the
   * promise resolves as usual.
   */
  signal?: AbortSignal
}

const cancelled = () => new DOMException("Loading was cancelled.", "AbortError")

/** Whether `err` is the rejection of a load cancelled through its signal. */
export function isLoadCancelled(err: unknown): boolean {
  return err instanceof DOMException && err.name === "AbortError"
}

const SAVE_FAILED = "RepositorySaveError"

/** A rejection for the write to IndexedDB, as opposed to reading the file. */
function saveFailed(message: string): Error {
  const error = new Error(message)
  error.name = SAVE_FAILED
  return error
}

/**
 * Whether `err` is a load that read the file but could not store it — a full
 * or blocked IndexedDB, not a bad file, so the user needs different advice.
 */
export function isSaveFailure(err: unknown): boolean {
  return err instanceof Error && err.name === SAVE_FAILED
}

/** Parse `file` and store the result as the current e-Repository. */
export function loadRepositoryFile(
  file: File,
  { onProgress, signal }: LoadRepositoryOptions = {}
): Promise<ERepository> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(cancelled())
      return
    }
    const worker = new RepositoryLoaderWorker()
    const send = (request: LoaderRequest) => worker.postMessage(request)
    let saving = false

    const finish = () => {
      signal?.removeEventListener("abort", handleAbort)
      worker.terminate()
    }
    function handleAbort() {
      if (saving) return
      finish()
      reject(cancelled())
    }

    worker.onmessage = ({ data }: MessageEvent<LoaderEvent>) => {
      switch (data.type) {
        case "progress":
          onProgress?.({ stage: "parsing", percent: data.percent })
          return
        case "parsed":
          saving = true
          onProgress?.({ stage: "saving" })
          send({ type: "save" })
          return
        case "done":
          finish()
          resolve(data.repo)
          return
        case "error":
          finish()
          reject(
            data.stage === "save"
              ? saveFailed(data.message)
              : new Error(data.message)
          )
          return
      }
    }
    // The worker itself failed (it couldn't start, or threw outside a step).
    worker.onerror = (event) => {
      finish()
      const message = event.message || "The repository loader failed."
      reject(saving ? saveFailed(message) : new Error(message))
    }

    signal?.addEventListener("abort", handleAbort)
    send({ type: "parse", file })
  })
}
