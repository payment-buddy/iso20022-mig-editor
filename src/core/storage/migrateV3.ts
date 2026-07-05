// The v2 → v3 data transform (REFACTORING_PLAN.md Stage 5).
//
// v1/v2 keyed MIGs — and their histories, and their trash entries — by
// `name:version`, and a MIG named its parent by that same key. v3 keys by a
// minted stable `id` and links parents by it. This walks the old records once
// and rewrites them.
//
// It runs inside the `versionchange` transaction, *after* `db.ts` has done the
// schema work synchronously — so everything here is plain reads and writes.
// That also gives the "keep v2 until v3 verifies" guarantee for free: if any
// request fails the transaction aborts, the database stays at v2 with its data
// intact, and the failed open surfaces on the recovery screen (which offers a
// backup before anything else).

import { newMigId } from "@/core/mig/migKey"
import type { Revision } from "@/core/mig/revisions"
import type {
  MessageImplementationGuide,
  MigDocument,
} from "@/core/types/types"
import {
  migRecord,
  revisionRecords,
  STORE_MIG,
  STORE_REVISION,
  STORE_TRASH,
  trashRecord,
} from "./schema"

/** A v2 MIG: no stable id, parent named `name:version`. */
type MigV2 = MigDocument
/** A v2 revision: its `mig` snapshot is a v2 MIG too. */
type RevisionV2 = Omit<Revision, "mig"> & { mig: MigV2 }
/** A v2 trash entry, keyed by `name:version` like the MIG it holds. */
type TrashV2 = { mig: MigV2; revisions: RevisionV2[]; deletedAt: number }

type Legacy = {
  migs: [string, MigV2][]
  revisions: [string, RevisionV2[]][]
  trash: [string, TrashV2][]
}

/**
 * Read every legacy record, then rewrite the three stores in v3 shape. Called
 * from `onupgradeneeded` for a database at v1 or v2.
 */
export function migrateV2ToV3(tx: IDBTransaction): void {
  const legacy: Legacy = { migs: [], revisions: [], trash: [] }
  let outstanding = 0

  const read = <T>(
    storeName: string,
    into: (entries: [string, T][]) => void
  ) => {
    outstanding++
    const store = tx.objectStore(storeName)
    // Issued first, so it settles first — its result is ready below.
    const keys = store.getAllKeys()
    const values = store.getAll()
    values.onsuccess = () => {
      into(
        (keys.result as IDBValidKey[]).map((key, i) => [
          String(key),
          values.result[i] as T,
        ])
      )
      if (--outstanding === 0) writeV3(tx, legacy)
    }
  }

  read<MigV2>(STORE_MIG, (entries) => (legacy.migs = entries))
  read<RevisionV2[]>(STORE_REVISION, (entries) => (legacy.revisions = entries))
  read<TrashV2>(STORE_TRASH, (entries) => (legacy.trash = entries))
}

function writeV3(tx: IDBTransaction, legacy: Legacy): void {
  const migStore = tx.objectStore(STORE_MIG)
  const revisionStore = tx.objectStore(STORE_REVISION)
  const trashStore = tx.objectStore(STORE_TRASH)

  // Active MIGs own their `name:version`; a trash entry may hold the same key
  // (v2 let you trash "A:1.0" and create a new one), so it gets its own id.
  const idByKey = new Map<string, string>()
  for (const [key] of legacy.migs) idByKey.set(key, newMigId())

  const adopt = (mig: MigV2, id: string): MessageImplementationGuide => {
    const { parentMIG, ...rest } = mig
    const parentId =
      parentMIG === undefined ? undefined : idByKey.get(parentMIG)
    const adopted: MessageImplementationGuide = { ...rest, id }
    if (parentMIG !== undefined) {
      // A parent that isn't among the active MIGs keeps its key: the link then
      // heals if that MIG is imported later, exactly as an import would leave it.
      adopted.parent =
        parentId === undefined
          ? { kind: "key", key: parentMIG }
          : { kind: "id", id: parentId }
    }
    return adopted
  }

  // A revision's snapshot is a whole MIG; give it the identity of the history
  // it belongs to so a revert restores under the right record.
  const adoptRevisions = (revisions: RevisionV2[], id: string): Revision[] =>
    revisions.map((r) => ({ ...r, mig: adopt(r.mig, id) }))

  migStore.clear()
  revisionStore.clear()
  trashStore.clear()

  for (const [key, mig] of legacy.migs) {
    const id = idByKey.get(key)!
    migStore.put(migRecord(adopt(mig, id)), id)
  }

  for (const [key, revisions] of legacy.revisions) {
    // A history whose MIG is gone was already unreachable in v2; keep it under
    // a minted id rather than deleting data during a migration.
    const id = idByKey.get(key) ?? newMigId()
    for (const record of revisionRecords(id, adoptRevisions(revisions, id)))
      revisionStore.put(record, [record.migId, record.seq])
  }

  for (const [, entry] of legacy.trash) {
    const id = newMigId()
    const mig = adopt(entry.mig, id)
    trashStore.put(
      trashRecord(
        mig,
        adoptRevisions(entry.revisions ?? [], id),
        entry.deletedAt
      ),
      id
    )
  }
}
