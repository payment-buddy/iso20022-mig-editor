// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest"
import { afterEach, describe, expect, it } from "vitest"
import { cleanup, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { projectMig } from "@/core/mig/projectMig"
import {
  constraint,
  el,
  messageOf,
} from "@/core/mig/__fixtures__/messageFixture"
import type { MessageImplementationGuide } from "@/core/types/types"
import { TreeView } from "./TreeView"

// The tree's direct unit net (ported from the Stage 2 ElementTree baseline):
// a hand-built two-layer projection — Parent → Leaf — over a small message.
// Stage 3 replaced the own/inherited colour tints with per-layer chips
// (ordinal glyph + named tooltip) and row delta text.

const MESSAGE = messageOf(
  el("Doc", {}, [
    el("A", {
      baseType: "Text",
      maxLength: 35,
      constraints: [constraint("IsoRule")],
    }),
    el("B", {}, [el("C")]),
    el("D"),
  ])
)

const PARENT: MessageImplementationGuide = {
  id: "parent",
  name: "Parent",
  version: "1",
  messageIdentifier: "pacs.008.001.08",
  elementOverrides: {
    "/Doc/A": {
      maxLength: 20,
      additionalConstraints: { PRule: { definition: "parent rule" } },
      constraintOverrides: { IsoRule: { disabled: true } },
    },
    "/Doc/B": { maxOccurs: 0 },
  },
}

const LEAF: MessageImplementationGuide = {
  id: "leaf",
  name: "Leaf",
  version: "1",
  messageIdentifier: "pacs.008.001.08",
  parent: { kind: "id", id: "parent" },
  elementOverrides: {
    "/Doc/A": { constraintOverrides: { IsoRule: { disabled: false } } },
    "/Doc/D": { minOccurs: 0 },
  },
}

function renderTree() {
  return render(
    <TreeView
      projection={projectMig(MESSAGE, [PARENT, LEAF])}
      ariaLabel="test structure"
      renderDetail={() => null}
    />
  )
}

const row = (name: string | RegExp) => screen.getByRole("treeitem", { name })

afterEach(cleanup)

describe("TreeView on a two-layer projection", () => {
  it("chips own vs inherited element contributions, named per layer", () => {
    renderTree()
    // Leaf touches D (★); only Parent touches A (①). Chips carry the layer
    // name in the tooltip — never colour alone.
    expect(within(row("D")).getByTitle("Leaf 1")).toHaveTextContent("★")
    expect(within(row("A")).getByTitle("Parent 1")).toHaveTextContent("①")
    expect(within(row("A")).queryByTitle("Leaf 1")).not.toBeInTheDocument()
    // Doc itself is untouched → no chips.
    expect(within(row(/^Doc/)).queryByTitle("Parent 1")).not.toBeInTheDocument()
    expect(within(row(/^Doc/)).queryByTitle("Leaf 1")).not.toBeInTheDocument()
  })

  it("shows effective cardinality and delta text from the projection", () => {
    renderTree()
    expect(row("D")).toHaveTextContent("[0..1]") // leaf lowered minOccurs
    expect(row("D")).toHaveTextContent("[1..1]→[0..1]") // …with its delta
    expect(row("B")).toHaveTextContent("[1..0]") // parent excluded it
    expect(row("A")).toHaveTextContent("maxLen 35→20")
    expect(row("A")).toHaveTextContent("+1 rule")
  })

  it("styles exclusion, propagating to descendants via the ancestor", async () => {
    const user = userEvent.setup()
    renderTree()
    const labelSpan = (item: HTMLElement, text: string) =>
      within(item).getByText(text, { selector: "span" })
    expect(labelSpan(row("B"), "B")).toHaveClass("line-through")
    expect(within(row("B")).getByText("excluded")).toBeInTheDocument()

    // Expand B: C is excluded via its ancestor.
    await user.click(row("B"))
    await user.keyboard("{ArrowRight}")
    expect(labelSpan(row("C"), "C")).toHaveClass("line-through")
    expect(within(row("C")).getByText("excluded")).toBeInTheDocument()

    // Hide excluded prunes both, and counts only own-right exclusions.
    await user.click(screen.getByLabelText(/hide excluded \(1\)/i))
    expect(
      screen.queryByRole("treeitem", { name: "B" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("treeitem", { name: "C" })
    ).not.toBeInTheDocument()
  })

  it("marks a re-enabled inherited disable with the enabled badge", async () => {
    const user = userEvent.setup()
    renderTree()
    // Reveal A's constraint children.
    await user.click(row("A"))
    await user.keyboard("{ArrowRight}")

    const iso = row(/constraint isorule/i)
    // Parent disabled it, Leaf re-enabled: no "disabled" badge, "enabled" badge.
    expect(within(iso).queryByText("disabled")).not.toBeInTheDocument()
    expect(within(iso).getByText("enabled")).toBeInTheDocument()
    // Both layers touched the rule → both chips.
    expect(within(iso).getByTitle("Parent 1")).toHaveTextContent("①")
    expect(within(iso).getByTitle("Leaf 1")).toHaveTextContent("★")

    // Parent's added rule renders with the inherited badge and the ① chip.
    const added = row(/constraint prule/i)
    expect(within(added).getByText("inherited")).toBeInTheDocument()
    expect(within(added).getByTitle("Parent 1")).toHaveTextContent("①")
  })

  it("filters to changes only, keeping ancestors of matches", async () => {
    const user = userEvent.setup()
    renderTree()
    await user.click(screen.getByLabelText(/only changes/i))

    // Overridden nodes (and Doc as their ancestor) stay; untouched C stays
    // hidden even though B force-expands… B itself is overridden (excluded).
    expect(row(/^Doc/)).toBeInTheDocument()
    expect(row("A")).toBeInTheDocument()
    expect(row("B")).toBeInTheDocument()
    expect(row("D")).toBeInTheDocument()
    expect(
      screen.queryByRole("treeitem", { name: "C" })
    ).not.toBeInTheDocument()
  })

  it("scopes the changes filter to one layer (spec §3.3)", async () => {
    const user = userEvent.setup()
    renderTree()
    await user.click(screen.getByLabelText(/only changes/i))
    const scope = screen.getByLabelText(/changes from layer/i)

    // "This MIG" (the leaf, depth 2): D (minOccurs) and A (IsoRule overlay)
    // remain; B is only the parent's change.
    await user.selectOptions(scope, "2")
    expect(row("D")).toBeInTheDocument()
    expect(row("A")).toBeInTheDocument()
    expect(
      screen.queryByRole("treeitem", { name: "B" })
    ).not.toBeInTheDocument()

    // The parent layer (depth 1): B and A stay, D disappears.
    await user.selectOptions(scope, "1")
    expect(row("B")).toBeInTheDocument()
    expect(row("A")).toBeInTheDocument()
    expect(
      screen.queryByRole("treeitem", { name: "D" })
    ).not.toBeInTheDocument()
  })

  it("highlights the hovered layer's contributions (chain-bar hover)", () => {
    render(
      <TreeView
        projection={projectMig(MESSAGE, [PARENT, LEAF])}
        ariaLabel="test structure"
        renderDetail={() => null}
        highlightDepth={1}
      />
    )
    // Parent (depth 1) touched A and B — their rows get the layer wash.
    expect(row("A").className).toContain("bg-blue-600/10")
    expect(row("D").className).not.toContain("bg-blue-600/10")
  })
})

describe("TreeView breadcrumb", () => {
  const crumbs = () =>
    within(screen.getByRole("navigation", { name: /selected element path/i }))

  it("names the selected node's ancestors and marks the node itself", async () => {
    const user = userEvent.setup()
    renderTree()
    await user.click(row("B"))
    await user.keyboard("{ArrowRight}")
    await user.click(row("C"))

    expect(crumbs().getByRole("button", { name: "Doc" })).toBeInTheDocument()
    expect(crumbs().getByRole("button", { name: "B" })).toBeInTheDocument()
    // The selection is current, not a link.
    expect(
      crumbs().queryByRole("button", { name: "C" })
    ).not.toBeInTheDocument()
    expect(crumbs().getByText("C")).toHaveAttribute("aria-current", "true")
  })

  it("selects an ancestor when its crumb is clicked", async () => {
    const user = userEvent.setup()
    renderTree()
    await user.click(row("B"))
    await user.keyboard("{ArrowRight}")
    await user.click(row("C"))

    await user.click(crumbs().getByRole("button", { name: "B" }))
    expect(row("B")).toHaveAttribute("aria-selected", "true")
  })

  it("trails a constraint node with its rule name", async () => {
    const user = userEvent.setup()
    renderTree()
    await user.click(row("A"))
    await user.keyboard("{ArrowRight}")
    await user.click(
      screen.getByRole("treeitem", { name: /constraint isorule/i })
    )

    expect(crumbs().getByRole("button", { name: "A" })).toBeInTheDocument()
    expect(crumbs().getByText("IsoRule")).toHaveAttribute(
      "aria-current",
      "true"
    )
  })
})
