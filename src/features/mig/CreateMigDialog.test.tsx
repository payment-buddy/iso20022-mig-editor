// @vitest-environment jsdom
import "fake-indexeddb/auto"
import "@testing-library/jest-dom/vitest"
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { deleteDatabase } from "@/core/storage/db"
import { loadAllMigs, saveMig } from "@/core/storage/migStore"
import type { ERepository, MessageDefinition } from "@/core/types/types"
import { CreateMigDialog } from "./CreateMigDialog"

function renderDialog() {
  return render(
    <CreateMigDialog
      open
      onOpenChange={vi.fn()}
      messageIdentifier="pacs.008.001.08"
      shortCode="pacs.008"
    />
  )
}

afterEach(async () => {
  cleanup()
  window.location.hash = ""
  await deleteDatabase()
})

describe("CreateMigDialog", () => {
  it("seeds the default name from the short code, plus version", () => {
    renderDialog()
    // Short code in the name, not the full identifier.
    expect(screen.getByLabelText("Name")).toHaveValue("MIG-pacs.008")
    expect(screen.getByLabelText("Version")).toHaveValue("1.0-DRAFT")
  })

  it("creates an empty MIG and navigates to its editor", async () => {
    renderDialog()
    await userEvent.click(screen.getByRole("button", { name: "Create" }))

    await waitFor(() =>
      expect(window.location.hash).toBe("#mig/MIG-pacs.008%3A1.0-DRAFT")
    )
    const migs = await loadAllMigs()
    expect(migs).toHaveLength(1)
    expect(migs[0]).toMatchObject({
      name: "MIG-pacs.008",
      version: "1.0-DRAFT",
      // The exact message version is still stored.
      messageIdentifier: "pacs.008.001.08",
      elementOverrides: {},
    })
  })

  it("requires a name and version", async () => {
    renderDialog()
    await userEvent.clear(screen.getByLabelText("Name"))
    await userEvent.click(screen.getByRole("button", { name: "Create" }))

    expect(await screen.findByRole("alert")).toHaveTextContent(/required/i)
    expect(await loadAllMigs()).toHaveLength(0)
  })

  it("rejects a duplicate name:version", async () => {
    await saveMig({
      id: "existing",
      name: "MIG-pacs.008",
      version: "1.0-DRAFT",
      messageIdentifier: "pacs.008.001.08",
      elementOverrides: {},
    })
    renderDialog()
    await userEvent.click(screen.getByRole("button", { name: "Create" }))

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /already exists/i
    )
    expect(await loadAllMigs()).toHaveLength(1)
  })
})

