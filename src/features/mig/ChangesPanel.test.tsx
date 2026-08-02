// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest"
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { projectMig } from "@/core/mig/projectMig"
import { el, messageOf } from "@/core/mig/__fixtures__/messageFixture"
import type { MessageImplementationGuide } from "@/core/types/types"
import { ChangesPanel } from "./ChangesPanel"

afterEach(cleanup)

const MESSAGE = messageOf(
  el("Doc", {}, [el("A", { baseType: "Text", maxLength: 35 }), el("B")])
)

const PARENT: MessageImplementationGuide = {
  id: "parent",
  name: "Parent",
  version: "1",
  messageIdentifier: "pacs.008.001.08",
  elementOverrides: { "/Doc/A": { maxLength: 20 } },
}

const LEAF: MessageImplementationGuide = {
  id: "leaf",
  name: "Leaf",
  version: "1",
  messageIdentifier: "pacs.008.001.08",
  parent: { kind: "id", id: "parent" },
  elementOverrides: { "/Doc/B": { maxOccurs: 0 } },
}

const renderPanel = (
  onSelect = vi.fn(),
  onOpenChange = vi.fn()
): {
  onSelect: ReturnType<typeof vi.fn>
  onOpenChange: ReturnType<typeof vi.fn>
} => {
  render(
    <ChangesPanel
      projection={projectMig(MESSAGE, [PARENT, LEAF])}
      open
      onOpenChange={onOpenChange}
      onSelect={onSelect}
    />
  )
  return { onSelect, onOpenChange }
}

// The sheet portals its popup, so every lookup goes through `findByRole`.
const findPanel = () => screen.findByRole("dialog", { name: /^changes/i })

describe("ChangesPanel", () => {
  it("lists every change as element · field · ISO → effective", async () => {
    renderPanel()
    const panel = await findPanel()
    expect(panel).toHaveTextContent("Changes (2)")
    // Grouped by element by default: A's facet under A, B's occurs under B.
    expect(within(panel).getByText("A")).toBeInTheDocument()
    const rows = within(panel).getAllByTitle(/^go to/i)
    expect(rows[0]).toHaveTextContent("Max length")
    expect(rows[0]).toHaveTextContent("35")
    expect(rows[0]).toHaveTextContent("20")
    expect(rows[1]).toHaveTextContent("Max occurs")
    expect(rows[1]).toHaveTextContent("0")
  })

  it("groups by layer, this MIG first, and jumps to the tree", async () => {
    const user = userEvent.setup()
    const { onSelect } = renderPanel()
    await user.click(await screen.findByRole("radio", { name: /by layer/i }))

    const panel = await findPanel()
    // Leaf (this MIG) leads, the ancestor follows.
    expect(within(panel).getByText("Leaf 1 (this MIG)")).toBeInTheDocument()
    expect(within(panel).getByText("Parent 1")).toBeInTheDocument()

    await user.click(within(panel).getByTitle("Go to /Doc/B"))
    expect(onSelect).toHaveBeenCalledWith("/Doc/B")
  })

  it("closes via the close button", async () => {
    const user = userEvent.setup()
    const { onOpenChange } = renderPanel()
    await user.click(
      await screen.findByRole("button", { name: /close changes panel/i })
    )
    expect(onOpenChange).toHaveBeenCalledWith(false, expect.anything())
  })

  it("closes on Escape", async () => {
    const user = userEvent.setup()
    const { onOpenChange } = renderPanel()
    await findPanel()
    await user.keyboard("{Escape}")
    expect(onOpenChange).toHaveBeenCalledWith(false, expect.anything())
  })
})
