import {
  CheckCircleIcon,
  SpinnerIcon,
  WarningIcon,
} from "@phosphor-icons/react"

import { formatLocalDateTime } from "@/lib/datetime"
import { cn } from "@/lib/utils"

/**
 * What the editor's autosave is doing. There is no "unsaved" state on purpose:
 * every edit saves immediately, so the only gap is the write itself.
 *
 * `idle` renders nothing, and is both the state before anything has been written
 * (opening a MIG and reading it saves nothing, so "Saved" would be a lie) and
 * where `saved` returns once it has been seen. `error` never decays into it.
 */
export type SaveState =
  | { status: "idle" }
  | { status: "saving" }
  | { status: "saved"; at: number }
  | { status: "error" }

/**
 * The autosave's state, in the editor header.
 *
 * Deliberately not a live region for the routine states: an edit saves on every
 * keystroke-sized change, so announcing each "Saving…"/"Saved" would bury the
 * screen-reader user in chatter about something that is working. A *failed*
 * save is the opposite — nothing else reports it, and the work is at risk — so
 * that one is an alert.
 */
export function SaveIndicator({ state }: { state: SaveState }) {
  if (state.status === "idle") return null

  if (state.status === "error") {
    return (
      <span
        role="alert"
        className="flex items-center gap-1 text-destructive"
        // The colour is not the message: the icon and the word carry it too.
        title="The last change could not be saved to this browser's storage."
      >
        <WarningIcon className="size-3.5 shrink-0" aria-hidden />
        Not saved
      </span>
    )
  }

  const saving = state.status === "saving"
  return (
    <span
      className={cn(
        "flex items-center gap-1",
        saving && "text-muted-foreground"
      )}
      title={saving ? undefined : `Last saved ${formatLocalDateTime(state.at)}`}
    >
      {saving ? (
        <SpinnerIcon className="size-3.5 shrink-0 animate-spin" aria-hidden />
      ) : (
        <CheckCircleIcon className="size-3.5 shrink-0" aria-hidden />
      )}
      {saving ? "Saving…" : "Saved"}
    </span>
  )
}
