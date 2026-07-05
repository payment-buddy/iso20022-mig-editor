// The stored shapes — schema v3 (REFACTORING_PLAN.md Stage 5).
//
// Kept apart from `db.ts` (the connection) so the migration can name stores and
// build records without importing the module that opens the database.
//
// What v3 changes from v2:
//   - `mig` is keyed by the MIG's stable `id` instead of `name:version`, with
//     the human key alongside it (indexed) — so a rename is one record update.
//   - `revision` explodes a MIG's `Revision[]` into one record per revision,
//     keyed `[migId, seq]`. `seq` is the revision's position in the append-only
//     history, which is also its sort order; an append writes one record instead
//     of rewriting the list, and the "last modified" column reads one index key
//     per MIG instead of every history.
//   - `trash` is keyed by id too, and stays self-contained (MIG + history).
//   - every record carries the `schemaVersion` that wrote it.

import type { Revision } from "@/core/mig/revisions"
import { getMigKey } from "@/core/mig/migKey"
import type { MessageImplementationGuide } from "@/core/types/types"

export const DB_NAME = "iso20022"
export const DB_VERSION = 3

export const STORE_EREPOSITORY = "eRepository"
export const STORE_MIG = "mig"
export const STORE_REVISION = "revision"
export const STORE_TRASH = "trash"

/**
 * `mig` records by human key (`name:version`). Deliberately **not** unique:
 * uniqueness is enforced where a key is chosen (create, rename, import), and a
 * restore from trash resolves a clash by replacing — a database-level
 * constraint would turn those into unrecoverable errors instead.
 */
export const MIG_BY_KEY = "byKey"
/** `revision` records by `[migId, revision.at]` — the "last modified" lookup. */
export const REVISION_BY_MIG_AT = "byMigAt"

/** Stamped on every record this version writes. */
export const SCHEMA_VERSION = 3

/** One stored MIG, keyed by `id`. */
export interface MigRecord {
  schemaVersion: number
  id: string
  /** `name:version` — indexed, so a route key resolves without a full scan. */
  key: string
  /**
   * Bumped on every save. Monotonic for as long as the record lives, so a tab
   * can tell a write it hasn't seen from one it has (`core/storage/sync.ts`).
   */
  rev: number
  mig: MessageImplementationGuide
}

/** One stored revision, keyed by `[migId, seq]`. */
export interface RevisionRecord {
  schemaVersion: number
  migId: string
  /** Position in the MIG's append-only history — its sort order. */
  seq: number
  revision: Revision
}

/** One trashed MIG — self-contained (MIG + history), keyed by the MIG's `id`. */
export interface TrashRecord {
  schemaVersion: number
  id: string
  key: string
  mig: MessageImplementationGuide
  revisions: Revision[]
  deletedAt: number
}

export function migRecord(mig: MessageImplementationGuide, rev = 1): MigRecord {
  return {
    schemaVersion: SCHEMA_VERSION,
    id: mig.id,
    key: getMigKey(mig),
    rev,
    mig,
  }
}

/** Records for `revisions`, numbered from `startSeq` (the history's length). */
export function revisionRecords(
  migId: string,
  revisions: readonly Revision[],
  startSeq = 0
): RevisionRecord[] {
  return revisions.map((revision, i) => ({
    schemaVersion: SCHEMA_VERSION,
    migId,
    seq: startSeq + i,
    revision,
  }))
}

export function trashRecord(
  mig: MessageImplementationGuide,
  revisions: Revision[],
  deletedAt: number
): TrashRecord {
  return {
    schemaVersion: SCHEMA_VERSION,
    id: mig.id,
    key: getMigKey(mig),
    mig,
    revisions,
    deletedAt,
  }
}

/** Every record of one MIG's history, in order — the `[migId, seq]` key range. */
export function migKeyRange(migId: string): IDBKeyRange {
  // A shorter array sorts before a longer one with the same prefix, and an
  // array sorts after any number — so this brackets exactly `[migId, *]`.
  return IDBKeyRange.bound([migId], [migId, []])
}
