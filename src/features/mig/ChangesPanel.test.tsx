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
  onClose = vi.fn()
): {
  onSelect: ReturnType<typeof vi.fn>
  onClose: ReturnType<typeof vi.fn>
} => {
  render(
    <ChangesPanel
      projection={projectMig(MESSAGE, [PARENT, LEAF])}
      onSelect={onSelect}
      onClose={onClose}
    />
  )
  return { onSelect, onClose }
}

describe("ChangesPanel", () => {
  it("lists every change as element · field · ISO → effective", () => {
    renderPanel()
    const panel = screen.getByRole("region", { name: "Changes" })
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
    await user.click(screen.getByRole("radio", { name: /by layer/i }))

    const panel = screen.getByRole("region", { name: "Changes" })
    // Leaf (this MIG) leads, the ancestor follows.
    expect(within(panel).getByText("Leaf 1 (this MIG)")).toBeInTheDocument()
    expect(within(panel).getByText("Parent 1")).toBeInTheDocument()

    await user.click(within(panel).getByTitle("Go to /Doc/B"))
    expect(onSelect).toHaveBeenCalledWith("/Doc/B")
  })

  it("closes via the close button", async () => {
    const user = userEvent.setup()
    const { onClose } = renderPanel()
    await user.click(
      screen.getByRole("button", { name: /close changes panel/i })
    )
    expect(onClose).toHaveBeenCalled()
  })
})
