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
import { Toaster } from "@/components/ui/toast"
import { deleteDatabase } from "@/core/storage/db"
import { loadAllMigs, loadMigByKey, saveMig } from "@/core/storage/migStore"
import { appendRevisions } from "@/core/storage/revisionStore"
import { loadTrash, trashMig } from "@/core/storage/trashStore"
import { formatLocalDateTime } from "@/lib/datetime"
import type {
  ERepository,
  MessageImplementationGuide,
} from "@/core/types/types"
import { MigHome } from "./MigHome"
import { takePendingMerge } from "./pendingMerge"
import { downloadMigs, downloadMigsExcel } from "./downloadMigs"

// The download side-effects are exercised separately; here we assert the export
// affordances wire to them (and avoid jsdom's missing URL.createObjectURL).
vi.mock("./downloadMigs", () => ({
  downloadMigs: vi.fn(),
  downloadMigsExcel: vi.fn(),
}))

// An empty repository is enough: the message resolver is only invoked inside the
// (mocked) download, so it never runs here.
const REPO: ERepository = { businessAreas: [] }

function migYaml(
  name: string,
  version: string,
  description?: string,
  messageIdentifier = "pacs.008.001.08"
): string {
  return (
    `name: ${name}\nversion: '${version}'\nmessageIdentifier: ${messageIdentifier}\n` +
    `elementOverrides: {}\n` +
    (description ? `description: ${description}\n` : "")
  )
}

function migFile(
  name: string,
  version: string,
  description?: string,
  messageIdentifier?: string
): File {
  return new File(
    [migYaml(name, version, description, messageIdentifier)],
    `${name}.yaml`,
    {
      type: "text/yaml",
    }
  )
}

/** A single file holding several MIGs as a multi-document YAML stream. */
function migStreamFile(entries: [string, string, string?][]): File {
  const yaml = entries.map((e) => "---\n" + migYaml(...e)).join("")
  return new File([yaml], "batch.yaml", { type: "text/yaml" })
}

function migObj(
  name: string,
  version: string,
  messageIdentifier = "pacs.008.001.08"
): MessageImplementationGuide {
  return {
    id: `${name}:${version}`,
    name,
    version,
    messageIdentifier,
    elementOverrides: {},
  }
}

/**
 * Mount the way the app does — under the shell's `Toaster` — so the toast a
 * delete raises actually renders. Without a provider `toast.add` is a silent
 * no-op, which would hide the undo affordance from every assertion here.
 */
function renderHome() {
  render(
    <Toaster>
      <MigHome repo={REPO} />
    </Toaster>
  )
}

/** Seed storage, then mount and wait for the rows to load. */
async function renderWith(...migs: MessageImplementationGuide[]) {
  await Promise.all(migs.map(saveMig))
  renderHome()
  await screen.findByRole("grid")
}

function rowFor(name: string): HTMLTableRowElement {
  return screen.getByRole("link", { name }).closest("tr") as HTMLTableRowElement
}

/** Press Delete on the toolbar and confirm in the dialog. */
async function deleteSelection(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Delete" }))
  const dialog = screen.getByRole("alertdialog")
  await user.click(within(dialog).getByRole("button", { name: "Delete" }))
}

afterEach(async () => {
  cleanup()
  window.location.hash = ""
  await deleteDatabase()
})

