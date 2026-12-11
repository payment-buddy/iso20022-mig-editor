// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest"
import "./__fixtures__/splitEnvironment"
import { createRef, useState } from "react"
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
import { TreeView, type TreeViewHandle } from "./TreeView"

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
      // The element panel is the caller's; all it must do is place the list.
      renderDetail={(_sel, _actions, constraints) => constraints}
    />
  )
}

const row = (name: string | RegExp) => screen.getByRole("treeitem", { name })

/** A rule's header in the selected element's constraint list. */
const rule = (name: RegExp) => screen.getByRole("button", { name })

afterEach(cleanup)

describe("TreeView on a two-layer projection", () => {
  it("chips own vs inherited element contributions, named per layer", () => {
    renderTree()
    // Leaf touches D (★); only Parent touches B (layer 1). Chips carry the layer
    // name in the tooltip — never colour alone.
    expect(within(row("D")).getByTitle("Leaf 1")).toHaveTextContent("★")
    expect(within(row("D")).queryByTitle("Parent 1")).not.toBeInTheDocument()
    expect(within(row("B")).getByTitle("Parent 1")).toHaveTextContent("1")
    expect(within(row("B")).queryByTitle("Leaf 1")).not.toBeInTheDocument()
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

  it("keeps rules out of the tree, counting them on their element's row", async () => {
    const user = userEvent.setup()
    renderTree()
    await user.click(row("A"))

    // A carries two rules (IsoRule + the parent's PRule) but neither is a row,
    // and they don't make A expandable.
    expect(
      screen.queryByRole("treeitem", { name: /rule/i })
    ).not.toBeInTheDocument()
    expect(row("A")).not.toHaveAttribute("aria-expanded")
    expect(within(row("A")).getByTitle("2 constraints")).toHaveTextContent("2")
    expect(within(row("D")).queryByTitle(/constraint/)).not.toBeInTheDocument()
  })

  it("chips a row for its rules' layers — they have no row of their own", () => {
    renderTree()
    // Parent set A's maxLength; Leaf only re-enabled A's IsoRule.
    expect(within(row("A")).getByTitle("Parent 1")).toHaveTextContent("1")
    expect(within(row("A")).getByTitle("Leaf 1")).toHaveTextContent("★")
  })

  it("lists the selected element's rules in its detail panel", async () => {
    const user = userEvent.setup()
    renderTree()
    await user.click(row("A"))

    expect(screen.getByText("Constraints (2)")).toBeInTheDocument()
    expect(rule(/constraint isorule/i)).toBeInTheDocument()
    expect(rule(/constraint prule/i)).toBeInTheDocument()
    // The tree's selection hasn't moved.
    expect(row("A")).toHaveAttribute("aria-selected", "true")

    // A read-only tree shows no empty section for an element without rules.
    await user.click(row("D"))
    expect(screen.queryByText(/^Constraints/)).not.toBeInTheDocument()
  })

  it("marks a re-enabled inherited disable with the enabled badge", async () => {
    const user = userEvent.setup()
    renderTree()
    await user.click(row("A"))

    const iso = rule(/constraint isorule/i)
    // Parent disabled it, Leaf re-enabled: no "disabled" badge, "enabled" badge.
    expect(within(iso).queryByText("disabled")).not.toBeInTheDocument()
    expect(within(iso).getByText("enabled")).toBeInTheDocument()
    // Both layers touched the rule → both chips.
    expect(within(iso).getByTitle("Parent 1")).toHaveTextContent("1")
    expect(within(iso).getByTitle("Leaf 1")).toHaveTextContent("★")

    // Parent's added rule renders with the inherited badge and the layer-1 chip.
    const added = rule(/constraint prule/i)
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

  it("trails an open rule with its name, and returns to the element", async () => {
    const user = userEvent.setup()
    renderTree()
    await user.click(row("A"))
    await user.click(rule(/constraint isorule/i))

    expect(crumbs().getByText("IsoRule")).toHaveAttribute(
      "aria-current",
      "true"
    )
    // The element crumb is a way back to the element itself; the rule stays
    // open, it just isn't the selection any more.
    await user.click(crumbs().getByRole("button", { name: "A" }))
    expect(rule(/constraint isorule/i)).toHaveAttribute("aria-expanded", "true")
    expect(crumbs().getByText("A")).toHaveAttribute("aria-current", "true")
  })
})

describe("TreeView rule selection", () => {
  // A detail renderer that says what it was asked to render.
  const renderWithDetail = () => {
    const ref = createRef<TreeViewHandle>()
    const onSelectionChange = vi.fn()
    render(
      <TreeView
        ref={ref}
        projection={projectMig(MESSAGE, [PARENT, LEAF])}
        ariaLabel="test structure"
        onSelectionChange={onSelectionChange}
        renderDetail={(sel, _actions, constraints) =>
          sel && (
            <div>
              <p data-testid={`shown-${sel.kind}`}>{sel.path}</p>
              {constraints}
            </div>
          )
        }
      />
    )
    return { ref, onSelectionChange }
  }
  const shownElement = () => screen.getByTestId("shown-element")
  const shownRules = () =>
    screen.queryAllByTestId("shown-constraint").map((el) => el.textContent)

  it("opens rules side by side, the one opened last being the selection", async () => {
    const user = userEvent.setup()
    const { onSelectionChange } = renderWithDetail()
    const lastSelected = () => onSelectionChange.mock.lastCall?.[0]?.path
    await user.click(row("A"))
    expect(shownElement()).toHaveTextContent("/Doc/A")
    expect(shownRules()).toEqual([])

    await user.click(rule(/constraint isorule/i))
    expect(rule(/constraint isorule/i)).toHaveAttribute("aria-expanded", "true")
    // The rule's body opens inside the element's panel, which stays.
    expect(shownRules()).toEqual(["/Doc/A#IsoRule"])
    expect(shownElement().parentElement).toContainElement(
      screen.getByTestId("shown-constraint")
    )
    expect(lastSelected()).toBe("/Doc/A#IsoRule")

    // A second rule opens beside the first rather than replacing it.
    await user.click(rule(/constraint prule/i))
    expect(shownRules()).toEqual(["/Doc/A#IsoRule", "/Doc/A#PRule"])
    expect(lastSelected()).toBe("/Doc/A#PRule")

    // Closing the current rule hands the selection back to the element.
    await user.click(rule(/constraint prule/i))
    expect(shownRules()).toEqual(["/Doc/A#IsoRule"])
    expect(lastSelected()).toBe("/Doc/A")
  })

  it("expands and collapses all of an element's rules at once", async () => {
    const user = userEvent.setup()
    renderWithDetail()
    await user.click(row("A"))

    await user.click(screen.getByRole("button", { name: "Expand all" }))
    expect(shownRules()).toEqual(["/Doc/A#IsoRule", "/Doc/A#PRule"])

    await user.click(screen.getByRole("button", { name: "Collapse all" }))
    expect(shownRules()).toEqual([])
  })

  it("puts a rule's actions in its header, open or closed", async () => {
    const user = userEvent.setup()
    render(
      <TreeView
        projection={projectMig(MESSAGE, [PARENT, LEAF])}
        ariaLabel="test structure"
        renderDetail={(_sel, _actions, constraints) => constraints}
        renderConstraintActions={(sel) => (
          <button type="button">{`act on ${sel.constraint.name}`}</button>
        )}
      />
    )
    await user.click(row("A"))
    // Both rules are closed, and both offer their actions.
    expect(rule(/constraint isorule/i)).toHaveAttribute(
      "aria-expanded",
      "false"
    )
    expect(
      screen.getByRole("button", { name: "act on IsoRule" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "act on PRule" })
    ).toBeInTheDocument()
  })

  it("selects a rule ref from outside: its element's row, its rule open", () => {
    const { ref } = renderWithDetail()
    act(() => ref.current!.select("/Doc/B/C#Nope"))
    // The ancestors opened to reveal the element, which is what the tree
    // selects and focuses — a rule that doesn't exist just leaves none open.
    expect(row("C")).toHaveAttribute("aria-selected", "true")
    expect(row("C")).toHaveFocus()

    act(() => ref.current!.select("/Doc/A#PRule"))
    expect(row("A")).toHaveAttribute("aria-selected", "true")
    expect(row("A")).toHaveFocus()
    expect(rule(/constraint prule/i)).toHaveAttribute("aria-expanded", "true")
    expect(shownRules()).toEqual(["/Doc/A#PRule"])
  })

  it("returns to the element when its row is picked in the tree", async () => {
    const user = userEvent.setup()
    const { ref, onSelectionChange } = renderWithDetail()
    act(() => ref.current!.select("/Doc/A#PRule"))
    expect(onSelectionChange.mock.lastCall?.[0]?.path).toBe("/Doc/A#PRule")

    // Even though A is already the selected row: the element is the selection
    // again, and the rule it had open stays open.
    await user.click(row("A"))
    expect(onSelectionChange.mock.lastCall?.[0]?.path).toBe("/Doc/A")
    expect(shownRules()).toEqual(["/Doc/A#PRule"])

    // And a rule opened on one element doesn't follow to the next.
    act(() => ref.current!.select("/Doc/A#PRule"))
    await user.keyboard("{ArrowDown}")
    expect(row("B")).toHaveAttribute("aria-selected", "true")
    expect(shownElement()).toHaveTextContent("/Doc/B")
    expect(shownRules()).toEqual([])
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
