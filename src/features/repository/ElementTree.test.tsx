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
import { ElementTree } from "./ElementTree"

// First direct unit net for the tree (previously pinned only through
// MigEditor/MessageExplorer DOM tests) — and the parity baseline for the
// Stage 3 rewrite. Renders a hand-built two-layer projection: Parent →
// Leaf over a small message.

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
  name: "Leaf",
  version: "1",
  messageIdentifier: "pacs.008.001.08",
  parentMIG: "Parent:1",
  elementOverrides: {
    "/Doc/A": { constraintOverrides: { IsoRule: { disabled: false } } },
    "/Doc/D": { minOccurs: 0 },
  },
}

function renderTree() {
  return render(
    <ElementTree
      projection={projectMig(MESSAGE, [PARENT, LEAF])}
      ariaLabel="test structure"
      renderDetail={() => null}
    />
  )
}

const row = (name: string | RegExp) => screen.getByRole("treeitem", { name })
const labelSpan = (item: HTMLElement, text: string) =>
  within(item).getByText(text, { selector: "span" })

afterEach(cleanup)

describe("ElementTree on a two-layer projection", () => {
  it("tints own vs inherited element overrides", () => {
    renderTree()
    // Leaf touches D (own); only Parent touches B (inherited)… but B is
    // excluded, and muted wins over tint — so check A (parent maxLength).
    expect(labelSpan(row("D"), "D")).toHaveClass("text-provenance-own")
    expect(labelSpan(row("A"), "A")).toHaveClass("text-provenance-inherited")
    // Doc itself is untouched.
    expect(labelSpan(row(/^Doc/), "Doc")).not.toHaveClass(
      "text-provenance-own",
      "text-provenance-inherited"
    )
  })

  it("shows effective cardinality from the projection", () => {
    renderTree()
    expect(row("D")).toHaveTextContent("[0..1]") // leaf lowered minOccurs
    expect(row("B")).toHaveTextContent("[1..0]") // parent excluded it
  })

  it("styles exclusion, propagating to descendants via the ancestor", async () => {
    const user = userEvent.setup()
    renderTree()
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
    // Leaf's overlay tints the rule as own.
    expect(labelSpan(iso, "IsoRule")).toHaveClass("text-provenance-own")

    // Parent's added rule renders with the inherited badge and tint.
    const added = row(/constraint prule/i)
    expect(within(added).getByText("inherited")).toBeInTheDocument()
    expect(labelSpan(added, "PRule")).toHaveClass("text-provenance-inherited")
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
})
