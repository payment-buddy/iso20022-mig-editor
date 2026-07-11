// @vitest-environment jsdom
import "fake-indexeddb/auto"
import "@testing-library/jest-dom/vitest"
import { afterEach, describe, expect, it } from "vitest"
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { Toaster } from "@/components/ui/toast"
import { deleteDatabase } from "@/core/storage/db"
import { loadMig, saveMig } from "@/core/storage/migStore"
import { loadTrash, trashMig } from "@/core/storage/trashStore"
import type { MessageImplementationGuide } from "@/core/types/types"
import { MigTrash } from "./MigTrash"

const mig = (name: string, version = "1.0"): MessageImplementationGuide => ({
  // Deliberately not the `name:version` key, so a lookup can't pass by accident.
  id: `id-${name}-${version}`,
  name,
  version,
  messageIdentifier: "pacs.008.001.08",
  elementOverrides: {},
})

/** Seed storage with trashed MIGs (deterministic deletedAt order). */
async function seedTrashed(...names: string[]) {
  let t = 1000
  for (const n of names) {
    await saveMig(mig(n))
    await trashMig(mig(n).id, t++)
  }
}

/**
 * Mount the way the app does — under the shell's `Toaster` — so the toast a
 * restore raises actually renders. Without a provider `toast.add` is a silent
 * no-op, which would hide the undo affordance from every assertion here.
 */
function renderTrash() {
  render(
    <Toaster>
      <MigTrash />
    </Toaster>
  )
}

const rowFor = (name: string) =>
  screen.getByText(name).closest("tr") as HTMLTableRowElement

afterEach(async () => {
  cleanup()
  await deleteDatabase()
})

describe("MigTrash", () => {
  it("shows an empty state when the trash is empty", async () => {
    renderTrash()
    expect(await screen.findByText(/trash is empty/i)).toBeInTheDocument()
  })

  it("lists trashed MIGs", async () => {
    await seedTrashed("A", "B")
    renderTrash()
    expect(await screen.findByText("A")).toBeInTheDocument()
    expect(screen.getByText("B")).toBeInTheDocument()
  })

  it("restores a MIG back to the active store", async () => {
    await seedTrashed("A")
    renderTrash()
    await screen.findByText("A")

    await userEvent.click(
      within(rowFor("A")).getByRole("button", { name: /restore/i })
    )

    await waitFor(() => expect(screen.queryByText("A")).not.toBeInTheDocument())
    expect((await loadMig("id-A-1.0"))?.name).toBe("A")
    expect(await loadTrash()).toEqual([])
  })

  it("toasts a restore by name, and Undo puts it back in the trash", async () => {
    const user = userEvent.setup()
    await seedTrashed("A")
    renderTrash()
    await screen.findByText("A")

    await user.click(
      within(rowFor("A")).getByRole("button", { name: /restore/i })
    )

    // The restored MIG lands on a screen you aren't looking at, so the toast
    // says both what it was and where it went.
    expect(
      await screen.findByText("Restored A 1.0 to the home list")
    ).toBeInTheDocument()
    await waitFor(async () => expect(await loadTrash()).toEqual([]))

    await user.click(screen.getByRole("button", { name: "Undo" }))

    // Back in the trash, and off the active store again.
    expect(await screen.findByText("A")).toBeInTheDocument()
    await waitFor(async () =>
      expect((await loadTrash()).map((t) => t.mig.name)).toEqual(["A"])
    )
    expect(await loadMig("id-A-1.0")).toBeNull()
    // Undo dismisses its own toast, so it can't be replayed.
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull()
  })

  it("Undo keeps the original deletion time, not the moment of the undo", async () => {
    const user = userEvent.setup()
    await seedTrashed("A", "B") // deletedAt 1000, 1001 — newest first, so B, A
    renderTrash()
    await screen.findByText("A")

    await user.click(
      within(rowFor("A")).getByRole("button", { name: /restore/i })
    )
    await screen.findByText("Restored A 1.0 to the home list")
    await user.click(screen.getByRole("button", { name: "Undo" }))

    // Re-stamping it "now" would file it at the top of a table ordered by
    // deletion time; undo has to leave the trash exactly as it was.
    await waitFor(async () =>
      expect((await loadTrash()).map((t) => [t.mig.name, t.deletedAt])).toEqual(
        [
          ["B", 1001],
          ["A", 1000],
        ]
      )
    )
  })

  it("offers no Undo when the restore displaced a MIG it can't bring back", async () => {
    const user = userEvent.setup()
    await seedTrashed("A")
    // A new MIG has taken the trashed one's name:version, so restoring deletes
    // it (and its history) for good — an Undo could only half-reverse that.
    await saveMig({ ...mig("A"), id: "id-A-replacement" })
    renderTrash()
    await screen.findByText("A")

    await user.click(
      within(rowFor("A")).getByRole("button", { name: /restore/i })
    )

    // Says what it cost, and offers nothing it can't honour.
    expect(
      await screen.findByText(/replaced the MIG that held A:1\.0/i)
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull()
    await waitFor(async () =>
      expect((await loadMig("id-A-1.0"))?.name).toBe("A")
    )
    expect(await loadMig("id-A-replacement")).toBeNull()
  })

  it("permanently deletes one MIG after confirming", async () => {
    await seedTrashed("A", "B")
    renderTrash()
    await screen.findByText("A")

    const purge = within(rowFor("A")).getByRole("button", {
      name: /delete a 1\.0 permanently/i,
    })
    await userEvent.click(purge)
    const dialog = await screen.findByRole("alertdialog")
    await userEvent.click(
      within(dialog).getByRole("button", { name: /delete permanently/i })
    )

    await waitFor(() => expect(screen.queryByText("A")).not.toBeInTheDocument())
    expect((await loadTrash()).map((t) => t.mig.name)).toEqual(["B"])
  })

  it("empties the whole trash after confirming", async () => {
    await seedTrashed("A", "B")
    renderTrash()
    await screen.findByText("A")

    await userEvent.click(screen.getByRole("button", { name: /empty trash/i }))
    const dialog = await screen.findByRole("alertdialog")
    await userEvent.click(
      within(dialog).getByRole("button", { name: /delete permanently/i })
    )

    await waitFor(() => expect(screen.queryByText("A")).not.toBeInTheDocument())
    expect(await loadTrash()).toEqual([])
  })
})
