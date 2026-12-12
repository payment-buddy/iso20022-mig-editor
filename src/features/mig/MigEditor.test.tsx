// @vitest-environment jsdom
import "fake-indexeddb/auto"
import "@testing-library/jest-dom/vitest"
import "@/features/tree/__fixtures__/splitEnvironment"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { deleteDatabase } from "@/core/storage/db"
import {
  deleteMig,
  loadAllMigs,
  loadMigByKey,
  saveMig,
  updateMig,
} from "@/core/storage/migStore"
import { loadRevisions } from "@/core/storage/revisionStore"
import { getMigKey } from "@/core/mig/migKey"
import type {
  ERepository,
  MessageElement,
  MessageImplementationGuide,
} from "@/core/types/types"
import { projectMig } from "@/core/mig/projectMig"
import { clearEditorHistory } from "./editorHistory"
import { MigEditor } from "./MigEditor"
import {
  downloadMigExcel,
  downloadMigMarkdown,
  downloadMigs,
} from "./downloadMigs"

// The DOM download side-effect is exercised separately (downloadMigs.save.test.ts);
// here we only assert the editor wires its export buttons to it.
vi.mock("./downloadMigs", () => ({
  downloadMigs: vi.fn(),
  downloadMigMarkdown: vi.fn(),
  downloadMigExcel: vi.fn(),
}))

// Wrap (not replace) updateMig so the save-indicator tests below can hold one
// write open, or fail it, without touching the rest (which save for real).
vi.mock("@/core/storage/migStore", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/core/storage/migStore")>()
  return { ...mod, updateMig: vi.fn(mod.updateMig) }
})

// Wrap (not replace) projectMig so the "renders never re-merge" test below can
// count invocations of the real implementation.
vi.mock("@/core/mig/projectMig", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/core/mig/projectMig")>()
  return { ...mod, projectMig: vi.fn(mod.projectMig) }
})

function el(name: string, props: Partial<MessageElement> = {}): MessageElement {
  return {
    id: name,
    name,
    xmlTag: `${name}Tag`,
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
    constraints: [],
    examples: [],
    elements: [],
    ...props,
  }
}

const REPO: ERepository = {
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
          rootElement: el("Document", {
            elements: [
              el("GrpHdr", { baseType: "Text", minLength: 1, maxLength: 35 }),
              el("CdtTrfTxInf", { elements: [el("Amt")] }),
              el("Rate", {
                baseType: "Rate",
                minInclusive: 0,
                maxInclusive: 100,
                examples: ["1.5", "2.0"],
              }),
              el("Sts", {
                baseType: "CodeSet",
                codes: [
                  { codeName: "ACTV", definition: "" },
                  { codeName: "INAC", definition: "" },
                ],
              }),
            ],
          }),
        },
      ],
    },
  ],
}

const MIG: MessageImplementationGuide = {
  id: "EPC Guide",
  name: "EPC Guide",
  version: "1.0",
  messageIdentifier: "pacs.008.001.10",
  elementOverrides: {},
}

// This file is the suite's heaviest — ~85 jsdom tests, each rendering the whole
// editor — and two of them sit out the save indicator's real two-second
// retraction window. Under the full run's parallel workers that leaves ordinary
// tests overrunning Vitest's 5s default and failing for no reason but the clock,
// so raise it here. (There is no global test config to raise it in; see
// CLAUDE.md.)
vi.setConfig({ testTimeout: 20_000 })

/**
 * Pick an item out of the header's overflow menu (History, Validate, the
 * exports). The popup is portalled and mounts asynchronously, so the item is
 * queried with `findByRole`, never `getByRole`.
 */
async function clickMenuItem(
  user: ReturnType<typeof userEvent.setup>,
  name: RegExp
) {
  await user.click(screen.getByRole("button", { name: /more actions/i }))
  await user.click(await screen.findByRole("menuitem", { name }))
}

type User = ReturnType<typeof userEvent.setup>

/** A rule's header in the constraint list at the bottom of the element panel. */
const ruleHeader = (name: RegExp | string) =>
  screen.getByRole("button", { name })

/** Open one of the selected element's rules → its constraint detail panel. */
async function openRule(user: User, name: RegExp | string) {
  await user.click(ruleHeader(name))
}

/** Add a rule to the selected element; it opens in the element panel. */
async function addConstraint(user: User) {
  await user.click(screen.getByRole("button", { name: /add constraint/i }))
}

// The metadata block is a "Properties" disclosure that starts closed and
// remembers being opened. Most tests here edit the fields inside it, so they
// run as a user who left it open; the tests of the disclosure itself clear this.
beforeEach(() => {
  localStorage.setItem("mig-properties-open", "1")
})

afterEach(async () => {
  cleanup()
  localStorage.clear()
  window.location.hash = ""
  // Undo/redo stacks live in a session store so they survive navigation —
  // between tests they must not.
  clearEditorHistory()
  await deleteDatabase()
})

