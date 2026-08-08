// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest"
import { afterEach, describe, expect, it } from "vitest"
import { cleanup, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { Layer, Projected } from "@/core/mig/projectMig"
import { ProvenanceChip } from "./ProvenanceChip"

afterEach(cleanup)

// Base UI Popover positions via floating-ui, which needs ResizeObserver — not
// implemented in jsdom.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= ResizeObserverStub as typeof ResizeObserver

const LAYERS: Layer[] = [
  { key: "EPC:2023", name: "EPC", version: "2023", depth: 1 },
  { key: "CSM:1.2", name: "CSM", version: "1.2", depth: 2 },
]

// maxLength: ISO 70 → EPC 140 → CSM removed (null in force).
const PROJECTED: Projected<number> = {
  iso: 70,
  effective: null,
  state: "removed",
  source: LAYERS[1],
  stack: [
    { layer: LAYERS[0], value: 140 },
    { layer: LAYERS[1], value: null },
  ],
}

const renderChip = (projected: Projected<number>) =>
  render(
    <ProvenanceChip
      projected={projected}
      layers={LAYERS}
      leafDepth={2}
      render={(v) => (v === null ? "none" : String(v))}
      label="Max length"
    />
  )

describe("ProvenanceChip", () => {
  it("renders nothing for an untouched ISO value", () => {
    renderChip({
      iso: 70,
      effective: 70,
      state: "iso",
      source: null,
      stack: [],
    })
    expect(screen.queryByRole("button")).not.toBeInTheDocument()
  })

  it("chips the winning layer and opens the blame stack popover", async () => {
    const user = userEvent.setup()
    renderChip(PROJECTED)

    // The winning layer is the leaf (CSM) → ★ chip; the tooltip keeps the
    // classic phrasing with the reset baseline (EPC's 140) and its source.
    const trigger = screen.getByRole("button", {
      name: "Max length provenance: Overridden — inherited: 140 (EPC 2023)",
    })
    expect(trigger).toHaveTextContent("★")

    // The popover renders ISO → each layer's value → effective.
    await user.click(trigger)
    const stack = await screen.findByRole("list", {
      name: "Max length layer stack",
    })
    const rows = within(stack).getAllByRole("listitem")
    expect(rows[0]).toHaveTextContent("ISO")
    expect(rows[0]).toHaveTextContent("70")
    expect(rows[1]).toHaveTextContent("EPC 2023")
    expect(rows[1]).toHaveTextContent("140")
    expect(rows[2]).toHaveTextContent("CSM 1.2")
    expect(rows[2]).toHaveTextContent("removed")
    expect(rows[3]).toHaveTextContent("Effective")
    expect(rows[3]).toHaveTextContent("removed")
  })

  it("chips an inherited value with the ancestor's ordinal", () => {
    renderChip({
      iso: 70,
      effective: 140,
      state: "set",
      source: LAYERS[0],
      stack: [{ layer: LAYERS[0], value: 140 }],
    })
    const trigger = screen.getByRole("button", {
      name: "Max length provenance: Inherited from EPC 2023: 140",
    })
    expect(trigger).toHaveTextContent("1")
  })
})
