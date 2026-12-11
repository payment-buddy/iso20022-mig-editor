import { useReducer } from "react"
import type { MessageImplementationGuide } from "@/core/types/types"
import { editorHistory } from "./editorHistory"

/** Cap the undo history so a long editing session can't grow it unbounded. */
const UNDO_LIMIT = 100

export interface EditorHistoryControls {
  /**
   * Make `next` the MIG's state as an edit: the state it replaces becomes
   * undoable and any redo is dropped.
   */
  persist: (next: MessageImplementationGuide) => void
  undo: () => void
  redo: () => void
  canUndo: boolean
  canRedo: boolean
}

/**
 * Undo/redo over whole-MIG snapshots. The stacks live in the session store
 * (`editorHistory.ts`), keyed by MIG key, so they survive navigation and a
 * rename; this hook is the editor's way of moving `mig` through them, with
 * `apply` being how a state is put in force (reflected and autosaved).
 *
 * Handlers look the stacks up from the store themselves and bump a reducer so
 * React re-reads them; render only reads, never mutates.
 */
export function useEditorHistory(
  migKey: string,
  mig: MessageImplementationGuide | null,
  apply: (next: MessageImplementationGuide) => void
): EditorHistoryControls {
  const history = editorHistory(migKey)
  const [, bump] = useReducer((n: number) => n + 1, 0)

  // Edits push onto `past` and clear `future`; undo/redo move the current
  // state between them.
  const persist = (next: MessageImplementationGuide) => {
    if (mig) {
      const h = editorHistory(migKey)
      h.past = [...h.past, mig].slice(-UNDO_LIMIT)
      h.future = []
      bump()
    }
    apply(next)
  }

  const undo = () => {
    const h = editorHistory(migKey)
    if (!mig || h.past.length === 0) return
    const prev = h.past[h.past.length - 1]
    h.past = h.past.slice(0, -1)
    h.future = [...h.future, mig]
    bump()
    apply(prev)
  }

  const redo = () => {
    const h = editorHistory(migKey)
    if (!mig || h.future.length === 0) return
    const next = h.future[h.future.length - 1]
    h.future = h.future.slice(0, -1)
    h.past = [...h.past, mig]
    bump()
    apply(next)
  }

  return {
    persist,
    undo,
    redo,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
  }
}
