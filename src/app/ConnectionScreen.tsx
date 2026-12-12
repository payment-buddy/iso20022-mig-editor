import {
  ArrowClockwiseIcon,
  SpinnerGapIcon,
  WarningIcon,
} from "@phosphor-icons/react"
import { Button } from "@/components/ui/button"
import type { ConnectionEvent } from "@/core/storage/db"
import { reloadPage } from "@/lib/reload"

const COPY: Record<ConnectionEvent, { title: string; body: string }> = {
  blocked: {
    title: "Waiting for another tab",
    body: "This version of the app needs to upgrade the data stored in this browser, and an older version is still open in another tab. Close or reload the other tabs — this one carries on by itself as soon as they let go. Nothing has been changed yet.",
  },
  upgraded: {
    title: "This tab is out of date",
    body: "A newer version of the app was opened in another tab and upgraded the data stored in this browser. This tab can no longer save. Reload it to carry on in the new version — everything saved so far is kept.",
  },
  deleted: {
    title: "Storage was reset in another tab",
    body: "The data stored in this browser was deleted from another tab, so what this tab shows no longer exists. Reload it to start again.",
  },
}

/**
 * Shown when another tab stands between this one and the database (see
 * {@link ConnectionEvent}): either this tab waits for an older one to let go
 * (`blocked` — nothing to press, it resolves by itself), or a newer one has
 * taken the database and this tab must reload.
 */
export function ConnectionScreen({ event }: { event: ConnectionEvent }) {
  const { title, body } = COPY[event]
  const waiting = event === "blocked"

  return (
    <div
      role="alert"
      className="mx-auto flex min-h-svh max-w-lg flex-col justify-center gap-4 p-6"
    >
      <h1 className="flex items-center gap-2 text-base font-semibold tracking-tight">
        {waiting ? (
          <SpinnerGapIcon
            className="size-5 shrink-0 animate-spin text-muted-foreground"
            aria-hidden
          />
        ) : (
          <WarningIcon
            className="size-5 shrink-0 text-destructive"
            aria-hidden
          />
        )}
        {title}
      </h1>
      <p className="text-sm text-muted-foreground">{body}</p>
      {!waiting && (
        <div>
          <Button size="sm" onClick={reloadPage}>
            <ArrowClockwiseIcon data-icon="inline-start" aria-hidden />
            Reload
          </Button>
        </div>
      )}
    </div>
  )
}
