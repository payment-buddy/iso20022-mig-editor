import { describe, expect, it } from "vitest"
import { treeKeyAction, isTreeKey, type KeyRow } from "./treeKeymap"

// Row shapes only — the keymap is pure over (key, rows, index).

const rows: KeyRow[] = [
  { path: "/Doc", parentPath: null, hasChildren: true, expanded: true },
  { path: "/Doc/A", parentPath: "/Doc", hasChildren: true, expanded: false },
  { path: "/Doc/B", parentPath: "/Doc", hasChildren: false, expanded: false },
]

describe("treeKeyAction", () => {
  it("moves focus with arrows, Home/End and paging", () => {
    expect(treeKeyAction("ArrowDown", rows, 0)).toEqual({
      type: "focus",
      path: "/Doc/A",
    })
    expect(treeKeyAction("ArrowUp", rows, 1)).toEqual({
      type: "focus",
      path: "/Doc",
    })
    expect(treeKeyAction("ArrowUp", rows, 0)).toBeNull()
    expect(treeKeyAction("ArrowDown", rows, 2)).toBeNull()
    expect(treeKeyAction("Home", rows, 2)).toEqual({
      type: "focus",
      path: "/Doc",
    })
    expect(treeKeyAction("End", rows, 0)).toEqual({
      type: "focus",
      path: "/Doc/B",
    })
    // Paging clamps to the ends (PAGE = 10 > 3 rows).
    expect(treeKeyAction("PageDown", rows, 0)).toEqual({
      type: "focus",
      path: "/Doc/B",
    })
    expect(treeKeyAction("PageUp", rows, 2)).toEqual({
      type: "focus",
      path: "/Doc",
    })
  })

  it("expands/collapses with ← → Space + - *", () => {
    // → on a collapsed parent opens it; on an open one moves into it.
    expect(treeKeyAction("ArrowRight", rows, 1)).toEqual({
      type: "open",
      path: "/Doc/A",
    })
    expect(treeKeyAction("ArrowRight", rows, 0)).toEqual({
      type: "focus",
      path: "/Doc/A",
    })
    // ← collapses an open parent; on a leaf it goes to the parent.
    expect(treeKeyAction("ArrowLeft", rows, 0)).toEqual({
      type: "collapse",
      path: "/Doc",
    })
    expect(treeKeyAction("ArrowLeft", rows, 2)).toEqual({
      type: "focus",
      path: "/Doc",
    })
    expect(treeKeyAction(" ", rows, 0)).toEqual({
      type: "toggle",
      path: "/Doc",
    })
    expect(treeKeyAction(" ", rows, 2)).toBeNull()
    expect(treeKeyAction("+", rows, 1)).toEqual({
      type: "open",
      path: "/Doc/A",
    })
    expect(treeKeyAction("-", rows, 0)).toEqual({
      type: "collapse",
      path: "/Doc",
    })
    expect(treeKeyAction("*", rows, 0)).toEqual({
      type: "expandSubtree",
      path: "/Doc",
    })
    expect(treeKeyAction("*", rows, 2)).toBeNull()
  })

  it("ignores non-tree keys and invalid indices", () => {
    expect(treeKeyAction("x", rows, 0)).toBeNull()
    expect(treeKeyAction("ArrowDown", rows, -1)).toBeNull()
    expect(treeKeyAction("ArrowDown", [], 0)).toBeNull()
  })

  it("isTreeKey covers exactly the handled keys", () => {
    for (const key of ["ArrowDown", "ArrowLeft", " ", "*", "Home", "PageUp"])
      expect(isTreeKey(key)).toBe(true)
    expect(isTreeKey("x")).toBe(false)
    expect(isTreeKey("Enter")).toBe(false)
  })
})