describe("CreateMigDialog — picking the message", () => {
  const msg = (name: string, identifier: string): MessageDefinition => ({
    name,
    identifier,
    shortCode: identifier.split(".").slice(0, 2).join("."),
    rootElement: {} as MessageDefinition["rootElement"],
  })

  const REPO: ERepository = {
    businessAreas: [
      {
        name: "Payments Clearing",
        code: "pacs",
        definition: "",
        messages: [
          msg("CreditTransferV08", "pacs.008.001.08"),
          msg("CreditTransferV10", "pacs.008.001.10"),
        ],
      },
      {
        name: "Cash Management",
        code: "camt",
        definition: "",
        messages: [msg("BankStatementV09", "camt.053.001.09")],
      },
    ],
  }

  const renderPicker = () =>
    render(<CreateMigDialog open onOpenChange={vi.fn()} repo={REPO} />)

  const options = () =>
    screen.getAllByRole("option").map((o) => o.textContent ?? "")

  it("starts on a picker listing every message version, newest of a family first", () => {
    renderPicker()
    expect(screen.getByRole("combobox", { name: "Message" })).toHaveFocus()
    expect(options()).toEqual([
      expect.stringContaining("camt.053.001.09"),
      expect.stringContaining("pacs.008.001.10"),
      expect.stringContaining("pacs.008.001.08"),
    ])
    // No form yet: there is nothing to name a MIG after.
    expect(screen.queryByLabelText("Name")).not.toBeInTheDocument()
  })

  it("narrows as the user types and says when nothing matches", async () => {
    renderPicker()
    const user = userEvent.setup()

    await user.keyboard("statement")
    expect(options()).toEqual([expect.stringContaining("camt.053.001.09")])

    await user.keyboard("zzz")
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument()
    expect(screen.getByText(/no message matches/i)).toBeInTheDocument()
  })

  describe("with more matches than one page", () => {
    // 200 versions of one family; newest (…200) sorts first.
    const BIG: ERepository = {
      businessAreas: [
        {
          name: "Account Management",
          code: "acmt",
          definition: "",
          messages: Array.from({ length: 200 }, (_, i) =>
            msg(
              `AccountOpeningV${i + 1}`,
              `acmt.001.001.${String(i + 1).padStart(3, "0")}`
            )
          ),
        },
      ],
    }
    const renderBig = () =>
      render(<CreateMigDialog open onOpenChange={vi.fn()} repo={BIG} />)

    it("shows one page and loads the next on request, keeping focus in the input", async () => {
      renderBig()
      const user = userEvent.setup()
      expect(options()).toHaveLength(50)

      await user.click(screen.getByRole("button", { name: "Show more" }))
      expect(options()).toHaveLength(150)
      expect(screen.getByRole("combobox", { name: "Message" })).toHaveFocus()

      await user.click(screen.getByRole("button", { name: "Show more" }))
      expect(options()).toHaveLength(200)
      expect(
        screen.queryByRole("button", { name: "Show more" })
      ).not.toBeInTheDocument()
    })

    it("loads the next page when arrowing past the last row", async () => {
      renderBig()
      const user = userEvent.setup()

      await user.keyboard("{ArrowDown>50/}")
      expect(options()).toHaveLength(150)
      const selected = screen.getByRole("option", { selected: true })
      expect(selected).toHaveTextContent("acmt.001.001.150")
    })

    it("goes back to one page when the query changes", async () => {
      renderBig()
      const user = userEvent.setup()

      await user.click(screen.getByRole("button", { name: "Show more" }))
      await user.keyboard("opening")
      expect(options()).toHaveLength(50)
    })
  })

  it("picks with the keyboard and seeds the form from the chosen message", async () => {
    renderPicker()
    const user = userEvent.setup()

    await user.keyboard("pacs{ArrowDown}")
    const input = screen.getByRole("combobox", { name: "Message" })
    const second = screen.getAllByRole("option")[1]
    expect(second).toHaveAttribute("aria-selected", "true")
    expect(input).toHaveAttribute("aria-activedescendant", second.id)

    await user.keyboard("{Enter}")
    expect(screen.getByLabelText("Name")).toHaveValue("MIG-pacs.008")
    expect(screen.getByText("pacs.008.001.08")).toBeInTheDocument()
  })

  it("lets the user go back and choose another message", async () => {
    renderPicker()
    const user = userEvent.setup()

    await user.click(screen.getByRole("option", { name: /camt\.053/ }))
    expect(screen.getByLabelText("Name")).toHaveValue("MIG-camt.053")

    await user.click(screen.getByRole("button", { name: /change message/i }))
    await user.click(screen.getByRole("option", { name: /pacs\.008\.001\.10/ }))
    expect(screen.getByLabelText("Name")).toHaveValue("MIG-pacs.008")
  })

  it("creates the MIG for the picked version", async () => {
    renderPicker()
    const user = userEvent.setup()

    await user.click(screen.getByRole("option", { name: /pacs\.008\.001\.10/ }))
    await user.click(screen.getByRole("button", { name: "Create" }))

    await waitFor(() =>
      expect(window.location.hash).toBe("#mig/MIG-pacs.008%3A1.0-DRAFT")
    )
    expect(await loadAllMigs()).toMatchObject([
      { name: "MIG-pacs.008", messageIdentifier: "pacs.008.001.10" },
    ])
  })

  it("offers no way to change a message that was given", () => {
    renderDialog()
    expect(
      screen.queryByRole("button", { name: /change message/i })
    ).not.toBeInTheDocument()
  })
})
