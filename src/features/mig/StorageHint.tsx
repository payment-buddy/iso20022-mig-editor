import { useEffect, useState } from "react"
import { WarningIcon } from "@phosphor-icons/react"
import {
  getPersistence,
  requestPersistence,
  type Persistence,
} from "@/core/storage/persistence"

const LINK =
  "rounded-sm text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/30"

/**
 * The standing reminder under the MIG list that this browser holds the only
 * copy, with the way to take another — and what the browser has said about
 * keeping it: by default it may evict stored data when the disk runs low
 * (`core/storage/persistence.ts`). The upload asks it not to; this line shows
 * the answer, and offers to ask where it hasn't been asked or said no.
 */
export function StorageHint({ onBackUp }: { onBackUp: () => void }) {
  const [persistence, setPersistence] = useState<Persistence>("unknown")
  // Asked from here and refused: say so, rather than offer the same button.
  const [refused, setRefused] = useState(false)

  useEffect(() => {
    let active = true
    void getPersistence().then((state) => {
      if (active) setPersistence(state)
    })
    return () => {
      active = false
    }
  }, [])

  const ask = async () => {
    const state = await requestPersistence()
    setPersistence(state)
    setRefused(state === "best-effort")
  }

  return (
    <p className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
      <WarningIcon className="size-3.5 shrink-0" aria-hidden />
      MIGs are stored only in this browser.
      <button type="button" onClick={onBackUp} className={LINK}>
        Back up all
      </button>
      regularly — clearing browser data deletes them.
      <span aria-live="polite" className="contents">
        {persistence === "persisted" &&
          "The browser has agreed not to clear them on its own to free space."}
        {persistence === "best-effort" &&
          (refused ? (
            "The browser declined to protect them for now, so it may still clear them when disk space runs low."
          ) : (
            <>
              The browser may also clear them on its own when disk space runs
              low.
              <button type="button" onClick={() => void ask()} className={LINK}>
                Ask it not to
              </button>
            </>
          ))}
      </span>
    </p>
  )
}
