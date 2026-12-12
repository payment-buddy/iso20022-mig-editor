// Persistence for MIGs: one `MigRecord` per MIG in the `mig` object store,
// keyed by the MIG's stable `id`. `name:version` is indexed alongside
// (`MIG_BY_KEY`) because routes and files still use it — but it is no longer
// the key, so renaming is a plain record update.

import type { MessageImplementationGuide } from "@/core/types/types"
import { MIG_BY_KEY, request, STORE_MIG, withStore, withStores } from "./db"
import { migRecord, type MigRecord } from "./schema"
import { publishChange } from "./sync"

/**
 * Save (insert or replace) a MIG under its stable id, and announce the write
 * to the other tabs.
 */
export async function saveMig(mig: MessageImplementationGuide): Promise<void> {
  await withStore(STORE_MIG, (s) => s.put(migRecord(mig), mig.id), "readwrite")
  publishChange({ store: STORE_MIG, id: mig.id })
}

/**
 * Write a MIG that is expected to be stored already — what an open editor
 * does. Resolves `false`, having written nothing, when no record is stored
 * under its id: the MIG was deleted, trashed, or displaced by a restore from
 * the trash since it was loaded, and a plain `saveMig` would quietly bring it
 * back (next to whatever now holds its `name:version`). The check and the
 * write share one transaction, so a delete cannot slip in between.
 */
export async function updateMig(
  mig: MessageImplementationGuide
): Promise<boolean> {
  const found = await withStores([STORE_MIG], "readwrite", async (stores) => {
    const store = stores[STORE_MIG]
    const key = await request<IDBValidKey | undefined>(store.getKey(mig.id))
    if (key === undefined) return false
    store.put(migRecord(mig), mig.id)
    return true
  })
  if (found) publishChange({ store: STORE_MIG, id: mig.id })
  return found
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
