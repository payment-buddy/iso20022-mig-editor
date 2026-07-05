// Persistence for soft-deleted ("trashed") MIGs. Each trash record is
// self-contained — the MIG, its revision history, and a `deletedAt` timestamp —
// keyed by `name:version` in the `trash` object store. Deleting a MIG moves it
// here (out of the active mig/revision stores); restoring writes it (and its
// history) back; purging/emptying removes it for good. Retention is manual: the
// trash is only cleared by the user (no auto-purge).
//
// Trash and restore each *move* a MIG across three stores, so they run as one
// `withStores` transaction: a failure part-way can't leave a MIG both trashed
// and active, or lose its history between the two.

import { getMigKey } from "@/core/mig/migKey"
import type { Revision } from "@/core/mig/revisions"
import type { MessageImplementationGuide } from "@/core/types/types"
import {
  request,
  STORE_MIG,
  STORE_REVISION,
  STORE_TRASH,
  withStore,
  withStores,
} from "./db"

export type TrashedMig = {
  mig: MessageImplementationGuide
  revisions: Revision[]
  /** When it was moved to the trash (`Date.now()`). */
  deletedAt: number
}

/** All trashed MIGs, newest deletion first. */
export async function loadTrash(): Promise<TrashedMig[]> {
  const all = await withStore<TrashedMig[]>(STORE_TRASH, (s) => s.getAll())
  return all.sort((a, b) => b.deletedAt - a.deletedAt)
}

/** How many MIGs are in the trash. */
export async function loadTrashCount(): Promise<number> {
  return withStore<number>(STORE_TRASH, (s) => s.count())
}

/**
 * Move a MIG (and its revision history) into the trash, removing it from the
 * active mig/revision stores — one atomic transaction. No-op if the MIG isn't
 * found.
 */
export async function trashMig(key: string, deletedAt: number): Promise<void> {
  await withStores(
    [STORE_MIG, STORE_REVISION, STORE_TRASH],
    "readwrite",
    async (stores) => {
      const mig = await request<MessageImplementationGuide | undefined>(
        stores[STORE_MIG].get(key)
      )
      if (!mig) return
      const revisions =
        (await request<Revision[] | undefined>(
          stores[STORE_REVISION].get(key)
        )) ?? []
      stores[STORE_TRASH].put({ mig, revisions, deletedAt }, key)
      stores[STORE_MIG].delete(key)
      stores[STORE_REVISION].delete(key)
    }
  )
}

/**
 * Restore a trashed MIG (and its history) to the active stores — one atomic
 * transaction. No-op if absent.
 */
export async function restoreFromTrash(key: string): Promise<void> {
  await withStores(
    [STORE_MIG, STORE_REVISION, STORE_TRASH],
    "readwrite",
    async (stores) => {
      const record = await request<TrashedMig | undefined>(
        stores[STORE_TRASH].get(key)
      )
      if (!record) return
      stores[STORE_MIG].put(record.mig, getMigKey(record.mig))
      if (record.revisions.length > 0)
        stores[STORE_REVISION].put(record.revisions, getMigKey(record.mig))
      stores[STORE_TRASH].delete(key)
    }
  )
}

/** Permanently delete one trashed MIG. */
export async function purgeFromTrash(key: string): Promise<void> {
  await withStore(STORE_TRASH, (s) => s.delete(key), "readwrite")
}

/** Permanently delete every trashed MIG. */
export async function emptyTrash(): Promise<void> {
  await withStore(STORE_TRASH, (s) => s.clear(), "readwrite")
}
