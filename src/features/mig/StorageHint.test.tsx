// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest"
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { getPersistence, requestPersistence } from "@/core/storage/persistence"
import { StorageHint } from "./StorageHint"

vi.mock("@/core/storage/persistence", () => ({
  getPersistence: vi.fn(),
  requestPersistence: vi.fn(),
}))

const current = vi.mocked(getPersistence)
const request = vi.mocked(requestPersistence)

afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})

const askButton = () => screen.queryByRole("button", { name: "Ask it not to" })

describe("StorageHint", () => {
  it("always offers the backup", async () => {
    current.mockResolvedValue("unknown")
    const onBackUp = vi.fn()
    render(<StorageHint onBackUp={onBackUp} />)

    expect(
      screen.getByText(/MIGs are stored only in this browser/)
    ).toBeInTheDocument()
    await userEvent.click(screen.getByRole("button", { name: "Back up all" }))
    expect(onBackUp).toHaveBeenCalledOnce()
  })

  it("says nothing about eviction where the browser can't be asked", async () => {
    current.mockResolvedValue("unknown")
    render(<StorageHint onBackUp={() => {}} />)
    await vi.waitFor(() => expect(current).toHaveBeenCalled())

    expect(screen.queryByText(/disk space|free space/)).toBeNull()
    expect(askButton()).toBeNull()
  })

  it("says when the browser has agreed to keep the data", async () => {
    current.mockResolvedValue("persisted")
    render(<StorageHint onBackUp={() => {}} />)

    expect(
      await screen.findByText(/agreed not to clear them/)
    ).toBeInTheDocument()
    expect(askButton()).toBeNull()
  })

  it("warns of eviction and asks the browser on request", async () => {
    current.mockResolvedValue("best-effort")
    request.mockResolvedValue("persisted")
    render(<StorageHint onBackUp={() => {}} />)

    expect(
      await screen.findByText(/may also clear them on its own/)
    ).toBeInTheDocument()
    await userEvent.click(askButton()!)

    expect(
      await screen.findByText(/agreed not to clear them/)
    ).toBeInTheDocument()
    expect(askButton()).toBeNull()
  })

  it("reports a refusal instead of offering the same button again", async () => {
    current.mockResolvedValue("best-effort")
    request.mockResolvedValue("best-effort")
    render(<StorageHint onBackUp={() => {}} />)

    await userEvent.click(
      await screen.findByRole("button", { name: "Ask it not to" })
    )
    expect(
      await screen.findByText(/declined to protect them for now/)
    ).toBeInTheDocument()
    expect(askButton()).toBeNull()
  })
})
