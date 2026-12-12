// The app-wide keyboard registry (spec §3.10):
// one window-level keydown listener dispatching to registered bindings,
// replacing the per-component `keydown` effects (the `/`-focus effect alone
// existed three times). Screens register bindings on mount via `useKeymap`;
// the `?` overlay renders the registry (`activeBindings`) so every shortcut
// is discoverable.

import { useEffect, useRef } from "react"

export interface KeyBinding {
  /**
   * Key combo: a bare key ("/", "n", "F8", "?") or modifier chords with
   * "mod+" (⌘ on Mac, Ctrl elsewhere — both accepted), "shift+", "alt+"
   * (e.g. "mod+k", "mod+shift+z"). Punctuation that requires Shift on some
   * layouts ("?", "*", "+", "/") matches by the produced character, so no
   * "shift+" prefix is needed.
   */
  combo: string
  /** Shown in the ? overlay, e.g. "Focus the tree filter". */
  description: string
  /** Overlay group heading, e.g. "Global", "Tree", "Editor". */
  group: string
  /** Fire even while a text field has focus (default: skipped there). */
  allowInInput?: boolean
  /** Keep the binding out of the ? overlay (internal duplicates). */
  hidden?: boolean
  /** Handle the key. Return `false` to decline (event falls through). */
  onTrigger(e: KeyboardEvent): void | boolean
}

interface ParsedCombo {
  key: string
  mod: boolean
  shift: boolean
  alt: boolean
  /** Shifted-character combos ("?", "*", "+") match whatever Shift state. */
  anyShift: boolean
}

// "/" is here because it is a shifted key on QWERTZ, Nordic and AZERTY layouts.
const SHIFTED_CHARS = new Set(["?", "*", "+", "_", "~", "!", "/"])

function parseCombo(combo: string): ParsedCombo {
  const parts = combo.split("+")
  // A trailing empty part means the literal "+" key ("mod++" or "+").
  const key = parts[parts.length - 1] || "+"
  const mods = parts.slice(0, -1).filter(Boolean)
  return {
    key: key.length === 1 ? key.toLowerCase() : key,
    mod: mods.includes("mod"),
    shift: mods.includes("shift"),
    alt: mods.includes("alt"),
    anyShift: SHIFTED_CHARS.has(key),
  }
}

function matches(e: KeyboardEvent, c: ParsedCombo): boolean {
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key
  if (key !== c.key) return false
  if ((e.metaKey || e.ctrlKey) !== c.mod) return false
  if (!c.anyShift && e.shiftKey !== c.shift) return false
  if (e.altKey !== c.alt) return false
  return true
}

/** Whether a keydown target is a text-editing control (bindings skip those). */
export function isTextEditing(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return (
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT" ||
    target.isContentEditable
  )
}

type Registered = KeyBinding & { parsed: ParsedCombo }

/**
 * Popups that own the keyboard while they are open. A docked sheet
 * (`data-docked`) is the exception: it sits beside the work, not over it.
 */
const OPEN_POPUP = ['[role="dialog"]', '[role="alertdialog"]', '[role="menu"]']
  .map((r) => `${r}[data-open]:not([data-docked])`)
  .join(",")

/**
 * Whether a plain-key binding (no ⌘/Ctrl/Alt) should stay quiet: another
 * handler already took the key, an IME is composing, or a dialog or menu is
 * open — a bare `n` or `d` must not act on the screen behind it.
 */
function isSuppressed(e: KeyboardEvent, c: ParsedCombo): boolean {
  if (c.mod || c.alt) return false
  if (e.defaultPrevented || e.isComposing) return true
  return document.querySelector(OPEN_POPUP) !== null
}

let registry: Registered[] = []
let listening = false

function onKeydown(e: KeyboardEvent) {
  const inText = isTextEditing(e.target)
  // Most-recently registered wins, so a screen can shadow a global binding.
  for (let i = registry.length - 1; i >= 0; i--) {
    const b = registry[i]
    if (!matches(e, b.parsed)) continue
    if (inText && !b.allowInInput) continue
    if (isSuppressed(e, b.parsed)) continue
    if (b.onTrigger(e) === false) continue
    e.preventDefault()
    return
  }
}

function sync() {
  if (typeof window === "undefined") return
  if (registry.length > 0 && !listening) {
    window.addEventListener("keydown", onKeydown)
    listening = true
  } else if (registry.length === 0 && listening) {
    window.removeEventListener("keydown", onKeydown)
    listening = false
  }
}

/** Register bindings; returns the unregister function. */
export function registerBindings(bindings: KeyBinding[]): () => void {
  const entries = bindings.map((b) => ({ ...b, parsed: parseCombo(b.combo) }))
  registry = [...registry, ...entries]
  sync()
  return () => {
    registry = registry.filter((r) => !entries.includes(r))
    sync()
  }
}

/** The currently registered bindings, in registration order — the ? overlay. */
export function activeBindings(): KeyBinding[] {
  return registry.filter((b) => !b.hidden)
}

/**
 * Register key bindings for the lifetime of a component. The bindings array
 * is re-read every render (handlers may close over fresh state) but the
 * registration itself is stable — no listener churn.
 */
export function useKeymap(bindings: KeyBinding[]): void {
  const ref = useRef(bindings)
  useEffect(() => {
    ref.current = bindings
  })
  useEffect(() => {
    // Delegate through the ref so each keydown sees the latest handlers.
    const delegates = ref.current.map((b, i): KeyBinding => ({
      ...b,
      onTrigger: (e) => ref.current[i]?.onTrigger(e),
    }))
    return registerBindings(delegates)
  }, [])
}

/**
 * Whether this is an Apple platform. A `mod+` binding still *accepts* both ⌘
 * and Ctrl everywhere (see `matches`) — only the label is platform-specific,
 * so a Mac user is never told to press "Ctrl" and a Windows user is never
 * shown a ⌘ their keyboard doesn't have.
 */
export const IS_MAC =
  typeof navigator !== "undefined" &&
  /Mac|iP(hone|ad|od)/.test(navigator.platform)

/**
 * A combo split into the keys to render, in press order — one `<Kbd>` each:
 * "mod+shift+z" → ["⌘", "⇧", "Z"] on a Mac, ["Ctrl", "Shift", "Z"] elsewhere.
 */
export function comboKeys(combo: string): string[] {
  const parts = combo.split("+")
  const key = parts[parts.length - 1] || "+"
  const mods = parts.slice(0, -1).filter(Boolean)
  const out: string[] = []
  if (mods.includes("mod")) out.push(IS_MAC ? "⌘" : "Ctrl")
  if (mods.includes("shift")) out.push(IS_MAC ? "⇧" : "Shift")
  if (mods.includes("alt")) out.push(IS_MAC ? "⌥" : "Alt")
  out.push(key.length === 1 ? key.toUpperCase() : key)
  return out
}
