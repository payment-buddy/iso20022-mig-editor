// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import type { ERepository } from "@/core/types/types"
import type { ConnectionEvent } from "@/core/storage/db"
import { loadERepository } from "@/core/storage/eRepositoryStore"
import { reloadPage } from "@/lib/reload"
import { App } from "./App"

// The gate is what is under test: which screen the app shows for each state of
// the stored e-Repository, and how upload and update move between them. Every
// screen is a stub that names itself and exposes the callbacks the gate wires.

vi.mock("@/core/storage/eRepositoryStore", () => ({
  loadERepository: vi.fn(),
}))

// The storage layer's connection events, raised by hand: `announce` reaches
// whatever the app subscribed.
const connection = vi.hoisted(() => ({
  listeners: new Set<(event: ConnectionEvent) => void>(),
}))
vi.mock("@/core/storage/db", () => ({
  subscribeConnection: (listener: (event: ConnectionEvent) => void) => {
    connection.listeners.add(listener)
    return () => connection.listeners.delete(listener)
  },
}))
function announce(event: ConnectionEvent) {
  act(() => {
    for (const listener of connection.listeners) listener(event)
  })
}
vi.mock("@/lib/reload", () => ({ reloadPage: vi.fn() }))

vi.mock("@/app/AppShell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => (
    <div data-testid="shell">{children}</div>
  ),
}))
vi.mock("@/features/search/GlobalSearch", () => ({ GlobalSearch: () => null }))
vi.mock("@/app/RecoveryScreen", () => ({
  RecoveryScreen: ({ error }: { error: unknown }) => (
    <p>recovery: {String(error)}</p>
  ),
}))
vi.mock("@/app/ResetScreen", () => ({ ResetScreen: () => <p>reset</p> }))
vi.mock("@/app/RouteView", () => ({
  RouteView: ({
    repo,
    onUpdateRepository,
  }: {
    repo: ERepository
    onUpdateRepository: () => void
  }) => (
    <div>
      <p>ready: {repo.businessAreas[0].code}</p>
      <button onClick={onUpdateRepository}>update</button>
    </div>
  ),
}))
vi.mock("@/features/repository/RepositoryUpload", () => ({
  RepositoryUpload: ({
    onLoaded,
    onCancel,
  }: {
    onLoaded: (repo: ERepository) => void
    onCancel?: () => void
  }) => (
    <div>
      <p>upload</p>
      <button onClick={() => onLoaded(repoOf("camt"))}>finish</button>
      {onCancel && <button onClick={onCancel}>cancel</button>}
    </div>
  ),
}))

function repoOf(code: string): ERepository {
  return {
    businessAreas: [{ name: code, code, definition: "", messages: [] }],
  }
}

const load = vi.mocked(loadERepository)

beforeEach(() => {
  window.history.replaceState(null, "", "#")
})

afterEach(() => {
  cleanup()
  load.mockReset()
  vi.mocked(reloadPage).mockClear()
})

describe("App — the repository gate", () => {
  it("shows a spinner until the stored repository has been read", async () => {
    let settle!: (repo: ERepository | null) => void
    load.mockReturnValue(new Promise((resolve) => (settle = resolve)))
    render(<App />)
    expect(screen.getByText("Loading…")).toBeInTheDocument()

    settle(repoOf("pacs"))
    expect(await screen.findByText("ready: pacs")).toBeInTheDocument()
  })

  it("asks for an upload when nothing is stored, with no way to cancel", async () => {
    load.mockResolvedValue(null)
    render(<App />)
    expect(await screen.findByText("upload")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "cancel" })).toBeNull()
  })

  it("opens the app on the uploaded repository", async () => {
    load.mockResolvedValue(null)
    render(<App />)
    await userEvent.click(await screen.findByRole("button", { name: "finish" }))
    expect(screen.getByText("ready: camt")).toBeInTheDocument()
  })

  it("shows the recovery screen, not the upload, when storage can't be read", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {})
    load.mockRejectedValue(new Error("blocked"))
    render(<App />)
    expect(
      await screen.findByText("recovery: Error: blocked")
    ).toBeInTheDocument()
    expect(screen.queryByText("upload")).toBeNull()
    logged.mockRestore()
  })

  it("keeps the loaded repository while updating, so Cancel restores it", async () => {
    load.mockResolvedValue(repoOf("pacs"))
    render(<App />)
    await userEvent.click(await screen.findByRole("button", { name: "update" }))
    expect(screen.getByText("upload")).toBeInTheDocument()

    await userEvent.click(screen.getByRole("button", { name: "cancel" }))
    expect(screen.getByText("ready: pacs")).toBeInTheDocument()
  })

  it("replaces the repository when an update finishes", async () => {
    load.mockResolvedValue(repoOf("pacs"))
    render(<App />)
    await userEvent.click(await screen.findByRole("button", { name: "update" }))
    await userEvent.click(screen.getByRole("button", { name: "finish" }))
    expect(screen.getByText("ready: camt")).toBeInTheDocument()
  })

  it("serves #reset ahead of the gate, even when storage is broken", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {})
    window.history.replaceState(null, "", "#reset")
    load.mockRejectedValue(new Error("blocked"))
    render(<App />)
    expect(screen.getByText("reset")).toBeInTheDocument()
    // The failed read settles without displacing it.
    await vi.waitFor(() => expect(logged).toHaveBeenCalled())
    expect(screen.getByText("reset")).toBeInTheDocument()
    expect(screen.queryByText(/recovery/)).toBeNull()
    logged.mockRestore()
  })

  it("says what it is waiting for when an older tab blocks the database", async () => {
    let settle!: (repo: ERepository | null) => void
    load.mockReturnValue(new Promise((resolve) => (settle = resolve)))
    render(<App />)

    announce("blocked")
    expect(
      screen.getByRole("heading", { name: "Waiting for another tab" })
    ).toBeInTheDocument()
    // A wait, not a fault: there is nothing to press.
    expect(screen.queryByRole("button")).toBeNull()

    // The other tab closed, so the queued read came through.
    settle(repoOf("pacs"))
    expect(await screen.findByText("ready: pacs")).toBeInTheDocument()
    expect(screen.queryByText("Waiting for another tab")).toBeNull()
  })

  it.each([
    ["upgraded", "This tab is out of date"],
    ["deleted", "Storage was reset in another tab"],
  ] as const)(
    "replaces the app with a reload prompt once storage is %s elsewhere",
    async (event, title) => {
      load.mockResolvedValue(repoOf("pacs"))
      render(<App />)
      expect(await screen.findByText("ready: pacs")).toBeInTheDocument()

      announce(event)
      expect(screen.getByRole("heading", { name: title })).toBeInTheDocument()
      // The screens that would go on trying to save are gone.
      expect(screen.queryByText("ready: pacs")).toBeNull()

      await userEvent.click(screen.getByRole("button", { name: "Reload" }))
      expect(reloadPage).toHaveBeenCalledOnce()
    }
  )

  it("stops listening for connection events when it unmounts", async () => {
    load.mockResolvedValue(null)
    const { unmount } = render(<App />)
    await screen.findByText("upload")
    unmount()
    expect(connection.listeners.size).toBe(0)
  })
})
