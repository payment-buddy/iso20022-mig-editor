// The tree's key → action mapping (spec §3.10), extracted from the view so it
// is unit-testable without a DOM. The caller owns focus/expansion state; this
// just says what a key means given the visible rows and the active index.

import { PAGE } from "./treeModel"

/** The row shape the keymap needs — a structural subset of `TreeRow`. */
export interface KeyRow {
  path: string
  parentPath: string | null
  hasChildren: boolean
  expanded: boolean
}

export type TreeKeyAction =
  | { type: "focus"; path: string }
  | { type: "open"; path: string }
  | { type: "collapse"; path: string }
  | { type: "toggle"; path: string }
  | { type: "expandSubtree"; path: string }

/**
 * Resolve a keydown on the tree to an action, or `null` when the key isn't a
 * tree key (the event should fall through). `index` is the active row's
 * position in `rows`; a negative index means no active row (no action).
 */
export function treeKeyAction(
  key: string,
  rows: readonly KeyRow[],
  index: number
): TreeKeyAction | null {
  if (index < 0 || index >= rows.length) return null
  const row = rows[index]
  const focus = (i: number): TreeKeyAction => ({
    type: "focus",
    path: rows[i].path,
  })

  switch (key) {
    case "ArrowDown":
      return index < rows.length - 1 ? focus(index + 1) : null
    case "ArrowUp":
      return index > 0 ? focus(index - 1) : null
    case "Home":
      return focus(0)
    case "End":
      return focus(rows.length - 1)
    case "PageDown":
      return focus(Math.min(index + PAGE, rows.length - 1))
    case "PageUp":
      return focus(Math.max(index - PAGE, 0))
    case "ArrowRight":
      if (row.hasChildren && !row.expanded)
        return { type: "open", path: row.path }
      if (row.hasChildren && index < rows.length - 1) return focus(index + 1)
      return null
    case "ArrowLeft":
      if (row.hasChildren && row.expanded)
        return { type: "collapse", path: row.path }
      if (row.parentPath) return { type: "focus", path: row.parentPath }
      return null
    case " ":
      return row.hasChildren ? { type: "toggle", path: row.path } : null
    case "+":
      return row.hasChildren ? { type: "open", path: row.path } : null
    case "-":
      return row.hasChildren ? { type: "collapse", path: row.path } : null
    case "*":
      return row.hasChildren ? { type: "expandSubtree", path: row.path } : null
    default:
      return null
  }
}

/** Keys the tree handles — callers preventDefault on these. */
export function isTreeKey(key: string): boolean {
  return [
    "ArrowDown",
    "ArrowUp",
    "Home",
    "End",
    "PageDown",
    "PageUp",
    "ArrowRight",
    "ArrowLeft",
    " ",
    "+",
    "-",
    "*",
  ].includes(key)
}
