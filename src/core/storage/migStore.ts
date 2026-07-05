// Persistence for MIGs: one `MigRecord` per MIG in the `mig` object store,
// keyed by the MIG's stable `id`. `name:version` is indexed alongside
// (`MIG_BY_KEY`) because routes and files still use it — but it is no longer
// the key, so renaming is a plain record update.

import type { MessageImplementationGuide } from "@/core/types/types"
import { MIG_BY_KEY, request, STORE_MIG, withStore, withStores } from "./db"
import { migRecord, type MigRecord } from "./schema"
import { publishChange } from "./sync"

/**
 * Save (insert or replace) a MIG under its stable id, bumping its `rev`, and
 * announce the write to the other tabs. Resolves with the new `rev`.
 */
export async function saveMig(
  mig: MessageImplementationGuide
): Promise<number> {
  const rev = await withStores([STORE_MIG], "readwrite", async (stores) => {
    const store = stores[STORE_MIG]
    const existing = await request<MigRecord | undefined>(store.get(mig.id))
    const next = (existing?.rev ?? 0) + 1
    store.put(migRecord(mig, next), mig.id)
    return next
  })
  publishChange({ store: STORE_MIG, id: mig.id, rev })
  return rev
}

/** Load every stored MIG. */
export async function loadAllMigs(): Promise<MessageImplementationGuide[]> {
  const records = await withStore<MigRecord[]>(STORE_MIG, (s) => s.getAll())
  return records.map((r) => r.mig)
}

/** Load a single MIG by stable id, or `null` if absent. */
export async function loadMig(
  id: string
): Promise<MessageImplementationGuide | null> {
  const record = await withStore<MigRecord | undefined>(STORE_MIG, (s) =>
    s.get(id)
  )
  return record?.mig ?? null
}

/**
 * Load the MIG with this *human* key (`name:version`) — what a route carries.
 * The key is unique in practice (create, rename and import all check it); if a
 * database ever holds two, the first by id wins.
 */
export async function loadMigByKey(
  key: string
): Promise<MessageImplementationGuide | null> {
  const record = await withStores([STORE_MIG], "readonly", (stores) =>
    request<MigRecord | undefined>(stores[STORE_MIG].index(MIG_BY_KEY).get(key))
  )
  return record?.mig ?? null
}

/** Delete a MIG by stable id. */
export async function deleteMig(id: string): Promise<void> {
  await withStore(STORE_MIG, (s) => s.delete(id), "readwrite")
  publishChange({ store: STORE_MIG, id, deleted: true })
}