describe("MigHome", () => {
  it("shows an empty state before any MIG is uploaded", async () => {
    renderHome()
    expect(await screen.findByText(/no migs yet/i)).toBeInTheDocument()
  })

  it("offers both ways out of the empty state", async () => {
    renderHome()
    const empty = (await screen.findByText(/no migs yet/i)).closest(
      "[data-slot=empty]"
    ) as HTMLElement
    // The header's copies are hidden while the empty state offers them.
    expect(screen.getAllByRole("button", { name: /new mig/i })).toHaveLength(1)
    expect(screen.getAllByRole("button", { name: /upload mig/i })).toHaveLength(
      1
    )
    // Opens the same hidden input the header's Upload MIG button does.
    const input = screen.getByLabelText("MIG YAML file")
    const open = vi.spyOn(input, "click")
    await userEvent.click(
      within(empty).getByRole("button", { name: /upload mig/i })
    )
    expect(open).toHaveBeenCalled()
    // …and the same dialog the header's New MIG button does.
    await userEvent.click(
      within(empty).getByRole("button", { name: /new mig/i })
    )
    expect(
      screen.getByRole("dialog", { name: /new message implementation guide/i })
    ).toBeInTheDocument()
  })

  it("creates a MIG from the list by picking its message", async () => {
    const repo: ERepository = {
      businessAreas: [
        {
          name: "Payments Clearing",
          code: "pacs",
          definition: "",
          messages: [
            {
              name: "CreditTransferV10",
              identifier: "pacs.008.001.10",
              shortCode: "pacs.008",
              rootElement: {} as never,
            },
          ],
        },
      ],
    }
    await saveMig(migObj("A", "1.0"))
    render(
      <Toaster>
        <MigHome repo={repo} />
      </Toaster>
    )
    await screen.findByRole("grid")
    const user = userEvent.setup()

    await user.click(screen.getByRole("button", { name: /new mig/i }))
    await user.click(screen.getByRole("option", { name: /pacs\.008\.001\.10/ }))
    await user.click(screen.getByRole("button", { name: "Create" }))

    await waitFor(() =>
      expect(window.location.hash).toBe("#mig/MIG-pacs.008%3A1.0-DRAFT")
    )
    expect(await loadMigByKey("MIG-pacs.008:1.0-DRAFT")).toMatchObject({
      messageIdentifier: "pacs.008.001.10",
    })
  })

  it("uploads a single new MIG, persists it, and opens its editor", async () => {
    renderHome()
    await userEvent.upload(
      screen.getByLabelText("MIG YAML file"),
      migFile("EPC", "1.0")
    )

    // A single clean import lands straight in the editor.
    await waitFor(() => expect(window.location.hash).toBe("#mig/EPC%3A1.0"))
    expect(await loadMigByKey("EPC:1.0")).not.toBeNull()
  })

  it("shows a Last modified time per MIG, dashing those with none", async () => {
    await appendRevisions("EPC:1.0", [
      {
        id: "r0",
        at: 1_700_000_000_000,
        mig: migObj("EPC", "1.0"),
        summary: "Initial",
      },
    ])
    await renderWith(migObj("EPC", "1.0"), migObj("CSM", "2.0"))

    // The timestamp is plain text (not a link); MIGs without history show a dash.
    expect(
      screen.getByText(formatLocalDateTime(1_700_000_000_000))
    ).toBeInTheDocument()
    expect(screen.getByText("—")).toBeInTheDocument()
  })

  it("sorts rows by a column header, flipping direction on re-click", async () => {
    const user = userEvent.setup()
    await renderWith(
      migObj("Bravo", "1.0"),
      migObj("Alpha", "2.0"),
      migObj("Charlie", "1.5")
    )
    const names = () =>
      within(screen.getByRole("grid"))
        .getAllByRole("link")
        .map((l) => l.textContent)

    // Default: by name, ascending.
    expect(names()).toEqual(["Alpha", "Bravo", "Charlie"])

    // By Version ascending (1.0, 1.5, 2.0), then descending on re-click.
    await user.click(screen.getByRole("button", { name: /sort by version/i }))
    expect(names()).toEqual(["Bravo", "Charlie", "Alpha"])
    await user.click(screen.getByRole("button", { name: /sort by version/i }))
    expect(names()).toEqual(["Alpha", "Charlie", "Bravo"])
  })

  it("uploads several MIGs from one multi-document file", async () => {
    renderHome()
    await userEvent.upload(
      screen.getByLabelText("MIG YAML file"),
      migStreamFile([
        ["A", "1"],
        ["B", "1"],
      ])
    )

    expect(await screen.findByRole("link", { name: "A" })).toBeInTheDocument()
    expect(await screen.findByRole("link", { name: "B" })).toBeInTheDocument()
  })

  it("rejects a malformed upload and surfaces a readable error", async () => {
    const user = userEvent.setup()
    renderHome()
    // Missing messageIdentifier → the schema rejects it.
    const bad = new File(
      ["name: Oops\nversion: '1'\nelementOverrides: {}\n"],
      "bad.yaml",
      {
        type: "text/yaml",
      }
    )
    await user.upload(screen.getByLabelText("MIG YAML file"), bad)

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent(/couldn.t be imported/i)
    expect(alert).toHaveTextContent(/bad\.yaml.*messageIdentifier/i)
    expect(screen.queryByRole("link", { name: "Oops" })).not.toBeInTheDocument()

    // Dismissible.
    await user.click(
      within(alert).getByRole("button", { name: /dismiss import errors/i })
    )
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })

  it("refuses a name:version that occurs twice in one upload", async () => {
    renderHome()
    await userEvent.upload(
      screen.getByLabelText("MIG YAML file"),
      migStreamFile([
        ["A", "1", "first"],
        ["B", "1"],
        ["A", "1", "second"],
      ])
    )

    // Neither copy is stored — there is no telling which was meant — and the
    // rest of the file still comes in.
    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent(/batch\.yaml: "A:1" appears 2 times/)
    expect(await screen.findByRole("link", { name: "B" })).toBeInTheDocument()
    expect(screen.queryByRole("link", { name: "A" })).not.toBeInTheDocument()
    expect((await loadAllMigs()).map((m) => m.name)).toEqual(["B"])
  })

  it("refuses a MIG that adds a rule under a standard rule's name", async () => {
    const element = {
      id: "Doc",
      name: "Doc",
      xmlTag: "Doc",
      isAttribute: false,
      definition: "",
      minOccurs: 1,
      maxOccurs: 1,
      typeId: "",
      type: "",
      baseType: null,
      minInclusive: null,
      maxInclusive: null,
      totalDigits: null,
      fractionDigits: null,
      length: null,
      minLength: null,
      maxLength: null,
      pattern: null,
      baseValue: null,
      codes: [],
      constraints: [{ name: "R1", definition: "std" }],
      examples: [],
      elements: [],
    }
    const repo: ERepository = {
      businessAreas: [
        {
          name: "Payments Clearing",
          code: "pacs",
          definition: "",
          messages: [
            {
              name: "CreditTransferV08",
              shortCode: "pacs.008",
              identifier: "pacs.008.001.08",
              rootElement: element,
            },
          ],
        },
      ],
    }
    render(
      <Toaster>
        <MigHome repo={repo} />
      </Toaster>
    )
    const clashing =
      "---\nname: A\nversion: '1'\nmessageIdentifier: pacs.008.001.08\n" +
      "elementOverrides:\n  /Doc:\n    additionalConstraints:\n" +
      "      R1:\n        definition: mine\n"
    await userEvent.upload(
      screen.getByLabelText("MIG YAML file"),
      new File([clashing + "---\n" + migYaml("B", "1")], "batch.yaml", {
        type: "text/yaml",
      })
    )

    // Stored, the two R1s could not be told apart; the rest still comes in.
    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent(
      /batch\.yaml: "A:1" adds a rule named "R1" at \/Doc/
    )
    expect(await screen.findByRole("link", { name: "B" })).toBeInTheDocument()
    expect((await loadAllMigs()).map((m) => m.name)).toEqual(["B"])
  })

  it("Upload as new keeps a child under the parent it was uploaded with", async () => {
    const user = userEvent.setup()
    await renderWith(migObj("P", "1"))
    const yaml =
      "---\n" +
      migYaml("P", "1", "incoming") +
      "---\n" +
      migYaml("C", "1") +
      "parentMIG: P:1\n"
    await user.upload(
      screen.getByLabelText("MIG YAML file"),
      new File([yaml], "batch.yaml", { type: "text/yaml" })
    )
    const dialog = await screen.findByRole("alertdialog")
    await user.click(within(dialog).getByRole("button", { name: /as new/i }))

    await screen.findByRole("link", { name: "C" })
    const stored = await loadAllMigs()
    const copy = stored.find((m) => m.description === "incoming")!
    expect(copy.id).not.toBe("P:1") // a fresh identity beside the stored P
    expect(stored.find((m) => m.name === "C")?.parent).toEqual({
      kind: "id",
      id: copy.id,
    })
  })

  it("prompts to resolve a duplicate import", async () => {
    await renderWith(migObj("EPC", "1.0"))
    await userEvent.upload(
      screen.getByLabelText("MIG YAML file"),
      migFile("EPC", "1.0")
    )

    const dialog = await screen.findByRole("alertdialog")
    expect(within(dialog).getByText(/already exists/i)).toBeInTheDocument()
    expect(within(dialog).getByText("EPC 1.0")).toBeInTheDocument()
  })

  it("Overwrite replaces the stored MIG with the incoming one", async () => {
    await renderWith(migObj("EPC", "1.0")) // no description
    await userEvent.upload(
      screen.getByLabelText("MIG YAML file"),
      migFile("EPC", "1.0", "updated")
    )

    await userEvent.click(
      await screen.findByRole("button", { name: /overwrite/i })
    )
    await waitFor(async () =>
      expect((await loadMigByKey("EPC:1.0"))?.description).toBe("updated")
    )
    // A single uploaded MIG opens even when it replaced a stored one.
    await waitFor(() => expect(window.location.hash).toBe("#mig/EPC%3A1.0"))
  })

  it("Skip keeps the stored duplicate and imports only the new ones", async () => {
    await renderWith(migObj("EPC", "1.0"))
    await userEvent.upload(
      screen.getByLabelText("MIG YAML file"),
      migStreamFile([
        ["EPC", "1.0", "updated"],
        ["NEW", "1.0"],
      ])
    )

    await userEvent.click(
      await screen.findByRole("button", { name: /^skip existing$/i })
    )

    // The new one lands; the existing duplicate is untouched.
    expect(await screen.findByRole("link", { name: "NEW" })).toBeInTheDocument()
    await waitFor(async () =>
      expect((await loadMigByKey("EPC:1.0"))?.description).toBeUndefined()
    )
  })

  it("Skip on a lone duplicate imports nothing and stays on the list", async () => {
    await renderWith(migObj("EPC", "1.0"))
    await userEvent.upload(
      screen.getByLabelText("MIG YAML file"),
      migFile("EPC", "1.0", "updated")
    )

    await userEvent.click(
      await screen.findByRole("button", { name: /^skip existing$/i })
    )

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(window.location.hash).toBe("")
    expect((await loadMigByKey("EPC:1.0"))?.description).toBeUndefined()
  })

  it("Upload as new keeps the original and adds a version-bumped copy", async () => {
    await renderWith(migObj("EPC", "1.0"))
    await userEvent.upload(
      screen.getByLabelText("MIG YAML file"),
      migFile("EPC", "1.0", "updated")
    )

    await userEvent.click(
      await screen.findByRole("button", { name: /upload as new/i })
    )

    // Both survive: the untouched original and the re-versioned import, which —
    // a single uploaded MIG — opens in its editor under its new key.
    const bumped = await waitFor(async () => {
      const found = (await loadAllMigs()).find((m) =>
        m.version.startsWith("1.0-")
      )
      expect(found).toBeDefined()
      return found!
    })
    expect(bumped.description).toBe("updated")
    expect((await loadMigByKey("EPC:1.0"))?.description).toBeUndefined()
    await waitFor(() =>
      expect(window.location.hash).toBe(
        `#mig/${encodeURIComponent(`EPC:${bumped.version}`)}`
      )
    )
  })

  it("Cancel aborts the import, changing nothing", async () => {
    await renderWith(migObj("EPC", "1.0"))
    await userEvent.upload(
      screen.getByLabelText("MIG YAML file"),
      migFile("EPC", "1.0", "updated")
    )

    await userEvent.click(
      await screen.findByRole("button", { name: /cancel/i })
    )
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
    expect((await loadMigByKey("EPC:1.0"))?.description).toBeUndefined()
    expect(await loadAllMigs()).toHaveLength(1)
  })

  it("select-all toggles every row", async () => {
    await renderWith(migObj("A", "1"), migObj("B", "1"))
    await userEvent.click(screen.getByLabelText("Select all"))

    expect(screen.getByText("2 selected")).toBeInTheDocument()
    expect(rowFor("A")).toHaveAttribute("aria-selected", "true")
    expect(rowFor("B")).toHaveAttribute("aria-selected", "true")
  })

  it("Excel exports the selected MIGs (disabled with none selected)", async () => {
    const user = userEvent.setup()
    vi.mocked(downloadMigsExcel).mockClear()
    await renderWith(migObj("A", "1"), migObj("B", "1"))

    const excel = screen.getByRole("button", { name: /excel/i })
    expect(excel).toBeDisabled()

    await user.click(within(rowFor("A")).getByRole("checkbox"))
    expect(excel).toBeEnabled()
    await user.click(excel)

    expect(downloadMigsExcel).toHaveBeenCalledTimes(1)
    const [migs, allMigs] = vi.mocked(downloadMigsExcel).mock.calls[0]
    expect(migs.map((m) => m.name)).toEqual(["A"])
    expect(allMigs).toHaveLength(2)
  })

  it("Space toggles the focused row; Ctrl+A selects all", async () => {
    const user = userEvent.setup()
    await renderWith(migObj("A", "1"), migObj("B", "1"))

    rowFor("A").focus()
    await user.keyboard(" ")
    expect(rowFor("A")).toHaveAttribute("aria-selected", "true")
    expect(rowFor("B")).toHaveAttribute("aria-selected", "false")

    await user.keyboard("{Control>}a{/Control}")
    expect(screen.getByText("2 selected")).toBeInTheDocument()
  })

  it("Shift+ArrowDown extends a selection range", async () => {
    const user = userEvent.setup()
    await renderWith(migObj("A", "1"), migObj("B", "1"), migObj("C", "1"))

    rowFor("A").focus()
    await user.keyboard("{Shift>}{ArrowDown}{ArrowDown}{/Shift}")
    expect(screen.getByText("3 selected")).toBeInTheDocument()
  })

  it("Enter on a row navigates to its editor route", async () => {
    const user = userEvent.setup()
    await renderWith(migObj("A", "1"))

    rowFor("A").focus()
    await user.keyboard("{Enter}")
    expect(window.location.hash).toBe("#mig/A%3A1")
  })

  it("Compare is enabled only with exactly two same-family MIGs selected", async () => {
    await renderWith(migObj("A", "1"), migObj("B", "1"), migObj("C", "1"))
    const compare = () => screen.getByRole("button", { name: /compare/i })

    expect(compare()).toBeDisabled()
    await userEvent.click(within(rowFor("A")).getByRole("checkbox"))
    expect(compare()).toBeDisabled()
    await userEvent.click(within(rowFor("B")).getByRole("checkbox"))
    expect(compare()).toBeEnabled() // A, B both pacs.008
    await userEvent.click(within(rowFor("C")).getByRole("checkbox"))
    expect(compare()).toBeDisabled() // three selected
  })

  it("Compare stays disabled for two MIGs of different message families", async () => {
    await renderWith(
      migObj("A", "1", "pacs.008.001.08"),
      migObj("B", "1", "pacs.009.001.08")
    )
    const compare = () => screen.getByRole("button", { name: /compare/i })

    await userEvent.click(within(rowFor("A")).getByRole("checkbox"))
    await userEvent.click(within(rowFor("B")).getByRole("checkbox"))
    expect(screen.getByText("2 selected")).toBeInTheDocument()
    expect(compare()).toBeDisabled()
  })

  it("Compare is enabled for two versions of the same family", async () => {
    await renderWith(
      migObj("A", "1", "pacs.008.001.08"),
      migObj("B", "1", "pacs.008.001.09")
    )
    const compare = () => screen.getByRole("button", { name: /compare/i })

    await userEvent.click(within(rowFor("A")).getByRole("checkbox"))
    await userEvent.click(within(rowFor("B")).getByRole("checkbox"))
    expect(compare()).toBeEnabled()
  })

  it("offers Merge for a single same-family duplicate and hands it to the merge screen", async () => {
    await renderWith(migObj("EPC", "1.0"))
    await userEvent.upload(
      screen.getByLabelText("MIG YAML file"),
      migFile("EPC", "1.0", "updated")
    )

    const dialog = await screen.findByRole("alertdialog")
    await userEvent.click(
      within(dialog).getByRole("button", { name: /merge/i })
    )

    // Routes to the merge screen and hands the parsed incoming over.
    expect(window.location.hash).toBe("#merge/EPC%3A1.0")
    expect(takePendingMerge("EPC:1.0")?.description).toBe("updated")
  })

  it("does not offer Merge when the duplicate is a different message family", async () => {
    await renderWith(migObj("EPC", "1.0", "pacs.008.001.08"))
    await userEvent.upload(
      screen.getByLabelText("MIG YAML file"),
      migFile("EPC", "1.0", "updated", "pacs.009.001.08")
    )

    const dialog = await screen.findByRole("alertdialog")
    expect(
      within(dialog).queryByRole("button", { name: /merge/i })
    ).not.toBeInTheDocument()
  })

  it("does not offer Merge when several MIGs collide", async () => {
    await renderWith(migObj("A", "1"), migObj("B", "1"))
    await userEvent.upload(
      screen.getByLabelText("MIG YAML file"),
      migStreamFile([
        ["A", "1", "x"],
        ["B", "1", "y"],
      ])
    )

    const dialog = await screen.findByRole("alertdialog")
    expect(
      within(dialog).queryByRole("button", { name: /merge/i })
    ).not.toBeInTheDocument()
  })

  it("backs up all stored MIGs from the local-only footer", async () => {
    vi.mocked(downloadMigs).mockClear()
    await renderWith(migObj("A", "1"), migObj("B", "1"))

    await userEvent.click(screen.getByRole("button", { name: /back up all/i }))

    expect(downloadMigs).toHaveBeenCalledTimes(1)
    expect(vi.mocked(downloadMigs).mock.calls[0][0]).toHaveLength(2)
  })

  it("moves the selection to the trash after confirming (and bumps the Trash count)", async () => {
    const user = userEvent.setup()
    await renderWith(migObj("A", "1"), migObj("B", "1"))
    await user.click(within(rowFor("A")).getByRole("checkbox"))
    await deleteSelection(user)

    // A leaves the list (B stays), and lands in the trash.
    await waitFor(() =>
      expect(screen.queryByRole("link", { name: "A" })).not.toBeInTheDocument()
    )
    expect(screen.getByRole("link", { name: "B" })).toBeInTheDocument()
    expect((await loadTrash()).map((t) => t.mig.name)).toEqual(["A"])
    // The header Trash link shows the count.
    expect(
      await screen.findByRole("link", { name: /trash \(1\)/i })
    ).toBeInTheDocument()
  })

  it("toasts the deleted MIG by name, and Undo restores it", async () => {
    const user = userEvent.setup()
    await renderWith(migObj("A", "1"), migObj("B", "1"))
    await user.click(within(rowFor("A")).getByRole("checkbox"))
    await deleteSelection(user)

    // The toast names what went to the Trash, rather than just saying "deleted".
    expect(
      await screen.findByText("Moved A 1 to the Trash")
    ).toBeInTheDocument()
    // Gone from the list first, so the assertions after Undo can't pass on a
    // row that simply never went away.
    await waitFor(() =>
      expect(screen.queryByRole("link", { name: "A" })).toBeNull()
    )

    await user.click(screen.getByRole("button", { name: "Undo" }))

    // A is back on the list and out of the trash; B was never touched.
    expect(await screen.findByRole("link", { name: "A" })).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "B" })).toBeInTheDocument()
    await waitFor(async () => expect(await loadTrash()).toHaveLength(0))
    // Undo dismisses its own toast, so it can't be replayed.
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull()
  })

  it("Undo restores every MIG of a multiple deletion", async () => {
    const user = userEvent.setup()
    await renderWith(migObj("A", "1"), migObj("B", "1"), migObj("C", "1"))
    await user.click(within(rowFor("A")).getByRole("checkbox"))
    await user.click(within(rowFor("B")).getByRole("checkbox"))
    await deleteSelection(user)

    // Counted in the title, named in full in the description.
    expect(
      await screen.findByText("Moved 2 MIGs to the Trash")
    ).toBeInTheDocument()
    expect(screen.getByText("A 1, B 1")).toBeInTheDocument()
    await waitFor(async () => expect(await loadTrash()).toHaveLength(2))
    await waitFor(() =>
      expect(screen.queryByRole("link", { name: "A" })).toBeNull()
    )
    expect(screen.queryByRole("link", { name: "B" })).toBeNull()

    await user.click(screen.getByRole("button", { name: "Undo" }))

    await waitFor(async () => expect(await loadTrash()).toHaveLength(0))
    expect(await screen.findByRole("link", { name: "A" })).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "B" })).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "C" })).toBeInTheDocument()
  })

  it("reports only the MIGs it actually trashed, not stale selected ones", async () => {
    const user = userEvent.setup()
    await renderWith(migObj("A", "1"), migObj("B", "1"))
    await user.click(within(rowFor("A")).getByRole("checkbox"))
    await user.click(within(rowFor("B")).getByRole("checkbox"))

    // Another tab trashes A out from under the selection. Do the write, then
    // announce it the way another tab would — a BroadcastChannel never echoes to
    // the object that posted, so a second channel stands in (as in sync.test.ts).
    await trashMig("A:1", 1_700_000_000_000)
    const otherTab = new BroadcastChannel("iso20022-storage")
    otherTab.postMessage({ store: "mig", id: "A:1", deleted: true })

    // The row goes, but the selection keeps A's id, so the delete must resolve
    // to B alone.
    await waitFor(() =>
      expect(screen.queryByRole("link", { name: "A" })).toBeNull()
    )
    expect(screen.getByText("2 selected")).toBeInTheDocument()

    // The confirmation counts what will really be deleted, not the selection.
    await user.click(screen.getByRole("button", { name: "Delete" }))
    const dialog = await screen.findByRole("alertdialog")
    expect(within(dialog).getByText("Delete 1 MIG?")).toBeInTheDocument()
    await user.click(within(dialog).getByRole("button", { name: "Delete" }))
    otherTab.close()

    expect(
      await screen.findByText("Moved B 1 to the Trash")
    ).toBeInTheDocument()
    // And Undo puts back only B — not A, whose deletion this tab never made.
    await user.click(screen.getByRole("button", { name: "Undo" }))
    expect(await screen.findByRole("link", { name: "B" })).toBeInTheDocument()
    await waitFor(async () =>
      expect((await loadTrash()).map((t) => t.mig.name)).toEqual(["A"])
    )
  })

  it("restores a MIG deleted from the focused row, with nothing selected", async () => {
    const user = userEvent.setup()
    await renderWith(migObj("A", "1"), migObj("B", "1"))

    // Delete/Backspace acts on the focused row when the selection is empty.
    rowFor("B").focus()
    await user.keyboard("{Delete}")
    const dialog = await screen.findByRole("alertdialog")
    await user.click(within(dialog).getByRole("button", { name: "Delete" }))

    expect(
      await screen.findByText("Moved B 1 to the Trash")
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.queryByRole("link", { name: "B" })).toBeNull()
    )

    await user.click(screen.getByRole("button", { name: "Undo" }))

    expect(await screen.findByRole("link", { name: "B" })).toBeInTheDocument()
    await waitFor(async () => expect(await loadTrash()).toHaveLength(0))
  })
})
