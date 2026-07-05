// Session-scoped undo/redo stacks for the MIG editor (spec §3.4 "should"):
// module state keyed by MIG key, so the stacks survive in-app navigation and
// the editor's remounts (v1 lost them on any route change), and a rename
// carries them to the new key. Deliberately not persisted — a reload starts
// fresh, matching user expectations for undo.

import type { MessageImplementationGuide } from "@/core/types/types"

export interface EditorHistory {
  /** Prior states, oldest first (most recent last). */
  past: MessageImplementationGuide[]
  /** Undone states, in redo order (most recent last). */
  future: MessageImplementationGuide[]
}

const stacks = new Map<string, EditorHistory>()

/** The mutable history stacks for a MIG key (created empty on first use). */
export function editorHistory(migKey: string): EditorHistory {
  let h = stacks.get(migKey)
  if (!h) {
    h = { past: [], future: [] }
    stacks.set(migKey, h)
  }
  return h
}

/** Carry the stacks across a rename (old key → new key). */
export function moveEditorHistory(oldKey: string, newKey: string): void {
  const h = stacks.get(oldKey)
  if (!h) return
  stacks.delete(oldKey)
  stacks.set(newKey, h)
}

/** Test hook: drop all session history. */
export function clearEditorHistory(): void {
  stacks.clear()
}
