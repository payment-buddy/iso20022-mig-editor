// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest"
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, render } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import {
  activeBindings,
  comboKeys,
  registerBindings,
  useKeymap,
} from "./keymap"

afterEach(cleanup)
afterEach(() => vi.unstubAllGlobals())

const press = (
  key: string,
  init: Partial<KeyboardEventInit> = {},
  target: EventTarget = window
) => {
  const e = new KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
    ...init,
  })
  target.dispatchEvent(e)
  return e
}

describe("keymap registry", () => {
  it("dispatches a bare key and unregisters cleanly", () => {
    const onTrigger = vi.fn()
    const off = registerBindings([
      { combo: "/", description: "d", group: "g", onTrigger },
    ])
    press("/")
    expect(onTrigger).toHaveBeenCalledTimes(1)
    off()
    press("/")
    expect(onTrigger).toHaveBeenCalledTimes(1)
  })

  it("matches / when the layout needs Shift for it", () => {
    const onTrigger = vi.fn()
    const off = registerBindings([
      { combo: "/", description: "d", group: "g", onTrigger },
    ])
    press("/", { shiftKey: true })
    expect(onTrigger).toHaveBeenCalledTimes(1)
    off()
  })

  it("keeps plain keys quiet while a dialog or menu is open", () => {
    const plain = vi.fn()
    const chord = vi.fn()
    const off = registerBindings([
      { combo: "n", description: "n", group: "g", onTrigger: plain },
      { combo: "mod+z", description: "z", group: "g", onTrigger: chord },
    ])
    for (const role of ["dialog", "menu"]) {
      const popup = document.createElement("div")
      popup.setAttribute("role", role)
      popup.setAttribute("data-open", "")
      document.body.append(popup)
      press("n")
      press("z", { ctrlKey: true })
      popup.remove()
    }
    expect(plain).not.toHaveBeenCalled()
    expect(chord).toHaveBeenCalledTimes(2)
    press("n")
    expect(plain).toHaveBeenCalledTimes(1)
    off()
  })

  it("ignores plain keys during IME composition or when already handled", () => {
    const plain = vi.fn()
    const off = registerBindings([
      { combo: "n", description: "n", group: "g", onTrigger: plain },
    ])
    press("n", { isComposing: true })
    window.addEventListener("keydown", (e) => e.preventDefault(), {
      once: true,
      capture: true,
    })
    press("n")
    expect(plain).not.toHaveBeenCalled()
    off()
  })

  it("matches mod/shift chords (mod = ⌘ or Ctrl)", () => {
    const undo = vi.fn()
    const redo = vi.fn()
    const off = registerBindings([
      { combo: "mod+z", description: "u", group: "g", onTrigger: undo },
      { combo: "mod+shift+z", description: "r", group: "g", onTrigger: redo },
    ])
    press("z", { ctrlKey: true })
    press("z", { metaKey: true })
    expect(undo).toHaveBeenCalledTimes(2)
    expect(redo).not.toHaveBeenCalled()
    press("z", { ctrlKey: true, shiftKey: true })
    expect(redo).toHaveBeenCalledTimes(1)
    // A plain z (no modifier) matches neither.
    press("z")
    expect(undo).toHaveBeenCalledTimes(2)
    off()
  })

  it("matches shifted characters like ? regardless of the shift flag", () => {
    const onTrigger = vi.fn()
    const off = registerBindings([
      { combo: "?", description: "d", group: "g", onTrigger },
    ])
    press("?", { shiftKey: true })
    expect(onTrigger).toHaveBeenCalledTimes(1)
    off()
  })

  it("skips bindings while a text field has focus unless allowInInput", () => {
    const guarded = vi.fn()
    const allowed = vi.fn()
    const off = registerBindings([
      { combo: "n", description: "d", group: "g", onTrigger: guarded },
      {
        combo: "mod+k",
        description: "d",
        group: "g",
        allowInInput: true,
        onTrigger: allowed,
      },
    ])
    const input = document.createElement("input")
    document.body.appendChild(input)
    press("n", {}, input)
    expect(guarded).not.toHaveBeenCalled()
    press("k", { ctrlKey: true }, input)
    expect(allowed).toHaveBeenCalledTimes(1)
    input.remove()
    press("n")
    expect(guarded).toHaveBeenCalledTimes(1)
    off()
  })

  it("later registrations shadow earlier ones; returning false falls through", () => {
    const base = vi.fn()
    const shadow = vi.fn(() => false as const)
    const offBase = registerBindings([
      { combo: "x", description: "d", group: "g", onTrigger: base },
    ])
    const offShadow = registerBindings([
      { combo: "x", description: "d", group: "g", onTrigger: shadow },
    ])
    press("x")
    // The shadowing binding declined (false) → the event fell through to base.
    expect(shadow).toHaveBeenCalledTimes(1)
    expect(base).toHaveBeenCalledTimes(1)
    offShadow()
    offBase()
  })

  it("lists active bindings for the ? overlay, hiding hidden ones", () => {
    const off = registerBindings([
      { combo: "a", description: "A", group: "g", onTrigger: () => {} },
      {
        combo: "b",
        description: "B",
        group: "g",
        hidden: true,
        onTrigger: () => {},
      },
    ])
    const combos = activeBindings().map((b) => b.combo)
    expect(combos).toContain("a")
    expect(combos).not.toContain("b")
    off()
  })

  it("useKeymap registers for the component lifetime with fresh handlers", async () => {
    const user = userEvent.setup()
    const seen: number[] = []
    function Probe({ value }: { value: number }) {
      useKeymap([
        {
          combo: "j",
          description: "d",
          group: "g",
          onTrigger: () => void seen.push(value),
        },
      ])
      return null
    }
    const { rerender, unmount } = render(<Probe value={1} />)
    await user.keyboard("j")
    rerender(<Probe value={2} />)
    await user.keyboard("j")
    // The handler saw the re-rendered value — no stale closure.
    expect(seen).toEqual([1, 2])
    unmount()
    await user.keyboard("j")
    expect(seen).toEqual([1, 2])
  })
})

describe("comboKeys", () => {
  // IS_MAC is read once at module load, so each platform needs a fresh import.
  const keysOn = async (platform: string, combo: string) => {
    vi.resetModules()
    vi.stubGlobal("navigator", { platform })
    const mod = await import("./keymap")
    return mod.comboKeys(combo)
  }

  it("splits a combo into one key per box", () => {
    expect(comboKeys("/")).toEqual(["/"])
    expect(comboKeys("?")).toEqual(["?"])
    expect(comboKeys("n")).toEqual(["N"])
    expect(comboKeys("F8")).toEqual(["F8"])
  })

  it("names modifiers the way Windows does", async () => {
    expect(await keysOn("Win32", "mod+shift+z")).toEqual(["Ctrl", "Shift", "Z"])
    expect(await keysOn("Win32", "alt+n")).toEqual(["Alt", "N"])
  })

  it("names modifiers the way a Mac does", async () => {
    expect(await keysOn("MacIntel", "mod+shift+z")).toEqual(["⌘", "⇧", "Z"])
    expect(await keysOn("MacIntel", "alt+n")).toEqual(["⌥", "N"])
  })
})
