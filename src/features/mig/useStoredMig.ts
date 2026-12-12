import { useCallback, useEffect, useRef, useState } from "react"
import { getMigKey } from "@/core/mig/migKey"
import { STORE_MIG } from "@/core/storage/db"
import { loadAllMigs, updateMig } from "@/core/storage/migStore"
import { subscribeStorage } from "@/core/storage/sync"
import type { MessageImplementationGuide } from "@/core/types/types"
import type { SaveState } from "./SaveIndicator"

export type StoredMigStatus = "loading" | "missing" | "ready"

/**
 * How long "Saved" stays up before retracting itself. Long enough to catch out
 * of the corner of an eye, short enough not to read as a permanent claim about
 * a document that is being edited continuously.
 */
const SAVED_VISIBLE_MS = 2000

export interface StoredMig {
  status: StoredMigStatus
  /** The MIG stored under the key; `null` until loaded, or when there is none. */
  mig: MessageImplementationGuide | null
  /** Every stored MIG — the pool the parent picker and the chain resolve against. */
  allMigs: MessageImplementationGuide[]
  /** Another tab wrote this MIG while it was open here. Cleared by `reload`. */
  staleInOtherTab: boolean
  /**
   * This MIG is no longer in storage — another tab deleted or trashed it, or
   * restored a trashed MIG over its `name:version`. Edits still show here but
   * are not written. Cleared by `reload`.
   */
  deletedElsewhere: boolean
  /** What the autosave is doing, for the header indicator. */
  saveState: SaveState
  /** Read the MIG and the pool again from storage. */
  reload: () => void
  /** Take `next` as the MIG's state: reflect it here and autosave it. */
  apply: (next: MessageImplementationGuide) => void
  /**
   * Write `next` without reflecting it here, tracked by the save indicator.
   * For a write the caller sequences on — the rename, which re-routes after.
   * Rejects when the write fails.
   */
  save: (next: MessageImplementationGuide) => Promise<void>
}

/**
 * The editor's hold on storage: the MIG under `migKey`, the pool of MIGs its
 * chain resolves against, the autosave and its indicator state, and the
 * cross-tab staleness flag. It knows nothing about undo — `apply` is a plain
 * "this is the state now".
 *
 * (Not "useMigDocument": a `MigDocument` is the file shape, and this is the
 * stored one.)
 */
export function useStoredMig(migKey: string): StoredMig {
  const [status, setStatus] = useState<StoredMigStatus>("loading")
  const [mig, setMig] = useState<MessageImplementationGuide | null>(null)
  const [allMigs, setAllMigs] = useState<MessageImplementationGuide[]>([])
  // Another tab wrote this MIG while it was open here (spec §3.11). Saving is
  // last-writer-wins, so the only safe move is to say so and offer a reload.
  const [staleInOtherTab, setStaleInOtherTab] = useState(false)
  // The record is gone. Unlike a stale MIG this is not last-writer-wins: a
  // save must not bring a deleted MIG back, least of all beside the one that
  // replaced it under the same `name:version`. The announcement from the other
  // tab is only the early warning (and best-effort); what holds the line is
  // `write` below, which finds out from the store itself.
  const [deletedElsewhere, setDeletedElsewhere] = useState(false)
  const [saveState, setSaveState] = useState<SaveState>({ status: "idle" })

  // Follow a save for the indicator. Edits can overlap — a save is in flight
  // while the next keystroke starts another — and they can settle out of order,
  // so only the newest may report: an earlier one landing late must not paint
  // "Saved" over a newer failure. Returns the promise so callers that need to
  // sequence on the write still can; rejection handling here is separate, so it
  // neither swallows their error nor leaves one unhandled.
  //
  // "Saved" then clears itself: it confirms a write just happened, and a
  // confirmation that never leaves stops being one. A *failure* does not clear —
  // nothing else reports it, and it stays true until the next save succeeds.
  const saveSeq = useRef(0)
  const savedTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (savedTimer.current) clearTimeout(savedTimer.current)
    },
    []
  )
  const trackSave = useCallback(<T>(write: Promise<T>): Promise<T> => {
    const mine = ++saveSeq.current
    if (savedTimer.current) clearTimeout(savedTimer.current)
    setSaveState({ status: "saving" })
    write.then(
      () => {
        if (mine !== saveSeq.current) return
        setSaveState({ status: "saved", at: Date.now() })
        savedTimer.current = setTimeout(() => {
          // Only retract the confirmation if it is still the thing on screen.
          setSaveState((s) => (s.status === "saved" ? { status: "idle" } : s))
        }, SAVED_VISIBLE_MS)
      },
      (err: unknown) => {
        console.error("Failed to save MIG:", err)
        if (mine === saveSeq.current) setSaveState({ status: "error" })
      }
    )
    return write
  }, [])

  // Read the MIG and the pool it resolves its chain against. `alive` guards a
  // load that lands after the editor moved on.
  const load = useCallback(
    (alive: () => boolean = () => true) =>
      loadAllMigs()
        .then((all) => {
          if (!alive()) return
          const found = all.find((m) => getMigKey(m) === migKey) ?? null
          setAllMigs(all)
          setMig(found)
          setStatus(found ? "ready" : "missing")
          setStaleInOtherTab(false)
          setDeletedElsewhere(false)
        })
        .catch((err) => {
          console.error("Failed to load MIG:", err)
          if (alive()) setStatus("missing")
        }),
    [migKey]
  )

  useEffect(() => {
    let active = true
    void load(() => active)
    return () => {
      active = false
    }
  }, [load])

  // A change from another tab: to this MIG, flag it; to any other, just take
  // the new pool in (it feeds the parent picker and the chain). A write to this
  // MIG after its deletion means it is back (restored from the trash), which
  // makes it merely stale again.
  const migId = mig?.id
  useEffect(
    () =>
      subscribeStorage((change) => {
        if (change.store !== STORE_MIG) return
        if (change.id !== migId) void loadAllMigs().then(setAllMigs)
        else if (change.deleted) setDeletedElsewhere(true)
        else {
          setDeletedElsewhere(false)
          setStaleInOtherTab(true)
        }
      }),
    [migId]
  )

  // The editor only ever updates a MIG it loaded, so its writes refuse to
  // create one: a record that is gone stays gone, and the save fails.
  const write = useCallback(async (next: MessageImplementationGuide) => {
    if (await updateMig(next)) return
    setDeletedElsewhere(true)
    throw new Error(`MIG ${next.id} is no longer in storage`)
  }, [])

  const save = useCallback(
    async (next: MessageImplementationGuide) => {
      await trackSave(write(next))
    },
    [trackSave, write]
  )

  const apply = useCallback(
    (next: MessageImplementationGuide) => {
      setMig(next)
      setAllMigs((prev) => prev.map((m) => (m.id === next.id ? next : m)))
      void trackSave(write(next))
    },
    [trackSave, write]
  )

  const reload = useCallback(() => void load(), [load])

  return {
    status,
    mig,
    allMigs,
    staleInOtherTab,
    deletedElsewhere,
    saveState,
    reload,
    apply,
    save,
  }
}
