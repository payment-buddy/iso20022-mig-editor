import {
  CheckCircleIcon,
  SpinnerIcon,
  WarningIcon,
} from "@phosphor-icons/react"

import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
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
/** Said twice — once to the eye as a tooltip, once to a screen reader. */
const SAVE_ERROR_DETAIL =
  "The last change could not be saved to this browser’s storage."

export function SaveIndicator({ state }: { state: SaveState }) {
  if (state.status === "idle") return null

  if (state.status === "error") {
    return (
      <Tooltip>
        <TooltipTrigger
          render={
            // The colour is not the message: the icon and the word carry it too.
            <span
              role="alert"
              tabIndex={0}
              className="flex items-center gap-1 text-destructive outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
            >
              <WarningIcon className="size-3.5 shrink-0" aria-hidden />
              Not saved
              {/* The alert has to say the whole thing on its own: the tooltip
                  beside it is visual, and this is the one state where nothing
                  else in the app reports the problem. */}
              <span className="sr-only"> — {SAVE_ERROR_DETAIL}</span>
            </span>
          }
        />
        <TooltipContent>{SAVE_ERROR_DETAIL}</TooltipContent>
      </Tooltip>
    )
  }

  const saving = state.status === "saving"
  const body = (
    <span
      className={cn(
        "flex items-center gap-1",
        saving && "text-muted-foreground"
      )}
    >
      {saving ? (
        <SpinnerIcon className="size-3.5 shrink-0 animate-spin" aria-hidden />
      ) : (
        <CheckCircleIcon className="size-3.5 shrink-0" aria-hidden />
      )}
      {saving ? "Saving…" : "Saved"}
      {/* Same again: the timestamp reads to a screen reader whether or not a
          pointer ever finds the tooltip. */}
      {!saving && (
        <span className="sr-only"> at {formatLocalDateTime(state.at)}</span>
      )}
    </span>
  )

  // Mid-write there is no time to report yet, so "Saving…" carries no tooltip.
  if (saving) return body

  // Deliberately not focusable, unlike the error state: "Saved" retracts after
  // a couple of seconds, and a tab stop that comes and goes under a keyboard
  // user costs more than the timestamp is worth. The sr-only copy above is how
  // that information stays reachable without a pointer.
  return (
    <Tooltip>
      <TooltipTrigger render={body} />
      <TooltipContent>
        Last saved {formatLocalDateTime(state.at)}
      </TooltipContent>
    </Tooltip>
  )
}
