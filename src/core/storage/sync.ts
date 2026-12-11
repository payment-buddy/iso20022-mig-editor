// Multi-tab change notification (spec §3.11).
//
// Two tabs on the same MIG are last-writer-wins — the editor autosaves, and
// nothing arbitrates between them. What must not happen is a tab quietly
// showing, and then saving over, state another tab replaced. So every write
// announces itself on a `BroadcastChannel`, and screens that hold storage state
// react: the lists refresh, and the editor tells you its MIG changed underneath.
//
// A `BroadcastChannel` never delivers to the context that posted, so anything a
// listener receives came from another tab. Each `mig` change carries the record's
// `rev` — the monotonic stamp bumped on every save — so a listener can tell a
// newer write from one it has already seen.

import type { STORE_MIG, STORE_REVISION, STORE_TRASH } from "./schema"

export type StorageChange =
  /** A MIG was written; `rev` is its new stamp. */
  | { store: typeof STORE_MIG; id: string; rev: number }
  /** A MIG record was removed (deleted outright, or trashed). */
  | { store: typeof STORE_MIG; id: string; deleted: true }
  /** A MIG's revision history changed. */
  | { store: typeof STORE_REVISION; migId: string }
  /** The trash changed (something moved in, out, or was purged). */
  | { store: typeof STORE_TRASH }

const CHANNEL = "iso20022-storage"

let channel: BroadcastChannel | null | undefined

/** The shared channel, or `null` where the browser has none (then this no-ops). */
function get(): BroadcastChannel | null {
  if (channel === undefined) {
    channel =
      typeof BroadcastChannel === "undefined"
        ? null
        : new BroadcastChannel(CHANNEL)
  }
  return channel
}

/** Announce a write to the other tabs. Never throws — notification is best-effort. */
export function publishChange(change: StorageChange): void {
  try {
    get()?.postMessage(change)
  } catch (err) {
    console.error("Failed to announce a storage change:", err)
  }
}

/** Listen for writes from *other* tabs. Returns an unsubscribe function. */
export function subscribeStorage(
  listener: (change: StorageChange) => void
): () => void {
  const bc = get()
  if (!bc) return () => {}
  const onMessage = (e: MessageEvent<StorageChange>) => listener(e.data)
  bc.addEventListener("message", onMessage)
  return () => bc.removeEventListener("message", onMessage)
}

/** Close the shared channel (tests, and the reset flow). */
export function closeSync(): void {
  channel?.close()
  channel = undefined
}
