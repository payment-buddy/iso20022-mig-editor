// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest"
import { afterEach, describe, expect, it } from "vitest"
import { act, cleanup, render, screen } from "@testing-library/react"
import { comboKeys, registerBindings } from "./keymap"
import { ShortcutOverlay } from "./ShortcutOverlay"

afterEach(cleanup)

/** Open the overlay the only way a user can — by pressing `?`. */
const openOverlay = () =>
  act(() => {
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "?", shiftKey: true, bubbles: true })
    )
  })

const TREE_FOOTNOTE = /Tree navigation/

describe("ShortcutOverlay", () => {
  it("omits the tree footnote when no tree is on screen (the MIG list)", () => {
    render(<ShortcutOverlay />)
    openOverlay()
    expect(screen.getByText("Keyboard shortcuts")).toBeInTheDocument()
    expect(screen.queryByText(TREE_FOOTNOTE)).not.toBeInTheDocument()
  })

  it("shows the tree footnote once a Tree binding is registered", () => {
    const off = registerBindings([
      {
        combo: "/",
        description: "Focus the tree filter",
        group: "Tree",
        onTrigger: () => {},
      },
    ])
    render(<ShortcutOverlay />)
    openOverlay()
    expect(screen.getByText(TREE_FOOTNOTE)).toBeInTheDocument()
    off()
  })

  it("boxes each key separately and joins them with +", () => {
    const off = registerBindings([
      {
        combo: "mod+shift+z",
        description: "Redo",
        group: "Editor",
        onTrigger: () => {},
      },
    ])
    render(<ShortcutOverlay />)
    openOverlay()
    const group = screen
      .getByText("Redo")
      .closest("div")!
      .querySelector("[data-slot='kbd-group']")!
    expect(group).toBeInTheDocument()
    // One <Kbd> per keystroke — not a single box holding the whole string.
    expect(group.querySelectorAll("[data-slot='kbd']")).toHaveLength(3)
    // Key *names* are the platform's (comboKeys' job); the "+" joining is ours.
    expect(group.textContent).toBe(comboKeys("mod+shift+z").join("+"))
    off()
  })

  it("does not list itself", () => {
    render(<ShortcutOverlay />)
    openOverlay()
    expect(
      screen.queryByText("Show keyboard shortcuts")
    ).not.toBeInTheDocument()
  })
})
