// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest"
import "./__fixtures__/splitEnvironment"
import { useState } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react"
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
// (ordinal glyph + named tooltip).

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
    // Leaf touches D (★); only Parent touches A (layer 1). Chips carry the layer
    // name in the tooltip — never colour alone.
    expect(within(row("D")).getByTitle("Leaf 1")).toHaveTextContent("★")
    expect(within(row("A")).getByTitle("Parent 1")).toHaveTextContent("1")
    expect(within(row("A")).queryByTitle("Leaf 1")).not.toBeInTheDocument()
    // Doc itself is untouched → no chips.
    expect(within(row(/^Doc/)).queryByTitle("Parent 1")).not.toBeInTheDocument()
    expect(within(row(/^Doc/)).queryByTitle("Leaf 1")).not.toBeInTheDocument()
  })

  it("shows effective cardinality from the projection", () => {
    renderTree()
    expect(row("D")).toHaveTextContent("[0..1]") // leaf lowered minOccurs
    expect(row("B")).toHaveTextContent("[1..0]") // parent excluded it
    // Only the effective value — the row says *that* it changed (the chip),
    // not what it was.
    expect(row("D")).not.toHaveTextContent("→")
    expect(row("A")).not.toHaveTextContent("maxLen")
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

  it("badges constraint rows as rules, and element rows not", async () => {
    const user = userEvent.setup()
    renderTree()
    await user.click(row("A"))
    await user.keyboard("{ArrowRight}")

    expect(
      within(row(/constraint isorule/i)).getByText("rule")
    ).toBeInTheDocument()
    expect(within(row("A")).queryByText("rule")).not.toBeInTheDocument()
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
    expect(within(iso).getByTitle("Parent 1")).toHaveTextContent("1")
    expect(within(iso).getByTitle("Leaf 1")).toHaveTextContent("★")

    // Parent's added rule renders with the inherited badge and the layer-1 chip.
    const added = row(/constraint prule/i)
    expect(within(added).getByText("inherited")).toBeInTheDocument()
    expect(within(added).getByTitle("Parent 1")).toHaveTextContent("1")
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

describe("the tree/detail split", () => {
  // jsdom reports no `matchMedia`, which TreeView reads to decide side by side
  // vs stacked. Stub one whose `matches` this test drives, so a viewport
  // change can be replayed by flipping it and firing the listener.
  let sideBySide = false
  let onChange: (() => void) | undefined
  beforeEach(() => {
    vi.stubGlobal("matchMedia", (media: string) => ({
      media,
      get matches() {
        return sideBySide
      },
      addEventListener: (_: string, listener: () => void) => {
        onChange = listener
      },
      removeEventListener: () => {},
    }))
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    sideBySide = false
    onChange = undefined
  })

  const divider = () =>
    screen.getByRole("separator", { name: "Resize the tree pane" })

  it("turns the divider with the layout", () => {
    sideBySide = true
    renderTree()
    // Side by side, the divider between two horizontal panes is vertical…
    expect(divider()).toHaveAttribute("aria-orientation", "vertical")
    // …and it is in the tab order, so it can be resized with the arrow keys.
    expect(divider()).toHaveAttribute("tabindex", "0")

    // Stacked, it lies across them instead.
    sideBySide = false
    act(() => onChange?.())
    expect(divider()).toHaveAttribute("aria-orientation", "horizontal")
  })

  it("keeps the detail pane mounted when the layout changes", () => {
    // The panes must not be re-parented into a different element tree: the
    // detail panel's editors hold typed text until they commit on blur, and
    // unmounting never blurs, so a viewport change would silently drop an edit
    // in progress.
    function Draft() {
      const [draft, setDraft] = useState("")
      return (
        <input
          aria-label="draft"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
      )
    }
    sideBySide = true
    render(
      <TreeView
        projection={projectMig(MESSAGE, [])}
        ariaLabel="test structure"
        renderDetail={() => <Draft />}
      />
    )
    fireEvent.change(screen.getByLabelText("draft"), {
      target: { value: "half-typed" },
    })

    sideBySide = false
    act(() => onChange?.())
    expect(screen.getByLabelText("draft")).toHaveValue("half-typed")
  })
})
