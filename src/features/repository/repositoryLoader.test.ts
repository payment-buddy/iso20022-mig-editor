import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ERepository } from "@/core/types/types"
import {
  isLoadCancelled,
  isSaveFailure,
  loadRepositoryFile,
  type LoaderEvent,
  type LoaderRequest,
  type LoadProgress,
} from "./repositoryLoader"

/** Stands in for the inlined worker: records requests, replays events. */
class FakeWorker {
  static last: FakeWorker
  requests: LoaderRequest[] = []
  terminated = false
  onmessage: ((event: { data: LoaderEvent }) => void) | null = null
  onerror: ((event: { message: string }) => void) | null = null

  constructor() {
    FakeWorker.last = this
  }
  postMessage(request: LoaderRequest) {
    this.requests.push(request)
  }
  terminate() {
    this.terminated = true
  }
  emit(data: LoaderEvent) {
    this.onmessage?.({ data })
  }
}

vi.mock("./repositoryLoader.worker?worker&inline", () => ({
  default: vi.fn(function () {
    return new FakeWorker()
  }),
}))

const REPO: ERepository = { businessAreas: [] }
const FILE = new File(["<model/>"], "repo.iso20022")

beforeEach(() => {
  vi.clearAllMocks()
})

describe("loadRepositoryFile", () => {
  it("parses, then saves, and resolves with the repository", async () => {
    const seen: LoadProgress[] = []
    const loading = loadRepositoryFile(FILE, {
      onProgress: (progress) => seen.push(progress),
    })
    const worker = FakeWorker.last
    expect(worker.requests).toEqual([{ type: "parse", file: FILE }])

    worker.emit({ type: "progress", percent: 40 })
    worker.emit({ type: "parsed" })
    expect(worker.requests.at(-1)).toEqual({ type: "save" })
    worker.emit({ type: "done", repo: REPO })

    await expect(loading).resolves.toBe(REPO)
    expect(seen).toEqual([
      { stage: "parsing", percent: 40 },
      { stage: "saving" },
    ])
    expect(worker.terminated).toBe(true)
  })

  it("rejects with the worker's error message", async () => {
    const loading = loadRepositoryFile(FILE)
    FakeWorker.last.emit({ type: "error", stage: "parse", message: "bad xml" })

    const err = await loading.catch((e: unknown) => e)
    expect(err).toMatchObject({ message: "bad xml" })
    expect(isSaveFailure(err)).toBe(false)
    expect(FakeWorker.last.terminated).toBe(true)
  })

  it("tells a failed save apart from a failed parse", async () => {
    const loading = loadRepositoryFile(FILE)
    FakeWorker.last.emit({ type: "parsed" })
    FakeWorker.last.emit({
      type: "error",
      stage: "save",
      message: "QuotaExceededError",
    })

    const err = await loading.catch((e: unknown) => e)
    expect(err).toMatchObject({ message: "QuotaExceededError" })
    expect(isSaveFailure(err)).toBe(true)
    expect(isLoadCancelled(err)).toBe(false)
  })

  it("counts a worker that dies while saving as a failed save", async () => {
    const loading = loadRepositoryFile(FILE)
    FakeWorker.last.emit({ type: "parsed" })
    FakeWorker.last.onerror?.({ message: "boom" })

    expect(isSaveFailure(await loading.catch((e: unknown) => e))).toBe(true)
  })

  it("rejects when the worker itself fails", async () => {
    const loading = loadRepositoryFile(FILE)
    FakeWorker.last.onerror?.({ message: "boom" })

    await expect(loading).rejects.toThrow("boom")
    expect(FakeWorker.last.terminated).toBe(true)
  })

  it("terminates the worker at once when cancelled while parsing", async () => {
    const controller = new AbortController()
    const loading = loadRepositoryFile(FILE, { signal: controller.signal })
    const worker = FakeWorker.last
    worker.emit({ type: "progress", percent: 40 })

    controller.abort()

    const err = await loading.catch((e: unknown) => e)
    expect(isLoadCancelled(err)).toBe(true)
    expect(worker.terminated).toBe(true)
    // The write was never asked for.
    expect(worker.requests).toEqual([{ type: "parse", file: FILE }])
  })

  it("ignores a cancel once the save has been asked for", async () => {
    const controller = new AbortController()
    const loading = loadRepositoryFile(FILE, { signal: controller.signal })
    const worker = FakeWorker.last
    worker.emit({ type: "parsed" })

    controller.abort()
    expect(worker.terminated).toBe(false)

    worker.emit({ type: "done", repo: REPO })
    await expect(loading).resolves.toBe(REPO)
  })

  it("does not start a worker for an already-aborted signal", async () => {
    const controller = new AbortController()
    controller.abort()
    const err = await loadRepositoryFile(FILE, {
      signal: controller.signal,
    }).catch((e: unknown) => e)

    expect(isLoadCancelled(err)).toBe(true)
  })
})
