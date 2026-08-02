// @vitest-environment jsdom
import "fake-indexeddb/auto"
import "@testing-library/jest-dom/vitest"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import * as db from "@/core/storage/db"
import { ResetScreen } from "./ResetScreen"

vi.mock("@/features/mig/downloadMigs", () => ({
  downloadMigs: vi.fn(),
  loadBackupPathOrderResolver: vi.fn(async () => undefined),
}))
vi.mock("@/lib/reload", () => ({ reloadPage: vi.fn() }))

afterEach(async () => {
  cleanup()
  // Restore before the teardown delete: these tests stub `deleteDatabase` with
  // promises that stall, and the real one has to run here.
  vi.restoreAllMocks()
  vi.clearAllMocks()
  await db.deleteDatabase()
})

/** Click through to the confirmed reset. */
async function confirmReset() {
  await userEvent.click(
    screen.getByRole("button", { name: /reset everything/i })
  )
  const dialog = await screen.findByRole("alertdialog")
  await userEvent.click(
    within(dialog).getByRole("button", { name: /delete everything/i })
  )
}

describe("ResetScreen", () => {
  it("confirms the wipe once the database is actually gone", async () => {
    vi.spyOn(db, "deleteDatabase").mockResolvedValue()
    render(<ResetScreen />)
    await confirmReset()

    expect(
      await screen.findByText(/local storage cleared/i)
    ).toBeInTheDocument()
  })

  it("says it is waiting — not cleared — while another tab blocks the delete", async () => {
    // Stall at `blocked`, the way a second open tab does, then let it through.
    let unblock = () => {}
    vi.spyOn(db, "deleteDatabase").mockImplementation(
      (onBlocked?: () => void) =>
        new Promise<void>((resolve) => {
          onBlocked?.()
          unblock = resolve
        })
    )

    render(<ResetScreen />)
    await confirmReset()

    // The bug this guards: it used to announce success over untouched data.
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /still open in another tab/i
    )
    expect(screen.queryByText(/local storage cleared/i)).not.toBeInTheDocument()

    // The delete is queued and can't be recalled, so leaving must not be
    // offered: navigating away would let the wipe land behind a running app.
    expect(screen.getByRole("button", { name: /cancel/i })).toBeDisabled()
    expect(
      screen.getByRole("button", { name: /waiting for other tabs/i })
    ).toBeDisabled()

    // Closing the other tab finishes the pending delete without a retry.
    unblock()
    await waitFor(() =>
      expect(screen.getByText(/local storage cleared/i)).toBeInTheDocument()
    )
  })

  it("reports a failed reset rather than claiming success", async () => {
    // Reject at call time; a prebuilt rejected promise would sit unhandled.
    vi.spyOn(db, "deleteDatabase").mockImplementation(() =>
      Promise.reject(new Error("nope"))
    )
    vi.spyOn(console, "error").mockImplementation(() => {})
    render(<ResetScreen />)
    await confirmReset()

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /nothing was deleted/i
    )
    expect(screen.queryByText(/local storage cleared/i)).not.toBeInTheDocument()
  })
})