describe("MigEditor", () => {
  it("renders the header and element tree for a stored MIG", async () => {
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)

    // Tree appears once the MIG loads from IndexedDB.
    expect(
      await screen.findByRole("treeitem", { name: "Document" })
    ).toBeInTheDocument()
    // The MIG name is an inline-editable title in the header.
    expect(
      screen.getByRole("button", { name: "Edit MIG name" })
    ).toBeInTheDocument()
    expect(screen.getAllByText("EPC Guide").length).toBeGreaterThan(0)
    // Root is expanded by default.
    expect(screen.getByRole("treeitem", { name: "GrpHdr" })).toBeInTheDocument()
    // Grandchild stays collapsed until its parent is expanded.
    expect(
      screen.queryByRole("treeitem", { name: "Amt" })
    ).not.toBeInTheDocument()
  })

  it("projects the chain once — tree interaction never re-merges", async () => {
    const user = userEvent.setup()
    vi.mocked(projectMig).mockClear()
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })
    const initial = vi.mocked(projectMig).mock.calls.length
    expect(initial).toBeGreaterThan(0)

    // Expanding, navigating, and filtering are pure view state — the memoized
    // projection must be reused, not recomputed per render.
    await user.click(screen.getByRole("treeitem", { name: "Document" }))
    await user.keyboard("{ArrowRight}{ArrowDown}")
    await user.type(
      screen.getByLabelText("Filter elements and constraints"),
      "Grp"
    )
    expect(vi.mocked(projectMig).mock.calls.length).toBe(initial)
  })

  it("downloads the current MIG as YAML from the header button", async () => {
    const user = userEvent.setup()
    vi.mocked(downloadMigs).mockClear()
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    await user.click(screen.getByRole("button", { name: /download/i }))
    expect(downloadMigs).toHaveBeenCalledTimes(1)
    // Called with the MIG, a schema-order resolver for its overrides, and the
    // loaded pool the export names its parent link from.
    expect(downloadMigs).toHaveBeenCalledWith(
      [expect.objectContaining({ name: "EPC Guide", version: "1.0" })],
      expect.any(Function),
      expect.any(Array)
    )
    const resolver = vi.mocked(downloadMigs).mock.calls[0][1]!
    expect(resolver(MIG)).toBeInstanceOf(Map)
  })

  it("links to the revision history from the overflow menu", async () => {
    const user = userEvent.setup()
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    await user.click(screen.getByRole("button", { name: /more actions/i }))
    // A real link inside the menu, so it still opens in a new tab.
    expect(
      await screen.findByRole("menuitem", { name: /history/i })
    ).toHaveAttribute("href", "#history/EPC%20Guide%3A1.0")
  })

  it("exports a Markdown report from the overflow menu", async () => {
    const user = userEvent.setup()
    vi.mocked(downloadMigMarkdown).mockClear()
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    await clickMenuItem(user, /markdown/i)
    expect(downloadMigMarkdown).toHaveBeenCalledTimes(1)
    // Called with the MIG, the loaded MIGs (for the parent chain), and its message.
    expect(downloadMigMarkdown).toHaveBeenCalledWith(
      expect.objectContaining({ name: "EPC Guide" }),
      expect.any(Array),
      expect.objectContaining({ identifier: "pacs.008.001.10" })
    )
  })

  it("exports an Excel workbook from the overflow menu", async () => {
    const user = userEvent.setup()
    vi.mocked(downloadMigExcel).mockClear()
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    await clickMenuItem(user, /excel/i)
    expect(downloadMigExcel).toHaveBeenCalledTimes(1)
    expect(downloadMigExcel).toHaveBeenCalledWith(
      expect.objectContaining({ name: "EPC Guide" }),
      expect.any(Array),
      expect.objectContaining({ identifier: "pacs.008.001.10" })
    )
  })

  it("shows the focused element's read-only fields in the detail panel", async () => {
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)

    await screen.findByRole("treeitem", { name: "Document" })
    // Root is selected by default (selection follows focus).
    const panel = screen.getByRole("region", { name: /element details/i })
    expect(within(panel).getByText("Document")).toBeInTheDocument()
    expect(
      within(panel).getByRole("button", { name: "Edit Definition" })
    ).toBeInTheDocument()
  })

  it("edits, autosaves and resets an element's definition override", async () => {
    const user = userEvent.setup()
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })
    const panel = screen.getByRole("region", { name: /element details/i })

    // Edit the root element's definition.
    await user.click(
      within(panel).getByRole("button", { name: "Edit Definition" })
    )
    await user.type(
      within(panel).getByRole("textbox", { name: "Definition" }),
      "House rule"
    )
    await user.tab() // blur commits

    // Persisted as a tri-state override keyed by xmlPath, and flagged overridden.
    expect(
      (await loadMigByKey(getMigKey(MIG)))?.elementOverrides["/DocumentTag"]
        ?.definition
    ).toBe("House rule")
    // Overridden state is conveyed by a dot whose tooltip names the baseline.
    expect(within(panel).getByLabelText(/overridden/i)).toBeInTheDocument()

    // Reset removes the override entirely.
    await user.click(within(panel).getByRole("button", { name: /^reset$/i }))
    expect(
      (await loadMigByKey(getMigKey(MIG)))?.elementOverrides["/DocumentTag"]
    ).toBeUndefined()
    expect(
      within(panel).queryByLabelText(/overridden/i)
    ).not.toBeInTheDocument()
  })

  it("shows a not-found state when the MIG is absent", async () => {
    render(<MigEditor migKey="Ghost:9.9" repo={REPO} />)
    expect(
      await screen.findByRole("heading", { name: /mig not found/i })
    ).toBeInTheDocument()
  })

  it("edits and autosaves the description inline", async () => {
    const user = userEvent.setup()
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    await user.click(screen.getByRole("button", { name: "Edit Description" }))
    await user.type(
      screen.getByRole("textbox", { name: "Description" }),
      "Domestic credit transfers"
    )
    await user.tab() // blur commits

    // Reflected in the UI and persisted to storage.
    expect(screen.getByText("Domestic credit transfers")).toBeInTheDocument()
    const saved = await loadMigByKey(getMigKey(MIG))
    expect(saved?.description).toBe("Domestic credit transfers")
  })

  it("shows nothing until an edit saves, then reports it saved", async () => {
    const user = userEvent.setup()
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    // Opening a MIG writes nothing, so claiming "Saved" would be a lie.
    expect(screen.queryByText("Saved")).toBeNull()

    await user.click(screen.getByRole("button", { name: "Edit Description" }))
    await user.type(
      screen.getByRole("textbox", { name: "Description" }),
      "Domestic"
    )
    await user.tab() // blur commits

    const saved = await screen.findByText("Saved")
    // The time of the write is a hover away for anyone who wants it, without a
    // clock ticking in the header.
    await user.hover(saved)
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      /^Last saved \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/
    )
    await user.unhover(saved)

    // And it retracts itself: a confirmation that never leaves isn't one.
    await waitFor(() => expect(screen.queryByText("Saved")).toBeNull(), {
      timeout: 8000,
    })
  })

  it("reports a failed save as an alert, not a silent console error", async () => {
    const user = userEvent.setup()
    const logged = vi.spyOn(console, "error").mockImplementation(() => {})
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    // Hold the write open so the in-flight state is deterministic.
    let fail!: (err: unknown) => void
    vi.mocked(updateMig).mockReturnValueOnce(
      new Promise<boolean>((_, reject) => {
        fail = reject
      })
    )

    await user.click(screen.getByRole("button", { name: "Edit Description" }))
    await user.type(
      screen.getByRole("textbox", { name: "Description" }),
      "Domestic"
    )
    await user.tab() // blur commits

    expect(await screen.findByText("Saving…")).toBeInTheDocument()

    fail(new Error("QuotaExceededError"))

    // Nothing else in the app reports this, so it has to reach the user — and
    // assertively, because their work is at risk.
    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("Not saved")
    expect(logged).toHaveBeenCalledWith(
      "Failed to save MIG:",
      expect.any(Error)
    )

    // Unlike "Saved", this does not time out — the work is still at risk, and
    // nothing else in the app would tell them.
    await new Promise((r) => setTimeout(r, 2500))
    expect(screen.getByRole("alert")).toHaveTextContent("Not saved")
    logged.mockRestore()
  })

  it("undoes and redoes the last edit with Ctrl-Z / Ctrl-Shift-Z", async () => {
    const user = userEvent.setup()
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    // Edit the description, then commit by focusing the tree root (a non-input,
    // so the undo shortcut applies to the MIG, not native text editing).
    await user.click(screen.getByRole("button", { name: "Edit Description" }))
    await user.type(
      screen.getByRole("textbox", { name: "Description" }),
      "Draft note"
    )
    await user.click(screen.getByRole("treeitem", { name: "Document" }))
    expect(screen.getByText("Draft note")).toBeInTheDocument()
    await waitFor(async () =>
      expect((await loadMigByKey(getMigKey(MIG)))?.description).toBe(
        "Draft note"
      )
    )

    // Undo reverts the edit.
    await user.keyboard("{Control>}z{/Control}")
    await waitFor(() =>
      expect(screen.queryByText("Draft note")).not.toBeInTheDocument()
    )
    await waitFor(async () =>
      expect((await loadMigByKey(getMigKey(MIG)))?.description).toBeUndefined()
    )

    // Redo restores it.
    await user.keyboard("{Control>}{Shift>}z{/Shift}{/Control}")
    await screen.findByText("Draft note")
    await waitFor(async () =>
      expect((await loadMigByKey(getMigKey(MIG)))?.description).toBe(
        "Draft note"
      )
    )
  })

  it("undoes and redoes via the header buttons (disabled when empty)", async () => {
    const user = userEvent.setup()
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    const undoBtn = () => screen.getByRole("button", { name: "Undo" })
    const redoBtn = () => screen.getByRole("button", { name: "Redo" })
    // Nothing to undo or redo yet.
    expect(undoBtn()).toBeDisabled()
    expect(redoBtn()).toBeDisabled()

    // Commit an edit → undo becomes available.
    await user.click(screen.getByRole("button", { name: "Edit Description" }))
    await user.type(
      screen.getByRole("textbox", { name: "Description" }),
      "Via buttons"
    )
    await user.click(screen.getByRole("treeitem", { name: "Document" }))
    expect(undoBtn()).toBeEnabled()

    // Undo button reverts and enables redo.
    await user.click(undoBtn())
    await waitFor(() =>
      expect(screen.queryByText("Via buttons")).not.toBeInTheDocument()
    )
    expect(undoBtn()).toBeDisabled()
    expect(redoBtn()).toBeEnabled()

    // Redo button restores.
    await user.click(redoBtn())
    await screen.findByText("Via buttons")
    expect(redoBtn()).toBeDisabled()
  })

  it("disables the Undo button while a text field is focused", async () => {
    const user = userEvent.setup()
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })
    const undoBtn = () => screen.getByRole("button", { name: "Undo" })

    // Build history so Undo would otherwise be enabled.
    await user.click(screen.getByRole("button", { name: "Edit Description" }))
    await user.type(
      screen.getByRole("textbox", { name: "Description" }),
      "note"
    )
    await user.click(screen.getByRole("treeitem", { name: "Document" }))
    expect(undoBtn()).toBeEnabled()

    // Focusing a text field disables it (defer to native text-undo).
    await user.click(screen.getByRole("button", { name: "Edit Description" }))
    expect(undoBtn()).toBeDisabled()
  })

  it("leaves Ctrl-Z to the browser while a text field is focused", async () => {
    const user = userEvent.setup()
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    await user.click(screen.getByRole("button", { name: "Edit Description" }))
    await user.type(
      screen.getByRole("textbox", { name: "Description" }),
      "Keep me"
    )
    await user.click(screen.getByRole("treeitem", { name: "Document" }))
    await waitFor(async () =>
      expect((await loadMigByKey(getMigKey(MIG)))?.description).toBe("Keep me")
    )

    // Re-enter edit mode (textarea focused) and press Ctrl-Z: the MIG-level undo
    // must not fire — it stays the browser's native text-undo.
    await user.click(screen.getByRole("button", { name: "Edit Description" }))
    await user.keyboard("{Control>}z{/Control}")
    expect((await loadMigByKey(getMigKey(MIG)))?.description).toBe("Keep me")
  })

  it("warns (but does not block) when max occurs is below min occurs", async () => {
    const user = userEvent.setup()
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })
    const panel = screen.getByRole("region", { name: /element details/i })

    // Raise min occurs above the (ISO 1) max occurs → advisory warning, not blocked.
    await user.click(
      within(panel).getByRole("button", { name: "Edit Min occurs" })
    )
    const input = within(panel).getByRole("spinbutton", { name: "Min occurs" })
    await user.clear(input)
    await user.type(input, "2")
    await user.tab()

    expect(within(panel).getByRole("alert")).toHaveTextContent(
      /max 1 is below min 2/i
    )
    // The value is still accepted (advisory, non-blocking).
    expect(
      (await loadMigByKey(getMigKey(MIG)))?.elementOverrides["/DocumentTag"]
        ?.minOccurs
    ).toBe(2)
  })

  it("warns when an element is excluded (max 0) but min occurs still requires it", async () => {
    const user = userEvent.setup()
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })
    // GrpHdr is mandatory (min occurs 1, inherited from ISO).
    await user.click(screen.getByRole("treeitem", { name: "GrpHdr" }))
    const panel = screen.getByRole("region", { name: /element details/i })

    await user.click(
      within(panel).getByRole("button", { name: "Edit Max occurs" })
    )
    const input = within(panel).getByRole("spinbutton", { name: "Max occurs" })
    await user.clear(input)
    await user.type(input, "0")
    await user.tab()

    // Excluding while min still requires it: max 0 < min 1 is flagged.
    expect(within(panel).getByRole("alert")).toHaveTextContent(
      /max 0 is below min 1/i
    )
  })

  it("edits Min/Max occurs overrides (unbounded = null)", async () => {
    const user = userEvent.setup()
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })
    const panel = screen.getByRole("region", { name: /element details/i })

    // Min occurs: baseline 1 → 0.
    await user.click(
      within(panel).getByRole("button", { name: "Edit Min occurs" })
    )
    const minInput = within(panel).getByRole("spinbutton", {
      name: "Min occurs",
    })
    await user.clear(minInput)
    await user.type(minInput, "0")
    await user.tab()
    expect(
      (await loadMigByKey(getMigKey(MIG)))?.elementOverrides["/DocumentTag"]
        ?.minOccurs
    ).toBe(0)

    // Max occurs: baseline 1 → unbounded (empty number field, stored as null).
    await user.click(
      within(panel).getByRole("button", { name: "Edit Max occurs" })
    )
    const maxInput = within(panel).getByRole("spinbutton", {
      name: "Max occurs",
    })
    await user.clear(maxInput)
    await user.tab()
    const saved = await loadMigByKey(getMigKey(MIG))
    const override = saved?.elementOverrides["/DocumentTag"]
    expect(override && "maxOccurs" in override).toBe(true)
    expect(override?.maxOccurs).toBeNull()

    // Both fields are now overridden → two reset actions; the first resets Min occurs.
    const resets = within(panel).getAllByRole("button", {
      name: /^reset$/i,
    })
    await user.click(resets[0])
    expect(
      (await loadMigByKey(getMigKey(MIG)))?.elementOverrides["/DocumentTag"]
        ?.minOccurs
    ).toBeUndefined()
  })

  it("shows the effective cardinality in the tree (own override)", async () => {
    // GrpHdr is [1..1] in ISO; overriding maxOccurs to 5 shows [1..5] in the tree.
    await saveMig({
      ...MIG,
      elementOverrides: { "/DocumentTag/GrpHdrTag": { maxOccurs: 5 } },
    })
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })
    const grpHdr = screen.getByRole("treeitem", { name: "GrpHdr" })
    expect(within(grpHdr).getByText("[1..5]")).toBeInTheDocument()
  })

  it("shows inherited cardinality from the parent MIG in the tree", async () => {
    const parent: MessageImplementationGuide = {
      id: "Base",
      name: "Base",
      version: "1",
      messageIdentifier: "pacs.008.001.10",
      elementOverrides: { "/DocumentTag/GrpHdrTag": { maxOccurs: 3 } },
    }
    const child: MessageImplementationGuide = {
      id: "Child",
      name: "Child",
      version: "1",
      messageIdentifier: "pacs.008.001.10",
      parent: { kind: "id", id: "Base" },
      elementOverrides: {},
    }
    await saveMig(parent)
    await saveMig(child)
    render(<MigEditor migKey={getMigKey(child)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })
    const grpHdr = screen.getByRole("treeitem", { name: "GrpHdr" })
    // [1..3] inherited from the parent, though the child has no own override.
    expect(within(grpHdr).getByText("[1..3]")).toBeInTheDocument()
  })

  it("counts and hides elements excluded via a maxOccurs:0 override", async () => {
    const user = userEvent.setup()
    // Exclude CdtTrfTxInf by overriding its effective maxOccurs to 0.
    await saveMig({
      ...MIG,
      elementOverrides: { "/DocumentTag/CdtTrfTxInfTag": { maxOccurs: 0 } },
    })
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    // The override styles the row as excluded and feeds the toggle's count.
    const row = screen.getByRole("treeitem", { name: "CdtTrfTxInf" })
    expect(within(row).getByText("excluded")).toBeInTheDocument()
    const toggle = screen.getByLabelText(/hide excluded \(1\)/i)
    expect(toggle).toBeEnabled()

    // Toggling on drops the excluded element (and its subtree) from the tree.
    await user.click(toggle)
    expect(
      screen.queryByRole("treeitem", { name: "CdtTrfTxInf" })
    ).not.toBeInTheDocument()
  })

  it("lists a disabled constraint struck through, outside 'Hide excluded'", async () => {
    await saveMig({
      ...MIG,
      elementOverrides: {
        "/DocumentTag": {
          additionalConstraints: {
            "Off Rule": { definition: "", enabled: false },
          },
        },
      },
    })
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    // The disabled rule is listed with its element, badged…
    const rule = ruleHeader(/constraint Off Rule$/i)
    expect(within(rule).getByText("disabled")).toBeInTheDocument()
    // …but it is not a tree row, so the tree's toggle has nothing to hide.
    expect(screen.getByLabelText(/hide excluded \(0\)/i)).toBeDisabled()
  })

  it("adds a MIG-specific constraint, opening it in the element panel", async () => {
    const user = userEvent.setup()
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    // Root (Document) is selected by default; add a constraint to it.
    await addConstraint(user)

    // The constraint is listed, tagged "added", and is open with focus on it —
    // its detail panel is right there to fill in.
    const node = await screen.findByRole("button", {
      name: /constraint new constraint$/i,
    })
    expect(within(node).getByText("added")).toBeInTheDocument()
    expect(node).toHaveAttribute("aria-expanded", "true")
    expect(node).toHaveFocus()
    expect(
      screen.getByRole("region", { name: /constraint details/i })
    ).toBeInTheDocument()
    // It is not a tree row; its element stays the tree's selection.
    expect(
      screen.queryByRole("treeitem", { name: /new constraint/i })
    ).not.toBeInTheDocument()
    expect(screen.getByRole("treeitem", { name: "Document" })).toHaveAttribute(
      "aria-selected",
      "true"
    )

    // Persisted as a MIG-specific (additional) constraint on the root path.
    expect(
      (await loadMigByKey(getMigKey(MIG)))?.elementOverrides["/DocumentTag"]
        ?.additionalConstraints
    ).toEqual({ "New constraint": { definition: "" } })
  })

  it("opens a deep-linked constraint in its element's panel", async () => {
    await saveMig({
      ...MIG,
      elementOverrides: {
        "/DocumentTag/CdtTrfTxInfTag/AmtTag": {
          additionalConstraints: { Mine: { definition: "Deep rule" } },
        },
      },
    })
    render(
      <MigEditor
        migKey={getMigKey(MIG)}
        repo={REPO}
        selectPath="/DocumentTag/CdtTrfTxInfTag/AmtTag#Mine"
      />
    )

    // The owning element is revealed and selected in the tree…
    expect(
      await screen.findByRole("treeitem", { name: "Amt" })
    ).toHaveAttribute("aria-selected", "true")
    // …and the rule is open beside it.
    expect(ruleHeader(/constraint mine/i)).toHaveAttribute(
      "aria-expanded",
      "true"
    )
    const panel = screen.getByRole("region", { name: /constraint details/i })
    expect(within(panel).getByText("Deep rule")).toBeInTheDocument()
  })

  it("gives each added constraint a non-duplicate name", async () => {
    const user = userEvent.setup()
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    // Add twice — the second name must not collide with the first.
    await addConstraint(user)
    await addConstraint(user)

    const names = Object.keys(
      (await loadMigByKey(getMigKey(MIG)))?.elementOverrides["/DocumentTag"]
        ?.additionalConstraints ?? {}
    )
    expect(names).toEqual(["New constraint", "New constraint 2"])
  })

  it("edits an added constraint's definition", async () => {
    const user = userEvent.setup()
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    // Add a constraint (it opens → constraint detail panel).
    await addConstraint(user)
    const panel = await screen.findByRole("region", {
      name: /constraint details/i,
    })

    await user.click(
      within(panel).getByRole("button", { name: "Edit Constraint definition" })
    )
    await user.type(
      within(panel).getByRole("textbox", { name: "Constraint definition" }),
      "Must reference a settlement date"
    )
    await user.tab() // blur commits

    expect(
      (await loadMigByKey(getMigKey(MIG)))?.elementOverrides["/DocumentTag"]
        ?.additionalConstraints
    ).toEqual({
      "New constraint": {
        definition: "Must reference a settlement date",
      },
    })
  })

  it("edits an added constraint's expression", async () => {
    const user = userEvent.setup()
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    // Add a constraint (it opens → constraint detail panel).
    await addConstraint(user)
    const panel = await screen.findByRole("region", {
      name: /constraint details/i,
    })

    await user.click(
      within(panel).getByRole("button", { name: "Edit Constraint expression" })
    )
    await user.type(
      within(panel).getByRole("textbox", { name: "Constraint expression" }),
      "Amt > 0"
    )
    await user.tab() // blur commits

    // Expression is stored as an optional field alongside name/definition.
    expect(
      (await loadMigByKey(getMigKey(MIG)))?.elementOverrides["/DocumentTag"]
        ?.additionalConstraints
    ).toEqual({
      "New constraint": { definition: "", expression: "Amt > 0" },
    })
  })

  it("disables an added constraint via its own `enabled: false` flag", async () => {
    const user = userEvent.setup()
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    // Add a constraint (it opens → constraint detail panel).
    await addConstraint(user)
    await user.click(
      screen.getByRole("button", { name: /constraint actions/i })
    )
    await user.click(await screen.findByRole("menuitem", { name: /disable/i }))

    // The off switch lands on the added constraint, not in constraintOverrides.
    const saved = (await loadMigByKey(getMigKey(MIG)))?.elementOverrides[
      "/DocumentTag"
    ]
    expect(saved?.additionalConstraints).toEqual({
      "New constraint": { definition: "", enabled: false },
    })
    expect(saved?.constraintOverrides).toBeUndefined()
  })

  it("shows a disabled badge and re-enables an added constraint from the menu", async () => {
    const user = userEvent.setup()
    const guide: MessageImplementationGuide = {
      ...MIG,
      elementOverrides: {
        "/DocumentTag": {
          additionalConstraints: { Mine: { definition: "", enabled: false } },
        },
      },
    }
    await saveMig(guide)
    render(<MigEditor migKey={getMigKey(guide)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })
    // The header says so, open or not — and the menu is there too.
    expect(
      within(ruleHeader(/constraint mine/i)).getByText("disabled")
    ).toBeInTheDocument()

    // The menu offers Enable (not Disable) while the rule is off.
    await user.click(
      screen.getByRole("button", { name: /constraint actions/i })
    )
    await user.click(await screen.findByRole("menuitem", { name: /enable/i }))

    // Re-enabling prunes the flag back to the minimal form.
    expect(
      (await loadMigByKey(getMigKey(guide)))?.elementOverrides["/DocumentTag"]
        ?.additionalConstraints
    ).toEqual({ Mine: { definition: "" } })
  })

  it("renames an added constraint, keeping it open", async () => {
    const user = userEvent.setup()
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    // Add a constraint (it opens → constraint detail panel).
    await addConstraint(user)
    const panel = await screen.findByRole("region", {
      name: /constraint details/i,
    })

    await user.click(
      within(panel).getByRole("button", { name: "Edit Constraint name" })
    )
    const input = within(panel).getByRole("textbox", {
      name: "Constraint name",
    })
    await user.clear(input)
    await user.type(input, "Settlement rule")
    await user.tab() // blur commits

    // Renamed in storage and still open under its new name.
    expect(
      (await loadMigByKey(getMigKey(MIG)))?.elementOverrides["/DocumentTag"]
        ?.additionalConstraints
    ).toEqual({ "Settlement rule": { definition: "" } })
    const node = await screen.findByRole("button", {
      name: /constraint settlement rule$/i,
    })
    expect(node).toHaveAttribute("aria-expanded", "true")
  })

  it("rejects a rename to a name no map can hold", async () => {
    const user = userEvent.setup()
    await saveMig({
      ...MIG,
      elementOverrides: {
        "/DocumentTag": {
          additionalConstraints: { Mine: { definition: "" } },
        },
      },
    })
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })
    await openRule(user, /constraint mine/i)
    const panel = screen.getByRole("region", { name: /constraint details/i })

    await user.click(
      within(panel).getByRole("button", { name: "Edit Constraint name" })
    )
    const field = within(panel).getByRole("textbox", {
      name: "Constraint name",
    })
    await user.clear(field)
    await user.type(field, "__proto__")
    await user.tab()

    // Stored, the rule would be lost: the name sets a prototype, not a key.
    expect(
      await screen.findByRole("button", { name: "Constraint Mine" })
    ).toBeInTheDocument()
    expect(
      (await loadMigByKey(getMigKey(MIG)))?.elementOverrides["/DocumentTag"]
        ?.additionalConstraints
    ).toEqual({ Mine: { definition: "" } })
  })

  it("rejects a rename that duplicates a sibling constraint name", async () => {
    const user = userEvent.setup()
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    // Two constraints on the root; both stay open, the second last.
    await addConstraint(user)
    await addConstraint(user)

    // Try to rename "New constraint 2" → "New constraint" (taken): no change.
    const panel = screen
      .getAllByRole("region", { name: /constraint details/i })
      .at(-1)!
    await user.click(
      within(panel).getByRole("button", { name: "Edit Constraint name" })
    )
    const input = within(panel).getByRole("textbox", {
      name: "Constraint name",
    })
    await user.clear(input)
    await user.type(input, "New constraint")
    await user.tab()

    const names = Object.keys(
      (await loadMigByKey(getMigKey(MIG)))?.elementOverrides["/DocumentTag"]
        ?.additionalConstraints ?? {}
    )
    expect(names).toEqual(["New constraint", "New constraint 2"])
  })

  it("overlays an expression on a standard constraint (name/definition stay read-only)", async () => {
    const user = userEvent.setup()
    const repo: ERepository = {
      businessAreas: [
        {
          name: "A",
          code: "a",
          definition: "",
          messages: [
            {
              name: "Msg",
              identifier: "pacs.008.001.10",
              shortCode: "pacs.008",
              rootElement: el("Document", {
                constraints: [{ name: "StdRule", definition: "Spec rule" }],
              }),
            },
          ],
        },
      ],
    }
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={repo} />)
    await screen.findByRole("treeitem", { name: "Document" })

    // Open the standard constraint of the (selected) root.
    await openRule(user, /constraint stdrule/i)

    const panel = screen.getByRole("region", { name: /constraint details/i })
    // The name is the header's alone — the body doesn't repeat it.
    expect(within(panel).queryByText("StdRule")).not.toBeInTheDocument()
    // Name stays read-only and a standard rule can't be deleted (definition and
    // expression are overlay-editable below).
    expect(
      within(panel).queryByRole("button", { name: "Edit Constraint name" })
    ).not.toBeInTheDocument()
    expect(
      within(panel).queryByRole("button", { name: /delete constraint/i })
    ).not.toBeInTheDocument()

    // The expression, however, can be overlaid — stored under constraintOverrides.
    await user.click(
      within(panel).getByRole("button", { name: "Edit Constraint expression" })
    )
    await user.type(
      within(panel).getByRole("textbox", { name: "Constraint expression" }),
      "Amt > 0"
    )
    await user.tab()

    expect(
      (await loadMigByKey(getMigKey(MIG)))?.elementOverrides["/DocumentTag"]
        ?.constraintOverrides
    ).toEqual({ StdRule: { expression: "Amt > 0" } })
  })

  it("shows provenance dots in the constraint overlay panel", async () => {
    const user = userEvent.setup()
    const repo: ERepository = {
      businessAreas: [
        {
          name: "A",
          code: "a",
          definition: "",
          messages: [
            {
              name: "Msg",
              identifier: "pacs.008.001.10",
              shortCode: "pacs.008",
              rootElement: el("Document", {
                constraints: [{ name: "StdRule", definition: "Spec rule" }],
              }),
            },
          ],
        },
      ],
    }
    const parent: MessageImplementationGuide = {
      id: "Base",
      name: "Base",
      version: "1.0",
      messageIdentifier: "pacs.008.001.10",
      elementOverrides: {
        "/DocumentTag": {
          constraintOverrides: { StdRule: { expression: "x > 0" } },
        },
      },
    }
    const child: MessageImplementationGuide = {
      ...MIG,
      parent: { kind: "id", id: parent.id },
    }
    await saveMig(parent)
    await saveMig(child)
    render(<MigEditor migKey={getMigKey(child)} repo={repo} />)
    await screen.findByRole("treeitem", { name: "Document" })
    await openRule(user, /constraint stdrule/i)
    const panel = screen.getByRole("region", { name: /constraint details/i })

    // Expression is inherited from the parent's overlay → the parent's
    // layer-1 chip, its tooltip naming the contributing MIG.
    const inheritedChip = within(panel).getByLabelText(
      /inherited from Base 1\.0: x > 0/i
    )
    expect(inheritedChip).toHaveTextContent("1")

    // Override it here → the ★ (this MIG) chip, baseline still the inherited value.
    await user.click(
      within(panel).getByRole("button", { name: "Edit Constraint expression" })
    )
    const input = within(panel).getByRole("textbox", {
      name: "Constraint expression",
    })
    await user.clear(input)
    await user.type(input, "Amt > 0")
    await user.tab()
    const ownChip = within(panel).getByLabelText(
      /overridden — inherited: x > 0/i
    )
    expect(ownChip).toHaveTextContent("★")
  })

  const stdRuleRepo = (): ERepository => ({
    businessAreas: [
      {
        name: "A",
        code: "a",
        definition: "",
        messages: [
          {
            name: "Msg",
            identifier: "pacs.008.001.10",
            shortCode: "pacs.008",
            rootElement: el("Document", {
              constraints: [{ name: "StdRule", definition: "Spec rule" }],
            }),
          },
        ],
      },
    ],
  })

  it("disables a standard constraint from the menu", async () => {
    const user = userEvent.setup()
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={stdRuleRepo()} />)
    await screen.findByRole("treeitem", { name: "Document" })
    await openRule(user, /constraint stdrule/i)

    await user.click(
      screen.getByRole("button", { name: /constraint actions/i })
    )
    await user.click(await screen.findByRole("menuitem", { name: /disable/i }))

    expect(
      (await loadMigByKey(getMigKey(MIG)))?.elementOverrides["/DocumentTag"]
        ?.constraintOverrides
    ).toEqual({ StdRule: { disabled: true } })
  })

  it("badges an inherited-disabled standard rule and re-enables it from the menu", async () => {
    const user = userEvent.setup()
    const parent: MessageImplementationGuide = {
      id: "Base",
      name: "Base",
      version: "1.0",
      messageIdentifier: "pacs.008.001.10",
      elementOverrides: {
        "/DocumentTag": {
          constraintOverrides: { StdRule: { disabled: true } },
        },
      },
    }
    const child: MessageImplementationGuide = {
      ...MIG,
      parent: { kind: "id", id: parent.id },
    }
    await saveMig(parent)
    await saveMig(child)
    render(<MigEditor migKey={getMigKey(child)} repo={stdRuleRepo()} />)
    await screen.findByRole("treeitem", { name: "Document" })
    await openRule(user, /constraint stdrule/i)

    const header = ruleHeader(/constraint stdrule/i)
    // The inherited disable is reflected as a badge.
    expect(within(header).getByText("disabled")).toBeInTheDocument()

    // The rule is off, so the menu offers Enable (and no Reset — not own here).
    await user.click(
      screen.getByRole("button", { name: /constraint actions/i })
    )
    const enable = await screen.findByRole("menuitem", { name: /enable/i })
    expect(
      screen.queryByRole("menuitem", { name: /^reset$/i })
    ).not.toBeInTheDocument()
    await user.click(enable)

    // Re-enabling the inherited-off rule records an explicit `disabled: false`.
    expect(
      (await loadMigByKey(getMigKey(child)))?.elementOverrides["/DocumentTag"]
        ?.constraintOverrides
    ).toEqual({ StdRule: { disabled: false } })

    // The re-enable shows an "enabled" badge in place of "disabled" (the override
    // has no field change, so this is the only signal for the green tint).
    expect(within(header).queryByText("disabled")).not.toBeInTheDocument()
    expect(within(header).getByText("enabled")).toBeInTheDocument()
  })

  it("re-enabling an own-disabled standard rule clears the override (no separate reset)", async () => {
    const user = userEvent.setup()
    const guide: MessageImplementationGuide = {
      ...MIG,
      elementOverrides: {
        "/DocumentTag": {
          constraintOverrides: { StdRule: { disabled: true } },
        },
      },
    }
    await saveMig(guide)
    render(<MigEditor migKey={getMigKey(guide)} repo={stdRuleRepo()} />)
    await screen.findByRole("treeitem", { name: "Document" })
    await openRule(user, /constraint stdrule/i)

    await user.click(
      screen.getByRole("button", { name: /constraint actions/i })
    )
    // No "Reset" — the toggle handles reverting to the baseline.
    const enable = await screen.findByRole("menuitem", { name: /enable/i })
    expect(
      screen.queryByRole("menuitem", { name: /^reset$/i })
    ).not.toBeInTheDocument()
    await user.click(enable)

    // Enabling returns to the ISO baseline, so the override is dropped entirely.
    expect(
      (await loadMigByKey(getMigKey(guide)))?.elementOverrides["/DocumentTag"]
    ).toBeUndefined()
  })

  it("chips an own-overridden node (★) in the row", async () => {
    const guide: MessageImplementationGuide = {
      ...MIG,
      elementOverrides: { "/DocumentTag/GrpHdrTag": { maxLength: 20 } },
    }
    await saveMig(guide)
    render(<MigEditor migKey={getMigKey(guide)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: /Document/ })

    const item = screen.getByRole("treeitem", { name: /GrpHdr/ })
    // The row carries the leaf MIG's ★ chip (named in its tooltip) instead of
    // a colour tint. What changed is the detail panel's job, not the row's.
    expect(within(item).getByTitle("EPC Guide 1.0")).toHaveTextContent("★")
    expect(item).not.toHaveTextContent("maxLen")
  })

  it("filters to changes (and their ancestors) via the 'Only changes' toggle", async () => {
    const user = userEvent.setup()
    const guide: MessageImplementationGuide = {
      ...MIG,
      elementOverrides: {
        "/DocumentTag/GrpHdrTag": {
          maxLength: 20,
          additionalConstraints: { MyRule: { definition: "" } },
        },
      },
    }
    await saveMig(guide)
    render(<MigEditor migKey={getMigKey(guide)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })
    // An unchanged sibling is visible before filtering.
    expect(screen.getByRole("treeitem", { name: /Rate/ })).toBeInTheDocument()

    await user.click(screen.getByRole("checkbox", { name: /only changes/i }))

    // The changed element and its ancestor remain (its added constraint is in
    // the detail pane, not a row)…
    expect(
      screen.getByRole("treeitem", { name: "Document" })
    ).toBeInTheDocument()
    expect(screen.getByRole("treeitem", { name: /GrpHdr/ })).toBeInTheDocument()
    // …while unchanged siblings are filtered out.
    expect(
      screen.queryByRole("treeitem", { name: /Rate/ })
    ).not.toBeInTheDocument()
  })

  it("validates an instance against a chosen chain layer (spec §3.6)", async () => {
    const user = userEvent.setup()
    // The parent caps GrpHdr at 5; the leaf tightens it to 2.
    const parent: MessageImplementationGuide = {
      id: "Base",
      name: "Base",
      version: "1.0",
      messageIdentifier: "pacs.008.001.10",
      elementOverrides: { "/DocumentTag/GrpHdrTag": { maxLength: 5 } },
    }
    const child: MessageImplementationGuide = {
      ...MIG,
      parent: { kind: "id", id: parent.id },
      elementOverrides: { "/DocumentTag/GrpHdrTag": { maxLength: 2 } },
    }
    await saveMig(parent)
    await saveMig(child)
    render(<MigEditor migKey={getMigKey(child)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    await clickMenuItem(user, /validate instance/i)
    const dialog = await screen.findByRole("dialog")
    await user.type(
      within(dialog).getByLabelText("Message XML"),
      "<DocumentTag><GrpHdrTag>abcd</GrpHdrTag></DocumentTag>"
    )
    const run = () =>
      user.click(within(dialog).getByRole("button", { name: /^validate$/i }))

    // The sparse instance breaks other rules too, so assert on the one row
    // this MIG's own max length produces.
    const grpHdrViolation = () =>
      within(dialog).queryByText("/DocumentTag/GrpHdrTag")

    // Against the leaf (the default) "abcd" busts its 2-char cap…
    await run()
    await waitFor(() => expect(grpHdrViolation()).toBeInTheDocument())

    // …but against the parent layer alone it is within 5.
    await user.selectOptions(
      within(dialog).getByRole("combobox", { name: /validate against layer/i }),
      "1"
    )
    await run()
    await waitFor(() => expect(grpHdrViolation()).not.toBeInTheDocument())
  })

  it("narrows 'Only changes' to one overridden field (spec §3.9)", async () => {
    const user = userEvent.setup()
    const guide: MessageImplementationGuide = {
      ...MIG,
      elementOverrides: {
        "/DocumentTag/GrpHdrTag": { maxLength: 20 },
        "/DocumentTag/RateTag": { minOccurs: 0 },
      },
    }
    await saveMig(guide)
    render(<MigEditor migKey={getMigKey(guide)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    await user.click(screen.getByRole("checkbox", { name: /only changes/i }))
    // Both changed elements while the field scope is "any".
    expect(screen.getByRole("treeitem", { name: /GrpHdr/ })).toBeInTheDocument()
    expect(screen.getByRole("treeitem", { name: /Rate/ })).toBeInTheDocument()

    await user.selectOptions(
      screen.getByRole("combobox", { name: /changes to field/i }),
      "maxLength"
    )
    expect(screen.getByRole("treeitem", { name: /GrpHdr/ })).toBeInTheDocument()
    expect(
      screen.queryByRole("treeitem", { name: /Rate/ })
    ).not.toBeInTheDocument()
  })

  it("colours a node overridden only by a parent MIG in the inherited colour", async () => {
    const parent: MessageImplementationGuide = {
      id: "Base",
      name: "Base",
      version: "1.0",
      messageIdentifier: "pacs.008.001.10",
      elementOverrides: { "/DocumentTag/GrpHdrTag": { maxLength: 20 } },
    }
    const child: MessageImplementationGuide = {
      ...MIG,
      parent: { kind: "id", id: parent.id },
    }
    await saveMig(parent)
    await saveMig(child)
    render(<MigEditor migKey={getMigKey(child)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: /Document/ })

    const item = screen.getByRole("treeitem", { name: /GrpHdr/ })
    // The parent's layer-1 chip — and no ★, it isn't this MIG's own override.
    expect(within(item).getByTitle("Base 1.0")).toHaveTextContent("1")
    expect(within(item).queryByTitle("EPC Guide 1.0")).not.toBeInTheDocument()
  })

  it("chips an element whose only change is a constraint, and the constraint itself", async () => {
    const guide: MessageImplementationGuide = {
      ...MIG,
      elementOverrides: {
        "/DocumentTag": {
          additionalConstraints: { Mine: { definition: "" } },
        },
      },
    }
    await saveMig(guide)
    render(<MigEditor migKey={getMigKey(guide)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: /Document/ })

    // The rule has no row of its own, so its element's row carries the ★ chip
    // — the only place the tree can say this MIG changed something here.
    const doc = screen.getByRole("treeitem", { name: /Document/ })
    expect(within(doc).getByTitle("EPC Guide 1.0")).toHaveTextContent("★")
    // The added constraint carries it too, in the list.
    const con = ruleHeader(/constraint mine/i)
    expect(within(con).getByTitle("EPC Guide 1.0")).toHaveTextContent("★")
  })

  it("marks a disabled added constraint (`enabled: false`) in the list", async () => {
    const guide: MessageImplementationGuide = {
      ...MIG,
      elementOverrides: {
        "/DocumentTag": {
          additionalConstraints: { Mine: { definition: "", enabled: false } },
        },
      },
    }
    await saveMig(guide)
    render(<MigEditor migKey={getMigKey(guide)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: /Document/ })

    const con = ruleHeader(/constraint mine/i)
    expect(within(con).getByText("disabled")).toBeInTheDocument()
    expect(con.querySelector(".line-through")?.textContent).toContain("Mine")
  })

  it("tints a standard constraint this MIG overlays, leaving untouched ISO rules plain", async () => {
    const repo: ERepository = {
      businessAreas: [
        {
          name: "A",
          code: "a",
          definition: "",
          messages: [
            {
              name: "Msg",
              identifier: "pacs.008.001.10",
              shortCode: "pacs.008",
              rootElement: el("Document", {
                constraints: [
                  { name: "StdRule", definition: "d" },
                  { name: "Plain", definition: "d" },
                ],
              }),
            },
          ],
        },
      ],
    }
    const guide: MessageImplementationGuide = {
      ...MIG,
      elementOverrides: {
        "/DocumentTag": {
          constraintOverrides: { StdRule: { expression: "x > 0" } },
        },
      },
    }
    await saveMig(guide)
    render(<MigEditor migKey={getMigKey(guide)} repo={repo} />)
    await screen.findByRole("treeitem", { name: /Document/ })

    const overlaid = ruleHeader(/constraint stdrule/i)
    expect(within(overlaid).getByTitle("EPC Guide 1.0")).toHaveTextContent("★")
    const plain = ruleHeader(/constraint plain/i)
    expect(within(plain).queryByTitle("EPC Guide 1.0")).not.toBeInTheDocument()
  })

  it("shows an inherited (parent-MIG) constraint and overlays an expression on it", async () => {
    const user = userEvent.setup()
    const parent: MessageImplementationGuide = {
      id: "Base",
      name: "Base",
      version: "1.0",
      messageIdentifier: "pacs.008.001.10",
      elementOverrides: {
        "/DocumentTag": {
          additionalConstraints: { InhRule: { definition: "Inherited rule" } },
        },
      },
    }
    const child: MessageImplementationGuide = {
      ...MIG,
      parent: { kind: "id", id: parent.id },
    }
    await saveMig(parent)
    await saveMig(child)
    render(<MigEditor migKey={getMigKey(child)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    // The inherited constraint is visible (it isn't in this MIG's own overrides).
    await openRule(user, /constraint inhrule/i)
    const panel = screen.getByRole("region", { name: /constraint details/i })
    // It uses the overlay panel: no rename/delete, but an editable expression.
    expect(
      within(panel).queryByRole("button", { name: "Edit Constraint name" })
    ).not.toBeInTheDocument()
    expect(
      within(panel).queryByRole("button", { name: /delete constraint/i })
    ).not.toBeInTheDocument()

    await user.click(
      within(panel).getByRole("button", { name: "Edit Constraint expression" })
    )
    await user.type(
      within(panel).getByRole("textbox", { name: "Constraint expression" }),
      "Amt > 0"
    )
    await user.tab()

    // The overlay lands on the child MIG, keyed by the inherited rule's name.
    expect(
      (await loadMigByKey(getMigKey(child)))?.elementOverrides["/DocumentTag"]
        ?.constraintOverrides
    ).toEqual({ InhRule: { expression: "Amt > 0" } })
  })

  it("deletes an added constraint after confirming, cancelling is a no-op", async () => {
    const user = userEvent.setup()
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    // Add a constraint (it opens → constraint detail panel).
    await addConstraint(user)

    const deleteFromMenu = async () => {
      await user.click(
        screen.getByRole("button", { name: /constraint actions/i })
      )
      await user.click(await screen.findByRole("menuitem", { name: /delete/i }))
    }

    // Cancelling the confirm leaves the constraint in place.
    await deleteFromMenu()
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Cancel",
      })
    )
    expect(ruleHeader(/constraint new constraint$/i)).toBeInTheDocument()

    // Confirming removes it and selection falls back to the owning element,
    // whose panel now lists none.
    await deleteFromMenu()
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Delete",
      })
    )

    expect(
      screen.queryByRole("button", { name: /constraint new constraint$/i })
    ).not.toBeInTheDocument()
    expect(
      within(
        screen.getByRole("region", { name: /element details/i })
      ).getByText("Constraints (0)")
    ).toBeInTheDocument()
    expect(
      (await loadMigByKey(getMigKey(MIG)))?.elementOverrides["/DocumentTag"]
    ).toBeUndefined()
    expect(screen.getByRole("treeitem", { name: "Document" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
  })

  it("shows the parent MIG's value as the inherited baseline and resets to it", async () => {
    const user = userEvent.setup()
    const parent: MessageImplementationGuide = {
      id: "Base",
      name: "Base",
      version: "1",
      messageIdentifier: "pacs.008.001.10",
      elementOverrides: { "/DocumentTag/GrpHdrTag": { maxLength: 20 } },
    }
    const child: MessageImplementationGuide = {
      id: "Child",
      name: "Child",
      version: "1",
      messageIdentifier: "pacs.008.001.10",
      parent: { kind: "id", id: "Base" },
      elementOverrides: {},
    }
    await saveMig(parent)
    await saveMig(child)
    render(<MigEditor migKey={getMigKey(child)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })
    await user.click(screen.getByRole("treeitem", { name: "GrpHdr" }))
    const panel = screen.getByRole("region", { name: /element details/i })

    // Max length inherits the parent's 20 (not the ISO 35), flagged with the
    // parent's layer-1 chip whose tooltip names the contributing MIG.
    const inheritedChip = within(panel).getByLabelText(
      /inherited from Base 1: 20/i
    )
    expect(inheritedChip).toBeInTheDocument()
    expect(inheritedChip).toHaveTextContent("1")
    await user.click(
      within(panel).getByRole("button", { name: "Edit Max length" })
    )
    expect(
      within(panel).getByRole("spinbutton", { name: "Max length" })
    ).toHaveValue(20)

    // Override it here → its baseline (reset target) is still the inherited 20.
    const input = within(panel).getByRole("spinbutton", { name: "Max length" })
    await user.clear(input)
    await user.type(input, "15")
    await user.tab()
    expect(
      (await loadMigByKey(getMigKey(child)))?.elementOverrides[
        "/DocumentTag/GrpHdrTag"
      ]?.maxLength
    ).toBe(15)
    const ownChip = within(panel).getByLabelText(/overridden — inherited: 20/i)
    expect(ownChip).toBeInTheDocument()
    expect(ownChip).toHaveTextContent("★")

    // Reset drops the own override → back to inheriting the parent's 20.
    await user.click(within(panel).getByRole("button", { name: /^reset$/i }))
    expect(
      (await loadMigByKey(getMigKey(child)))?.elementOverrides[
        "/DocumentTag/GrpHdrTag"
      ]
    ).toBeUndefined()
    expect(
      within(panel).getByLabelText(/inherited from Base 1: 20/i)
    ).toBeInTheDocument()
  })

  it("shows Total/Fraction digits only for digit-bearing types and edits them", async () => {
    const user = userEvent.setup()
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    // GrpHdr (Text) has no digits facet.
    await user.click(screen.getByRole("treeitem", { name: "GrpHdr" }))
    expect(
      within(
        screen.getByRole("region", { name: /element details/i })
      ).queryByRole("button", {
        name: "Edit Total digits",
      })
    ).not.toBeInTheDocument()

    // Rate (baseType Rate) does — edit its fraction digits.
    await user.click(screen.getByRole("treeitem", { name: "Rate" }))
    const panel = screen.getByRole("region", { name: /element details/i })
    expect(
      within(panel).getByRole("button", { name: "Edit Total digits" })
    ).toBeInTheDocument()
    await user.click(
      within(panel).getByRole("button", { name: "Edit Fraction digits" })
    )
    const input = within(panel).getByRole("spinbutton", {
      name: "Fraction digits",
    })
    await user.clear(input)
    await user.type(input, "2")
    await user.tab()
    expect(
      (await loadMigByKey(getMigKey(MIG)))?.elementOverrides[
        "/DocumentTag/RateTag"
      ]?.fractionDigits
    ).toBe(2)
  })

  it("warns when fraction digits are raised above the original (loosening)", async () => {
    const user = userEvent.setup()
    const repo: ERepository = {
      businessAreas: [
        {
          name: "A",
          code: "a",
          definition: "",
          messages: [
            {
              name: "Msg",
              identifier: "pacs.008.001.10",
              shortCode: "pacs.008",
              rootElement: el("Document", {
                elements: [
                  el("Amt", { baseType: "Amount", fractionDigits: 2 }),
                ],
              }),
            },
          ],
        },
      ],
    }
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={repo} />)
    await screen.findByRole("treeitem", { name: "Document" })
    await user.click(screen.getByRole("treeitem", { name: "Amt" }))
    const panel = screen.getByRole("region", { name: /element details/i })

    // No warning at the original 2 fraction digits.
    expect(within(panel).queryByRole("alert")).not.toBeInTheDocument()

    // Raise it to 5 → loosens, so a warning appears.
    await user.click(
      within(panel).getByRole("button", { name: "Edit Fraction digits" })
    )
    const input = within(panel).getByRole("spinbutton", {
      name: "Fraction digits",
    })
    await user.clear(input)
    await user.type(input, "5")
    await user.tab()
    expect(within(panel).getByRole("alert")).toHaveTextContent(
      /looser than the original/i
    )
  })

  it("warns when a limit is removed, and not once it is reset", async () => {
    const user = userEvent.setup()
    const repo: ERepository = {
      businessAreas: [
        {
          name: "A",
          code: "a",
          definition: "",
          messages: [
            {
              name: "Msg",
              identifier: "pacs.008.001.10",
              shortCode: "pacs.008",
              rootElement: el("Document", {
                elements: [
                  el("Amt", { baseType: "Amount", fractionDigits: 2 }),
                ],
              }),
            },
          ],
        },
      ],
    }
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={repo} />)
    await screen.findByRole("treeitem", { name: "Document" })
    await user.click(screen.getByRole("treeitem", { name: "Amt" }))
    const panel = screen.getByRole("region", { name: /element details/i })

    // Emptying the field stores `null` — no limit at all, looser than 2.
    await user.click(
      within(panel).getByRole("button", { name: "Edit Fraction digits" })
    )
    await user.clear(
      within(panel).getByRole("spinbutton", { name: "Fraction digits" })
    )
    await user.tab()
    expect(within(panel).getByRole("alert")).toHaveTextContent(
      /looser than the original: the fraction digits limit of 2 is removed/i
    )

    // A reset drops the override, so there is nothing left to warn about.
    await user.click(within(panel).getByRole("button", { name: /reset/i }))
    expect(within(panel).queryByRole("alert")).not.toBeInTheDocument()
  })

  it("warns when min occurs drops below the original", async () => {
    const user = userEvent.setup()
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })
    await user.click(screen.getByRole("treeitem", { name: "GrpHdr" }))
    const panel = screen.getByRole("region", { name: /element details/i })

    expect(within(panel).queryByRole("alert")).not.toBeInTheDocument()
    await user.click(
      within(panel).getByRole("button", { name: "Edit Min occurs" })
    )
    const input = within(panel).getByRole("spinbutton", { name: "Min occurs" })
    await user.clear(input)
    await user.type(input, "0")
    await user.tab()
    expect(within(panel).getByRole("alert")).toHaveTextContent(
      /min occurs 0 is below 1/i
    )
  })

  it("flags a pattern that isn't a valid regular expression", async () => {
    const user = userEvent.setup()
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })
    await user.click(screen.getByRole("treeitem", { name: "GrpHdr" }))
    const panel = screen.getByRole("region", { name: /element details/i })

    await user.click(
      within(panel).getByRole("button", { name: "Edit Pattern" })
    )
    // An unbalanced group — invalid regex (brackets are special to user-event).
    await user.type(
      within(panel).getByRole("textbox", { name: "Pattern" }),
      "("
    )
    await user.tab()
    expect(within(panel).getByRole("alert")).toHaveTextContent(
      /invalid pattern/i
    )
  })

  it("shows Min/Max length only for length-bearing types and edits them", async () => {
    const user = userEvent.setup()
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })
    const panel = screen.getByRole("region", { name: /element details/i })

    // The root (Document) has no base type → no length fields.
    expect(
      within(panel).queryByRole("button", { name: "Edit Max length" })
    ).not.toBeInTheDocument()

    // GrpHdr is a Text type → length fields appear. (The panel remounts per
    // selection, so re-query it after navigating.)
    await user.click(screen.getByRole("treeitem", { name: "GrpHdr" }))
    const grpPanel = screen.getByRole("region", { name: /element details/i })
    await user.click(
      within(grpPanel).getByRole("button", { name: "Edit Max length" })
    )
    const maxLen = within(grpPanel).getByRole("spinbutton", {
      name: "Max length",
    })
    await user.clear(maxLen)
    await user.type(maxLen, "20")
    await user.tab()

    expect(
      (await loadMigByKey(getMigKey(MIG)))?.elementOverrides[
        "/DocumentTag/GrpHdrTag"
      ]?.maxLength
    ).toBe(20)
  })

  it("shows Min/Max inclusive for numeric types and accepts decimals", async () => {
    const user = userEvent.setup()
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    // The root (Document) has no base type → no inclusive fields.
    const rootPanel = screen.getByRole("region", { name: /element details/i })
    expect(
      within(rootPanel).queryByRole("button", { name: "Edit Max inclusive" })
    ).not.toBeInTheDocument()

    // Rate is a Rate type → inclusive fields appear and accept a decimal.
    await user.click(screen.getByRole("treeitem", { name: "Rate" }))
    const panel = screen.getByRole("region", { name: /element details/i })
    await user.click(
      within(panel).getByRole("button", { name: "Edit Max inclusive" })
    )
    const maxIncl = within(panel).getByRole("spinbutton", {
      name: "Max inclusive",
    })
    await user.clear(maxIncl)
    await user.type(maxIncl, "99.99")
    await user.tab()

    expect(
      (await loadMigByKey(getMigKey(MIG)))?.elementOverrides[
        "/DocumentTag/RateTag"
      ]?.maxInclusive
    ).toBe(99.99)
  })

  it("edits a pattern override for pattern-bearing types", async () => {
    const user = userEvent.setup()
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    // The root (Document) has no base type → no pattern field.
    const rootPanel = screen.getByRole("region", { name: /element details/i })
    expect(
      within(rootPanel).queryByRole("button", { name: "Edit Pattern" })
    ).not.toBeInTheDocument()

    // GrpHdr is a Text type → pattern field appears.
    await user.click(screen.getByRole("treeitem", { name: "GrpHdr" }))
    const panel = screen.getByRole("region", { name: /element details/i })
    await user.click(
      within(panel).getByRole("button", { name: "Edit Pattern" })
    )
    // Note: userEvent treats { and [ as special, so use a brace-free regex.
    await user.type(
      within(panel).getByRole("textbox", { name: "Pattern" }),
      "\\d\\d\\d"
    )
    await user.tab()

    expect(
      (await loadMigByKey(getMigKey(MIG)))?.elementOverrides[
        "/DocumentTag/GrpHdrTag"
      ]?.pattern
    ).toBe("\\d\\d\\d")
  })

  it("edits allowed values for code sets", async () => {
    const user = userEvent.setup()
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    // The root (Document) has no base type → no allowed-values editor.
    const rootPanel = screen.getByRole("region", { name: /element details/i })
    expect(
      within(rootPanel).queryByRole("textbox", {
        name: /add to allowed values/i,
      })
    ).not.toBeInTheDocument()

    // Sts is a CodeSet → its inherited codes are editable; enter edit, remove one.
    await user.click(screen.getByRole("treeitem", { name: "Sts" }))
    const panel = screen.getByRole("region", { name: /element details/i })
    await user.click(
      within(panel).getByRole("button", { name: "Edit Allowed values" })
    )
    await user.click(within(panel).getByRole("button", { name: "Remove INAC" }))
    expect(
      (await loadMigByKey(getMigKey(MIG)))?.elementOverrides[
        "/DocumentTag/StsTag"
      ]?.allowedValues
    ).toEqual(["ACTV"])

    // Add a custom value (Enter adds, avoiding the per-list Add buttons).
    await user.type(
      within(panel).getByRole("textbox", { name: /add to allowed values/i }),
      "PEND{Enter}"
    )
    expect(
      (await loadMigByKey(getMigKey(MIG)))?.elementOverrides[
        "/DocumentTag/StsTag"
      ]?.allowedValues
    ).toEqual(["ACTV", "PEND"])
  })

  it("edits examples for simple types", async () => {
    const user = userEvent.setup()
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    // The root (Document) is a complex type → no examples editor.
    const rootPanel = screen.getByRole("region", { name: /element details/i })
    expect(
      within(rootPanel).queryByRole("textbox", { name: /add to examples/i })
    ).not.toBeInTheDocument()

    // Rate is a simple type → its inherited examples are editable; enter edit, remove one.
    await user.click(screen.getByRole("treeitem", { name: "Rate" }))
    const panel = screen.getByRole("region", { name: /element details/i })
    await user.click(
      within(panel).getByRole("button", { name: "Edit Examples" })
    )
    await user.click(within(panel).getByRole("button", { name: "Remove 2.0" }))
    expect(
      (await loadMigByKey(getMigKey(MIG)))?.elementOverrides[
        "/DocumentTag/RateTag"
      ]?.examples
    ).toEqual(["1.5"])
  })

  it("flags allowed values that violate the length facet", async () => {
    const user = userEvent.setup()
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    // GrpHdr is Text with maxLength 35.
    await user.click(screen.getByRole("treeitem", { name: "GrpHdr" }))
    const panel = screen.getByRole("region", { name: /element details/i })
    await user.click(
      within(panel).getByRole("button", { name: "Edit Allowed values" })
    )
    const input = within(panel).getByRole("textbox", {
      name: /add to allowed values/i,
    })

    await user.type(input, "x".repeat(40))
    // Live warning while typing the (too-long) draft value.
    expect(
      within(panel).getByText(/longer than max length 35/i)
    ).toBeInTheDocument()

    await user.keyboard("{Enter}")
    // Once added, the offending chip carries the warning as a tooltip.
    await user.hover(within(panel).getByText("x".repeat(40)))
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      /longer than max length 35/i
    )
  })

  it("flags examples that exceed the fraction-digits facet", async () => {
    const user = userEvent.setup()
    const repo: ERepository = {
      businessAreas: [
        {
          name: "A",
          code: "a",
          definition: "",
          messages: [
            {
              name: "Msg",
              identifier: "pacs.008.001.10",
              shortCode: "pacs.008",
              rootElement: el("Document", {
                elements: [
                  el("Amt", { baseType: "Amount", fractionDigits: 2 }),
                ],
              }),
            },
          ],
        },
      ],
    }
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={repo} />)
    await screen.findByRole("treeitem", { name: "Document" })
    await user.click(screen.getByRole("treeitem", { name: "Amt" }))
    const panel = screen.getByRole("region", { name: /element details/i })

    await user.click(
      within(panel).getByRole("button", { name: "Edit Examples" })
    )
    await user.type(
      within(panel).getByRole("textbox", { name: /add to examples/i }),
      "1.234"
    )
    expect(
      within(panel).getByText(/more than 2 fraction digits/i)
    ).toBeInTheDocument()
  })

  it("surfaces consistency diagnostics in the banner/drawer", async () => {
    const user = userEvent.setup()
    // minLength 10 > maxLength 5 → an empty range (a consistency issue).
    await saveMig({
      ...MIG,
      elementOverrides: {
        "/DocumentTag/GrpHdrTag": { minLength: 10, maxLength: 5 },
      },
    })
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    await user.click(
      screen.getByRole("button", { name: /this mig has 1 issue/i })
    )
    const region = screen.getByRole("region", {
      name: /consistency diagnostics/i,
    })
    expect(
      within(region).getByText(/max 5 is below min 10/i)
    ).toBeInTheDocument()
    expect(within(region).getByText("GrpHdr")).toBeInTheDocument()

    // Clicking a diagnostic selects its element in the tree.
    await user.click(within(region).getByRole("button", { name: /grphdr/i }))
    expect(screen.getByRole("treeitem", { name: "GrpHdr" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
  })

  it("reports an orphan override path, with no tree node to jump to", async () => {
    const user = userEvent.setup()
    await saveMig({
      ...MIG,
      elementOverrides: { "/DocumentTag/GoneTag": { maxLength: 5 } },
    })
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    await user.click(
      screen.getByRole("button", { name: /this mig has 1 issue/i })
    )
    const region = screen.getByRole("region", {
      name: /consistency diagnostics/i,
    })
    expect(
      within(region).getByText(/this override has no effect/i)
    ).toBeInTheDocument()
    // The path isn't in the message, so the row body is text, not a jump-to
    // button — Remove is the only thing to click.
    const rows = within(region).getByRole("list", { name: "Diagnostics" })
    const buttons = within(rows).getAllByRole("button")
    expect(buttons).toHaveLength(1)
    expect(buttons[0]).toHaveAccessibleName(/remove the orphaned override/i)
  })

  it("reports a parent targeting another message version", async () => {
    const user = userEvent.setup()
    // Only an import can produce this: the parent picker offers same-message
    // MIGs only.
    const parent: MessageImplementationGuide = {
      id: "base",
      name: "Base",
      version: "1.0",
      messageIdentifier: "pacs.008.001.08",
      elementOverrides: {},
    }
    await saveMig(parent)
    await saveMig({ ...MIG, parent: { kind: "id", id: parent.id } })
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    await user.click(
      screen.getByRole("button", { name: /this mig has 1 issue/i })
    )
    const region = screen.getByRole("region", {
      name: /consistency diagnostics/i,
    })
    expect(
      within(region).getByText(
        /Base:1\.0 targets pacs\.008\.001\.08, not pacs\.008\.001\.10/
      )
    ).toBeInTheDocument()
    // MIG-level: no path, so nothing to jump to and nothing to remove.
    const rows = within(region).getByRole("list", { name: "Diagnostics" })
    expect(within(rows).queryAllByRole("button")).toHaveLength(0)
  })

  it("removes an orphaned override path from the banner, undoably", async () => {
    const user = userEvent.setup()
    await saveMig({
      ...MIG,
      elementOverrides: {
        "/DocumentTag/GoneTag": { maxLength: 5 },
        "/DocumentTag/GrpHdrTag": { maxLength: 20 },
      },
    })
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    await user.click(
      screen.getByRole("button", { name: /this mig has 1 issue/i })
    )
    await user.click(
      screen.getByRole("button", { name: /remove the orphaned override/i })
    )

    // The banner is gone — the orphan was the only issue — and only the
    // orphaned path was dropped.
    expect(
      screen.queryByRole("button", { name: /this mig has/i })
    ).not.toBeInTheDocument()
    expect((await loadMigByKey(getMigKey(MIG)))!.elementOverrides).toEqual({
      "/DocumentTag/GrpHdrTag": { maxLength: 20 },
    })

    await user.click(screen.getByRole("button", { name: "Undo" }))
    expect(
      await screen.findByRole("button", { name: /this mig has 1 issue/i })
    ).toBeInTheDocument()
  })

  it("removes an orphaned rule overlay, leaving the element's own override", async () => {
    const user = userEvent.setup()
    // GrpHdr carries no standard constraints, so any overlay on it is orphaned.
    await saveMig({
      ...MIG,
      elementOverrides: {
        "/DocumentTag/GrpHdrTag": {
          maxLength: 20,
          constraintOverrides: { Nope: { disabled: true } },
        },
      },
    })
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    await user.click(
      screen.getByRole("button", { name: /this mig has 1 issue/i })
    )
    await user.click(
      screen.getByRole("button", {
        name: /remove the orphaned "Nope" overlay/i,
      })
    )

    expect((await loadMigByKey(getMigKey(MIG)))!.elementOverrides).toEqual({
      "/DocumentTag/GrpHdrTag": { maxLength: 20 },
    })
  })

  it("renames an added rule out of a clash with a standard one, from the banner", async () => {
    const user = userEvent.setup()
    const repo: ERepository = {
      businessAreas: [
        {
          name: "A",
          code: "a",
          definition: "",
          messages: [
            {
              name: "Msg",
              identifier: "pacs.008.001.10",
              shortCode: "pacs.008",
              rootElement: el("Document", {
                constraints: [{ name: "StdRule", definition: "Spec rule" }],
              }),
            },
          ],
        },
      ],
    }
    // Only an import (or a newer repository) can leave this behind: the
    // editor never offers a taken name.
    await saveMig({
      ...MIG,
      elementOverrides: {
        "/DocumentTag": {
          additionalConstraints: { StdRule: { definition: "Mine" } },
        },
      },
    })
    render(<MigEditor migKey={getMigKey(MIG)} repo={repo} />)
    await screen.findByRole("treeitem", { name: "Document" })

    await user.click(
      screen.getByRole("button", { name: /this mig has 1 issue/i })
    )
    await user.click(
      screen.getByRole("button", {
        name: /rename the added "StdRule" rule/i,
      })
    )

    // The rule keeps its content under the next free name, and the banner —
    // the clash was the only issue — is gone.
    expect(
      screen.queryByRole("button", { name: /this mig has/i })
    ).not.toBeInTheDocument()
    expect((await loadMigByKey(getMigKey(MIG)))!.elementOverrides).toEqual({
      "/DocumentTag": {
        additionalConstraints: { "StdRule 2": { definition: "Mine" } },
      },
    })
    expect(
      await screen.findByRole("button", { name: "Constraint StdRule 2" })
    ).toBeInTheDocument()
  })

  it("excludes loosening warnings from the consistency banner", async () => {
    // GrpHdr maxLength 35 → overriding to 50 loosens it — advisory, not a banner
    // issue (it's still flagged inline on the field).
    await saveMig({
      ...MIG,
      elementOverrides: { "/DocumentTag/GrpHdrTag": { maxLength: 50 } },
    })
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    expect(
      screen.queryByRole("region", { name: /consistency diagnostics/i })
    ).not.toBeInTheDocument()
  })

  it("shows no consistency banner for a clean MIG", async () => {
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })
    expect(
      screen.queryByRole("region", { name: /consistency diagnostics/i })
    ).not.toBeInTheDocument()
  })

  it("validates a pasted message instance and navigates from a violation", async () => {
    const user = userEvent.setup()
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    await clickMenuItem(user, /validate instance/i)
    const dialog = await screen.findByRole("dialog")
    // An empty Document → every required child is missing.
    await user.type(
      within(dialog).getByRole("textbox", { name: /message xml/i }),
      "<DocumentTag></DocumentTag>"
    )
    await user.click(
      within(dialog).getByRole("button", { name: /^validate$/i })
    )

    const results = within(dialog).getByRole("region", {
      name: /validation results/i,
    })
    const grpHdr = within(results).getByRole("button", {
      name: /grphdr.*minimum is 1/i,
    })
    await user.click(grpHdr)

    // Clicking the violation closes the dialog and selects its element.
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    expect(screen.getByRole("treeitem", { name: "GrpHdr" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
  })

  it("declares custom property names in metadata and edits per-element values", async () => {
    const user = userEvent.setup()
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })
    const meta = screen.getByRole("region", { name: /mig metadata/i })
    const panel = screen.getByRole("region", { name: /element details/i })

    // No names yet → no annotations section in the detail panel.
    expect(within(panel).queryByText("Annotations")).not.toBeInTheDocument()

    // Declare a shared element-annotation name in the metadata block.
    await user.click(
      within(meta).getByRole("button", { name: "Edit Element annotations" })
    )
    await user.type(
      within(meta).getByRole("textbox", {
        name: /add to element annotations/i,
      }),
      "Usage"
    )
    await user.keyboard("{Enter}")
    expect(
      (await loadMigByKey(getMigKey(MIG)))?.elementAnnotationNames
    ).toEqual(["Usage"])

    // Its value field now appears in the detail panel; set this element's value.
    await user.click(
      within(panel).getByRole("button", { name: "Edit Usage value" })
    )
    await user.type(
      within(panel).getByRole("textbox", { name: "Usage value" }),
      "debit only"
    )
    await user.tab()
    expect(
      (await loadMigByKey(getMigKey(MIG)))?.elementOverrides["/DocumentTag"]
        ?.annotations
    ).toEqual({ Usage: "debit only" })

    // Removing the name in metadata drops it everywhere (cascades to overrides).
    await user.click(
      within(meta).getByRole("button", { name: "Edit Element annotations" })
    )
    await user.click(within(meta).getByRole("button", { name: "Remove Usage" }))
    const saved = await loadMigByKey(getMigKey(MIG))
    expect(saved?.elementAnnotationNames).toBeUndefined()
    expect(saved?.elementOverrides["/DocumentTag"]).toBeUndefined()
  })

  it("shows inherited element-annotation values with provenance, limited to the MIG's own declared names", async () => {
    const user = userEvent.setup()
    // The parent declares three names and sets values; the child declares only
    // two of them and overrides one. Only the child's own names are shown.
    const parent: MessageImplementationGuide = {
      id: "Base",
      name: "Base",
      version: "1.0",
      messageIdentifier: "pacs.008.001.10",
      elementAnnotationNames: ["Owner", "Usage", "Extra"],
      elementOverrides: {
        "/DocumentTag/GrpHdrTag": {
          annotations: { Owner: "ops", Usage: "credit", Extra: "parent-extra" },
        },
      },
    }
    const child: MessageImplementationGuide = {
      ...MIG,
      parent: { kind: "id", id: parent.id },
      elementAnnotationNames: ["Owner", "Usage"],
      elementOverrides: {
        "/DocumentTag/GrpHdrTag": { annotations: { Owner: "mine" } },
      },
    }
    await saveMig(parent)
    await saveMig(child)
    render(<MigEditor migKey={getMigKey(child)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })
    await user.click(screen.getByRole("treeitem", { name: "GrpHdr" }))
    const panel = screen.getByRole("region", { name: /element details/i })

    // Owner is overridden here (over the parent's "ops") → the ★ chip; the
    // tooltip names the MIG the baseline comes from.
    expect(
      within(panel).getByLabelText("Overridden — inherited: ops (Base 1.0)", {
        exact: false,
      })
    ).toHaveTextContent("★")
    expect(within(panel).getByText("mine")).toBeInTheDocument()
    // Usage is inherited from the parent → the parent's layer-1 chip, value shown.
    expect(
      within(panel).getByLabelText("Inherited from Base 1.0: credit", {
        exact: false,
      })
    ).toHaveTextContent("1")
    expect(within(panel).getByText("credit")).toBeInTheDocument()
    // "Extra" is declared only by the parent — the child doesn't list it, so its
    // field (and inherited value) are hidden.
    expect(within(panel).queryByText("Extra")).not.toBeInTheDocument()
    expect(within(panel).queryByText("parent-extra")).not.toBeInTheDocument()
  })

  it("shows and overrides an inherited constraint's annotation with provenance", async () => {
    const user = userEvent.setup()
    // The parent adds a constraint carrying a Severity annotation; the child
    // inherits the constraint and declares Severity in its own names.
    const parent: MessageImplementationGuide = {
      id: "Base",
      name: "Base",
      version: "1.0",
      messageIdentifier: "pacs.008.001.10",
      constraintAnnotationNames: ["Severity"],
      elementOverrides: {
        "/DocumentTag": {
          additionalConstraints: {
            R1: {
              definition: "inherited rule",
              annotations: { Severity: "high" },
            },
          },
        },
      },
    }
    const child: MessageImplementationGuide = {
      ...MIG,
      parent: { kind: "id", id: parent.id },
      constraintAnnotationNames: ["Severity"],
      elementOverrides: {},
    }
    await saveMig(parent)
    await saveMig(child)
    render(<MigEditor migKey={getMigKey(child)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    // Select the inherited constraint → the standard/inherited detail panel.
    await openRule(user, "Constraint R1")
    const panel = await screen.findByRole("region", {
      name: /constraint details/i,
    })

    // Severity is inherited from the parent → the parent's layer-1 chip naming the
    // declaring MIG, value shown.
    expect(
      within(panel).getByLabelText("Inherited from Base 1.0: high", {
        exact: false,
      })
    ).toHaveTextContent("1")
    expect(within(panel).getByText("high")).toBeInTheDocument()

    // Override it for this MIG — stored on the constraint overlay's annotations.
    await user.click(
      within(panel).getByRole("button", { name: "Edit Severity value" })
    )
    const input = within(panel).getByRole("textbox", { name: "Severity value" })
    await user.clear(input)
    await user.type(input, "low")
    await user.tab()

    expect(
      (await loadMigByKey(getMigKey(child)))?.elementOverrides["/DocumentTag"]
        ?.constraintOverrides?.R1?.annotations
    ).toEqual({ Severity: "low" })
    // Now overridden here → the ★ chip, with the inherited value as baseline.
    expect(
      within(panel).getByLabelText("Overridden — inherited: high (Base 1.0)", {
        exact: false,
      })
    ).toHaveTextContent("★")
  })

  it("declares constraint-annotation names in metadata and edits per-constraint values", async () => {
    const user = userEvent.setup()
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })
    const meta = screen.getByRole("region", { name: /mig metadata/i })

    // Add a constraint (it opens → constraint detail panel).
    await addConstraint(user)
    const panel = await screen.findByRole("region", {
      name: /constraint details/i,
    })

    // No constraint-annotation names yet → no annotations section in the panel.
    expect(within(panel).queryByText("Annotations")).not.toBeInTheDocument()

    // Declare a constraint-annotation name — its own list, separate from elements.
    await user.click(
      within(meta).getByRole("button", { name: "Edit Constraint annotations" })
    )
    await user.type(
      within(meta).getByRole("textbox", {
        name: /add to constraint annotations/i,
      }),
      "Severity"
    )
    await user.keyboard("{Enter}")
    const declared = await loadMigByKey(getMigKey(MIG))
    expect(declared?.constraintAnnotationNames).toEqual(["Severity"])
    expect(declared?.elementAnnotationNames).toBeUndefined()

    // The value field appears in the constraint panel; set this constraint's value.
    await user.click(
      within(panel).getByRole("button", { name: "Edit Severity value" })
    )
    await user.type(
      within(panel).getByRole("textbox", { name: "Severity value" }),
      "high"
    )
    await user.tab()
    expect(
      (await loadMigByKey(getMigKey(MIG)))?.elementOverrides["/DocumentTag"]
        ?.additionalConstraints
    ).toEqual({
      "New constraint": {
        definition: "",
        annotations: { Severity: "high" },
      },
    })
    // The set value is this MIG's own → the ★ chip (an added constraint is
    // wholly this MIG's, so there is no inherited baseline to blame).
    expect(within(panel).getByTitle("Set by this MIG")).toHaveTextContent("★")

    // Removing the name strips the value but leaves the constraint in place.
    await user.click(
      within(meta).getByRole("button", { name: "Edit Constraint annotations" })
    )
    await user.click(
      within(meta).getByRole("button", { name: "Remove Severity" })
    )
    const saved = await loadMigByKey(getMigKey(MIG))
    expect(saved?.constraintAnnotationNames).toBeUndefined()
    expect(
      saved?.elementOverrides["/DocumentTag"]?.additionalConstraints
    ).toEqual({ "New constraint": { definition: "" } })
  })

  it("keeps the metadata closed behind a summary until Properties is opened", async () => {
    localStorage.clear()
    const user = userEvent.setup()
    const parent: MessageImplementationGuide = {
      id: "Base",
      name: "Base",
      version: "1.0",
      messageIdentifier: "pacs.008.001.10",
      elementOverrides: {},
    }
    await saveMig(parent)
    await saveMig({
      ...MIG,
      parent: { kind: "id", id: parent.id },
      description: "Rules for\nthe community",
      elementAnnotationNames: ["Usage", "Note"],
      constraintAnnotationNames: ["Severity"],
    })
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })
    const meta = screen.getByRole("region", { name: /mig metadata/i })

    // Closed: no fields, but the row says what is inside.
    const toggle = within(meta).getByRole("button", { name: /^properties/i })
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    expect(toggle).toHaveTextContent(
      "parent Base 1.0 · 2 element annotations · 1 constraint annotation"
    )
    expect(
      within(meta).queryByRole("button", { name: "Edit Element annotations" })
    ).toBeNull()
    // The description is not one of them: it stays visible above the row.
    expect(within(meta).getByText(/Rules for\s+the community/)).toBeVisible()
    expect(
      within(meta).getByRole("button", { name: "Edit Description" })
    ).toBeInTheDocument()

    // Opened, the fields take the row's place; a link under them closes it,
    // and inherits the keyboard focus the vanished row had.
    await user.click(toggle)
    expect(
      within(meta).queryByRole("button", { name: /^properties/i })
    ).toBeNull()
    expect(
      within(meta).getByRole("button", { name: "Edit Element annotations" })
    ).toBeInTheDocument()
    const hide = within(meta).getByRole("button", { name: "Hide properties" })
    expect(hide).toHaveAttribute("aria-expanded", "true")
    expect(hide).toHaveFocus()

    // Being open is remembered for the next editor that mounts — which does
    // not grab focus for the link on arrival.
    cleanup()
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })
    const remembered = screen.getByRole("button", { name: "Hide properties" })
    expect(remembered).not.toHaveFocus()

    // Closing brings the summary row back, focused.
    await user.click(remembered)
    expect(screen.getByRole("button", { name: /^properties/i })).toHaveFocus()
    expect(
      screen.queryByRole("button", { name: "Edit Element annotations" })
    ).toBeNull()
  })

  it("names an unloaded parent on the closed Properties row", async () => {
    localStorage.clear()
    await saveMig({
      ...MIG,
      id: "child",
      name: "Child",
      parent: { kind: "key", key: "Ghost:1.0" },
    })
    render(<MigEditor migKey="Child:1.0" repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    expect(
      screen.getByRole("button", { name: /^properties/i })
    ).toHaveTextContent(/parent .*Ghost.* \(not loaded\)/)
  })

  it("re-versions the MIG from the header as one record update, and re-routes", async () => {
    const user = userEvent.setup()
    const child: MessageImplementationGuide = {
      id: "Child",
      name: "Child",
      version: "1",
      messageIdentifier: "pacs.008.001.10",
      parent: { kind: "id", id: "EPC Guide" },
      elementOverrides: {},
    }
    await saveMig(MIG)
    await saveMig(child)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })
    // The version sits on the title line, not in the metadata block.
    const meta = screen.getByRole("region", { name: /mig metadata/i })
    expect(
      within(meta).queryByRole("button", { name: "Edit Version" })
    ).toBeNull()

    await user.click(screen.getByRole("button", { name: "Edit Version" }))
    const input = screen.getByRole("textbox", { name: "Version" })
    await user.clear(input)
    await user.type(input, "2.0")
    await user.tab()

    await waitFor(async () => {
      // Stored under the new key; the old key is gone.
      expect(await loadMigByKey("EPC Guide:2.0")).toMatchObject({
        version: "2.0",
      })
    })
    expect(await loadMigByKey("EPC Guide:1.0")).toBeNull()
    // The record kept its id, so the child's link needed no rewrite at all.
    expect((await loadMigByKey("Child:1"))?.parent).toEqual({
      kind: "id",
      id: "EPC Guide",
    })
    expect(window.location.hash).toBe("#mig/EPC%20Guide%3A2.0")
  })

  it("renames the MIG from the header title, repointing children and re-routing", async () => {
    const user = userEvent.setup()
    const child: MessageImplementationGuide = {
      id: "Child",
      name: "Child",
      version: "1",
      messageIdentifier: "pacs.008.001.10",
      parent: { kind: "id", id: "EPC Guide" },
      elementOverrides: {},
    }
    await saveMig(MIG)
    await saveMig(child)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    await user.click(screen.getByRole("button", { name: "Edit MIG name" }))
    const input = screen.getByRole("textbox", { name: "MIG name" })
    await user.clear(input)
    await user.type(input, "Header Renamed")
    await user.tab()

    await waitFor(async () => {
      expect(await loadMigByKey("Header Renamed:1.0")).toMatchObject({
        name: "Header Renamed",
      })
    })
    expect(await loadMigByKey("EPC Guide:1.0")).toBeNull()
    expect((await loadMigByKey("Child:1"))?.parent).toEqual({
      kind: "id",
      id: "EPC Guide",
    })
    expect(window.location.hash).toBe("#mig/Header%20Renamed%3A1.0")
  })

  it("snapshots an edit into history, which a rename leaves in place", async () => {
    const user = userEvent.setup()
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    // Edit the description — a pending revision burst.
    await user.click(screen.getByRole("button", { name: "Edit Description" }))
    await user.type(
      screen.getByRole("textbox", { name: "Description" }),
      "hello"
    )
    await user.tab()

    // Rename via the header → flushes the burst before the route moves.
    await user.click(screen.getByRole("button", { name: "Edit MIG name" }))
    const input = screen.getByRole("textbox", { name: "MIG name" })
    await user.clear(input)
    await user.type(input, "Renamed")
    await user.tab()

    await waitFor(async () => {
      // History hangs off the stable id, so the rename didn't move it.
      const revs = await loadRevisions(MIG.id)
      // Baseline (as opened) + the description edit.
      expect(revs.map((r) => r.summary)).toEqual(["Initial", "description"])
    })
  })

  it("surfaces a header rename collision inline", async () => {
    const user = userEvent.setup()
    const taken: MessageImplementationGuide = {
      id: "Taken",
      name: "Taken",
      version: "1.0",
      messageIdentifier: "pacs.008.001.10",
      elementOverrides: {},
    }
    await saveMig(MIG)
    await saveMig(taken)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    await user.click(screen.getByRole("button", { name: "Edit MIG name" }))
    const input = screen.getByRole("textbox", { name: "MIG name" })
    await user.clear(input)
    await user.type(input, "Taken")
    await user.tab()

    expect(await screen.findByText(/already exists/i)).toBeInTheDocument()
    expect(await loadMigByKey("EPC Guide:1.0")).toMatchObject({
      name: "EPC Guide",
    })
  })

  it("surfaces a rename whose write failed, leaving the MIG where it was", async () => {
    const user = userEvent.setup()
    const logged = vi.spyOn(console, "error").mockImplementation(() => {})
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    vi.mocked(updateMig).mockRejectedValueOnce(new Error("QuotaExceededError"))

    await user.click(screen.getByRole("button", { name: "Edit MIG name" }))
    const input = screen.getByRole("textbox", { name: "MIG name" })
    await user.clear(input)
    await user.type(input, "Renamed")
    await user.tab()

    // The failure reaches the user rather than escaping as an unhandled
    // rejection: the callers only read the resolved value.
    expect(
      await screen.findByText(/rename could not be saved/i)
    ).toBeInTheDocument()

    // And the rename is fully undone — nothing stored, and no re-route.
    expect(await loadMigByKey("Renamed:1.0")).toBeNull()
    expect(await loadMigByKey("EPC Guide:1.0")).toMatchObject({
      name: "EPC Guide",
    })
    expect(window.location.hash).toBe("")
    logged.mockRestore()
  })

  it("offers same-message MIGs as parents and autosaves the choice", async () => {
    const user = userEvent.setup()
    const base: MessageImplementationGuide = {
      ...MIG,
      id: "base",
      name: "Base",
    }
    await saveMig(base)
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    // Parent MIG is view-only until the pencil reveals the select.
    await user.click(screen.getByRole("button", { name: /edit parent mig/i }))
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Parent MIG" }),
      "base"
    )

    const saved = await loadMigByKey(getMigKey(MIG))
    expect(saved?.parent).toEqual({ kind: "id", id: "base" })
  })

  it("links the parent MIG name to its page", async () => {
    const parent: MessageImplementationGuide = {
      id: "Base",
      name: "Base",
      version: "1.0",
      messageIdentifier: "pacs.008.001.10",
      elementOverrides: {},
    }
    const child: MessageImplementationGuide = {
      ...MIG,
      parent: { kind: "id", id: parent.id },
    }
    await saveMig(parent)
    await saveMig(child)
    render(<MigEditor migKey={getMigKey(child)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })
    const meta = screen.getByRole("region", { name: /mig metadata/i })

    const link = within(meta).getByRole("link", { name: "Base 1.0" })
    expect(link).toHaveAttribute("href", "#mig/Base%3A1.0")
  })

  it("warns when the parent MIG isn't loaded", async () => {
    const child: MessageImplementationGuide = {
      ...MIG,
      id: "child",
      name: "Child",
      parent: { kind: "key", key: "Ghost:1.0" },
    }
    await saveMig(child)
    render(<MigEditor migKey={getMigKey(child)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    const warning = screen.getByText(/which isn.t loaded/i)
    expect(warning).toBeInTheDocument()
    // It describes a field that is already on screen, so it must not carry
    // Alert's default `role="alert"` and interrupt over a standing fact.
    expect(warning.closest("[role='alert']")).toBeNull()
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("warns when the MIG's message isn't in the repository", async () => {
    const orphan: MessageImplementationGuide = {
      ...MIG,
      id: "orphan",
      name: "Orphan",
      messageIdentifier: "camt.999.001.01",
    }
    await saveMig(orphan)
    render(<MigEditor migKey={getMigKey(orphan)} repo={REPO} />)

    expect(
      await screen.findByText(/isn’t in the loaded e-Repository/i)
    ).toBeInTheDocument()
  })

  it("keeps the undo stack across an editor remount (session store)", async () => {
    const user = userEvent.setup()
    await saveMig(MIG)
    const first = render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    // Commit an edit so there is something to undo.
    await user.click(screen.getByRole("button", { name: "Edit Description" }))
    await user.type(
      screen.getByRole("textbox", { name: "Description" }),
      "survives"
    )
    await user.click(screen.getByRole("treeitem", { name: "Document" }))
    expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled()

    // Simulate navigating away and back: unmount, mount fresh.
    first.unmount()
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    // The stack survived — undo is available and reverts the edit.
    const undoBtn = screen.getByRole("button", { name: "Undo" })
    expect(undoBtn).toBeEnabled()
    await user.click(undoBtn)
    await waitFor(async () =>
      expect((await loadMigByKey(getMigKey(MIG)))?.description).toBeUndefined()
    )
  })

  it("shows the chain bar with ISO, ancestors and this MIG", async () => {
    const parent: MessageImplementationGuide = {
      id: "Base",
      name: "Base",
      version: "1.0",
      messageIdentifier: "pacs.008.001.10",
      elementOverrides: {},
    }
    const child: MessageImplementationGuide = {
      ...MIG,
      parent: { kind: "id", id: parent.id },
    }
    await saveMig(parent)
    await saveMig(child)
    render(<MigEditor migKey={getMigKey(child)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    const bar = screen.getByRole("navigation", { name: /inheritance chain/i })
    // The ISO segment shows the bare message code and names itself "ISO …".
    expect(
      within(bar).getByRole("link", { name: /ISO pacs\.008\.001\.10/ })
    ).toHaveAttribute("href", "#pacs.008.001.10")
    expect(
      within(bar).getByRole("link", { name: /Base 1\.0/ })
    ).toHaveAttribute("href", "#mig/Base%3A1.0")
    expect(bar).toHaveTextContent("this MIG")
  })

  it("toggles the changes panel with `c` and jumps from an entry", async () => {
    const user = userEvent.setup()
    await saveMig({
      ...MIG,
      elementOverrides: { "/DocumentTag/GrpHdrTag": { maxLength: 20 } },
    })
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })
    expect(
      screen.queryByRole("dialog", { name: /^changes/i })
    ).not.toBeInTheDocument()

    await user.keyboard("c")
    const panel = await screen.findByRole("dialog", { name: /^changes/i })
    expect(panel).toHaveTextContent("Max length")

    // An entry jumps to (selects) its tree node — the sheet is non-modal, so
    // the tree behind it stays live and the panel stays open.
    await user.click(within(panel).getByTitle("Go to /DocumentTag/GrpHdrTag"))
    expect(screen.getByRole("treeitem", { name: "GrpHdr" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
    expect(panel).toBeInTheDocument()

    await user.keyboard("c")
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: /^changes/i })
      ).not.toBeInTheDocument()
    )
  })

  it("jumps between changed nodes with n/p", async () => {
    const user = userEvent.setup()
    await saveMig({
      ...MIG,
      elementOverrides: {
        "/DocumentTag/GrpHdrTag": { maxLength: 20 },
        "/DocumentTag/RateTag": { maxInclusive: 50 },
      },
    })
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    // n cycles through changed nodes in document order.
    await user.keyboard("n")
    expect(screen.getByRole("treeitem", { name: "GrpHdr" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
    await user.keyboard("n")
    expect(screen.getByRole("treeitem", { name: "Rate" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
    // p goes back.
    await user.keyboard("p")
    expect(screen.getByRole("treeitem", { name: "GrpHdr" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
  })
})

describe("MigEditor — multi-tab safety", () => {
  /** Post a change the way another tab would (a channel never echoes to itself). */
  const otherTabSaved = async (id: string) => {
    const bc = new BroadcastChannel("iso20022-storage")
    bc.postMessage({ store: "mig", id })
    bc.close()
    await new Promise((r) => setTimeout(r, 0))
  }

  it("warns when this MIG changed elsewhere, and reloads on demand", async () => {
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })
    expect(screen.queryByRole("status")).not.toBeInTheDocument()

    // Another tab writes this MIG.
    await saveMig({ ...MIG, description: "from the other tab" })
    await otherTabSaved(MIG.id)

    const banner = await screen.findByRole("status")
    expect(banner).toHaveTextContent(/changed in another tab/i)

    await userEvent.click(
      within(banner).getByRole("button", { name: /reload/i })
    )
    await waitFor(() =>
      expect(screen.queryByRole("status")).not.toBeInTheDocument()
    )
    expect(screen.getByText("from the other tab")).toBeInTheDocument()
  })

  it("says so when this MIG was deleted elsewhere", async () => {
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    await deleteMig(MIG.id)
    const bc = new BroadcastChannel("iso20022-storage")
    bc.postMessage({ store: "mig", id: MIG.id, deleted: true })
    bc.close()

    expect(await screen.findByRole("status")).toHaveTextContent(
      /deleted in another tab/i
    )
  })

  it("does not re-create a MIG deleted elsewhere, even unannounced", async () => {
    const user = userEvent.setup()
    const logged = vi.spyOn(console, "error").mockImplementation(() => {})
    await saveMig(MIG)
    const { unmount } = render(
      <MigEditor migKey={getMigKey(MIG)} repo={REPO} />
    )
    await screen.findByRole("treeitem", { name: "Document" })

    // Gone from storage, and no announcement reaches this "tab" (a channel
    // never echoes to its own context) — the worst case: the editor can only
    // find out from the store.
    await deleteMig(MIG.id)

    await user.click(screen.getByRole("button", { name: "Edit Description" }))
    await user.type(
      screen.getByRole("textbox", { name: "Description" }),
      "typed after the delete"
    )
    await user.tab() // blur commits

    expect(await screen.findByRole("status")).toHaveTextContent(
      /deleted in another tab/i
    )
    expect(screen.getByRole("alert")).toHaveTextContent("Not saved")
    // The edit is still on screen, to be downloaded — but not in storage, and
    // leaving the editor files no revision under the dead id either.
    expect(screen.getByText("typed after the delete")).toBeInTheDocument()
    expect(await loadAllMigs()).toEqual([])
    unmount()
    await new Promise((r) => setTimeout(r, 50))
    expect(await loadRevisions(MIG.id)).toEqual([])
    logged.mockRestore()
  })

  it("stays quiet when the change is to a different MIG", async () => {
    await saveMig(MIG)
    render(<MigEditor migKey={getMigKey(MIG)} repo={REPO} />)
    await screen.findByRole("treeitem", { name: "Document" })

    await otherTabSaved("some-other-mig")
    expect(screen.queryByRole("status")).not.toBeInTheDocument()
  })
})
