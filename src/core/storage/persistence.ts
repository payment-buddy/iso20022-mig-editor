// Persistent storage.
//
// By default a browser keeps an origin's IndexedDB "best effort": when the
// disk runs low it may evict the lot, without asking. Here that is the only
// copy of the user's MIGs. `navigator.storage.persist()` asks the browser to
// exempt this origin; it may agree, refuse, or (Firefox) ask the user.
// Either way the user clearing site data still deletes everything — this
// narrows the risk, it doesn't replace a backup.

/**
 * - `persisted`: the browser won't evict the data to free space.
 * - `best-effort`: it may.
 * - `unknown`: the browser has no Storage API to ask (or it failed).
 */
export type Persistence = "persisted" | "best-effort" | "unknown"

function storage(): StorageManager | null {
  if (typeof navigator === "undefined") return null
  // Absent on an insecure origin and in older browsers, whatever the types say.
  return (navigator.storage as StorageManager | undefined) ?? null
}

/** Whether the stored data is currently protected from eviction. */
export async function getPersistence(): Promise<Persistence> {
  const manager = storage()
  if (!manager?.persisted) return "unknown"
  try {
    return (await manager.persisted()) ? "persisted" : "best-effort"
  } catch (err) {
    console.error("Failed to read the storage persistence state:", err)
    return "unknown"
  }
}

/**
 * Ask the browser to protect the stored data from eviction, and report where
 * that leaves it. Asks only if it isn't protected already — a second request
 * can prompt the user a second time. Never throws.
 */
export async function requestPersistence(): Promise<Persistence> {
  const current = await getPersistence()
  if (current !== "best-effort") return current
  try {
    const manager = storage()
    if (!manager?.persist) return current
    return (await manager.persist()) ? "persisted" : "best-effort"
  } catch (err) {
    console.error("Failed to request persistent storage:", err)
    return current
  }
}
