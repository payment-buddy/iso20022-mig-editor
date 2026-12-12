// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest"
import { afterEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { requestPersistence } from "@/core/storage/persistence"
import type { ERepository } from "@/core/types/types"
import { RepositoryUpload } from "./RepositoryUpload"
import type { LoadProgress } from "./repositoryLoader"

const loadRepositoryFile = vi.hoisted(() => vi.fn())

// The real module starts a Web Worker; the screen only needs its contract.
vi.mock("./repositoryLoader", () => ({
  loadRepositoryFile,
  isLoadCancelled: (err: unknown) =>
    err instanceof DOMException && err.name === "AbortError",
  isSaveFailure: (err: unknown) =>
    err instanceof Error && err.name === "RepositorySaveError",
}))

vi.mock("@/core/storage/persistence", () => ({
  requestPersistence: vi.fn(async () => "persisted"),
}))

type LoadOptions = {
  onProgress: (progress: LoadProgress) => void
  signal: AbortSignal
}

/** A load that stays in flight until the test settles it or aborts it. */
function pendingLoad() {
  let options!: LoadOptions
  loadRepositoryFile.mockImplementation(
    (_file: File, given: LoadOptions) =>
      new Promise<ERepository>((_resolve, reject) => {
        options = given
        given.signal.addEventListener("abort", () =>
          reject(new DOMException("cancelled", "AbortError"))
        )
      })
  )
  return {
    progress: (progress: LoadProgress) =>
      act(() => options.onProgress(progress)),
  }
}

const REPO: ERepository = { businessAreas: [] }

function makeFile(name: string): File {
  return new File(["<model/>"], name, { type: "application/xml" })
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("RepositoryUpload", () => {
  it("loads a valid file and reports the repository", async () => {
    loadRepositoryFile.mockResolvedValue(REPO)
    const onLoaded = vi.fn()
    render(<RepositoryUpload onLoaded={onLoaded} />)

    const input = screen.getByLabelText<HTMLInputElement>("e-Repository file")
    await userEvent.upload(input, makeFile("repo.iso20022"))

    await waitFor(() => expect(onLoaded).toHaveBeenCalledWith(REPO))
    expect(loadRepositoryFile).toHaveBeenCalledOnce()
  })

  it("asks the browser to keep the data once a repository is stored", async () => {
    loadRepositoryFile.mockResolvedValue(REPO)
    const onLoaded = vi.fn()
    render(<RepositoryUpload onLoaded={onLoaded} />)
    expect(requestPersistence).not.toHaveBeenCalled()

    await userEvent.upload(
      screen.getByLabelText("e-Repository file"),
      makeFile("repo.iso20022")
    )
    await waitFor(() => expect(onLoaded).toHaveBeenCalled())
    expect(requestPersistence).toHaveBeenCalledOnce()
  })

  it("doesn't ask when nothing was stored", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    loadRepositoryFile.mockRejectedValue(new Error("not a repository"))
    render(<RepositoryUpload onLoaded={vi.fn()} />)

    await userEvent.upload(
      screen.getByLabelText("e-Repository file"),
      makeFile("repo.iso20022")
    )
    await screen.findByRole("alert")
    expect(requestPersistence).not.toHaveBeenCalled()
    vi.mocked(console.error).mockRestore()
  })

  it("shows the parse percentage, then an indeterminate save", async () => {
    const load = pendingLoad()
    render(<RepositoryUpload onLoaded={vi.fn()} />)
    await userEvent.upload(
      screen.getByLabelText("e-Repository file"),
      makeFile("repo.iso20022")
    )

    load.progress({ stage: "parsing", percent: 42 })
    expect(screen.getByRole("progressbar")).toHaveAttribute(
      "aria-valuenow",
      "42"
    )
    expect(screen.getByRole("status")).toHaveTextContent(/parsing/i)

    load.progress({ stage: "saving" })
    expect(screen.getByRole("progressbar")).not.toHaveAttribute("aria-valuenow")
    expect(screen.getByRole("status")).toHaveTextContent(/saving/i)
    // The write can't be taken back, so neither can the load.
    expect(screen.getByRole("button", { name: /stop/i })).toBeDisabled()
  })

  it("stops a load in flight and returns to the picker", async () => {
    pendingLoad()
    const onLoaded = vi.fn()
    render(<RepositoryUpload onLoaded={onLoaded} />)
    await userEvent.upload(
      screen.getByLabelText("e-Repository file"),
      makeFile("repo.iso20022")
    )

    await userEvent.click(screen.getByRole("button", { name: /stop/i }))

    expect(
      await screen.findByRole("button", { name: /choose file/i })
    ).toBeInTheDocument()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    expect(onLoaded).not.toHaveBeenCalled()
  })

  it("rejects files with the wrong extension before parsing", async () => {
    const onLoaded = vi.fn()
    render(<RepositoryUpload onLoaded={onLoaded} />)

    // applyAccept: false mirrors drag-and-drop, which bypasses the accept filter
    await userEvent.upload(
      screen.getByLabelText("e-Repository file"),
      makeFile("notes.txt"),
      {
        applyAccept: false,
      }
    )

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /not a .iso20022 or .zip file/i
    )
    expect(loadRepositoryFile).not.toHaveBeenCalled()
    expect(onLoaded).not.toHaveBeenCalled()
  })

  it("surfaces a parse failure as an error and does not report success", async () => {
    loadRepositoryFile.mockRejectedValue(new Error("bad xml"))
    const onLoaded = vi.fn()
    render(<RepositoryUpload onLoaded={onLoaded} />)

    await userEvent.upload(
      screen.getByLabelText("e-Repository file"),
      makeFile("repo.zip")
    )

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not parse the file: bad xml"
    )
    expect(onLoaded).not.toHaveBeenCalled()
  })

  it("says so when the file was fine but storing it failed", async () => {
    const failure = new Error("QuotaExceededError")
    failure.name = "RepositorySaveError"
    loadRepositoryFile.mockRejectedValue(failure)
    const onLoaded = vi.fn()
    render(<RepositoryUpload onLoaded={onLoaded} />)

    await userEvent.upload(
      screen.getByLabelText("e-Repository file"),
      makeFile("repo.zip")
    )

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent(/could not be saved in this browser/i)
    expect(alert).toHaveTextContent("QuotaExceededError")
    expect(alert).not.toHaveTextContent(/could not parse/i)
    expect(onLoaded).not.toHaveBeenCalled()
  })

  it("shows a Cancel affordance only in re-upload mode", async () => {
    const { rerender } = render(<RepositoryUpload onLoaded={vi.fn()} />)
    expect(
      screen.queryByRole("button", { name: /cancel/i })
    ).not.toBeInTheDocument()

    const onCancel = vi.fn()
    rerender(<RepositoryUpload onLoaded={vi.fn()} onCancel={onCancel} />)
    await userEvent.click(screen.getByRole("button", { name: /cancel/i }))
    expect(onCancel).toHaveBeenCalledOnce()
  })
})
