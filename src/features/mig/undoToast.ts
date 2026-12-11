// The one shape for "that happened, and here's the way back": a toast naming
// what a reversible action just did, carrying an Undo that reverses it.
//
// Shared so the screens raising these can't drift apart — a delete and a restore
// look identical to the user, so they must behave identically. Two details are
// easy to get wrong separately: Base UI's `Toast.Action` does *not* dismiss on
// click, so undo has to close its own toast (a spent Undo left on screen invites
// a second click that silently does nothing), and the toast has to outlive the
// 5s default because it carries an action that must outlast reading it. Nothing
// is lost when it expires — these actions are recoverable the long way round.

import { toast } from "@/components/ui/toast"

/** How long an undoable toast stays up. Longer than the 5s default. */
export const UNDO_TIMEOUT_MS = 10_000

export function undoToast({
  title,
  description,
  onUndo,
}: {
  /** Names what just happened, e.g. "Moved EPC 1.0 to the Trash". */
  title: string
  /** Detail when the title can't carry it all, e.g. the names behind a count. */
  description?: string | undefined
  /** Reverses it. Runs after the toast closes itself. */
  onUndo: () => void
}): void {
  const id = toast.add({
    type: "info",
    title,
    description,
    timeout: UNDO_TIMEOUT_MS,
    actionProps: {
      children: "Undo",
      onClick: () => {
        toast.close(id)
        onUndo()
      },
    },
  })
}
