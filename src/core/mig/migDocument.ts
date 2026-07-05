// The boundary between a MIG on disk (`MigDocument`) and a MIG in storage
// (`MessageImplementationGuide`).
//
// A file has no stable id — `name:version` is the identity there, and the
// parent is named by that key (MIG_FORMAT.md §3). Storage links by the
// parent's `id` instead, so renaming a parent can't orphan its children. These
// two functions are the only places the two forms meet: everything upstream of
// import and downstream of export works in one form or the other, never both.

import { getMigKey, migsByKey, newMigId } from "./migKey"
import type {
  MessageImplementationGuide,
  MigDocument,
  ParentRef,
} from "@/core/types/types"

/** Resolves a parent MIG's `name:version` from its stable id. */
export type ParentKeyResolver = (id: string) => string | undefined

/**
 * The file form of a stored MIG: `id` dropped, the parent link named
 * `name:version`. An id link `parentKeyFor` can't name is omitted — a file
 * cannot reference a MIG it has no way to identify — while an unresolved `key`
 * link is written through, so importing the parent later still connects them.
 */
export function toMigDocument(
  mig: MessageImplementationGuide,
  parentKeyFor: ParentKeyResolver
): MigDocument {
  const { id: _id, parent, ...rest } = mig
  void _id
  const parentMIG =
    parent === undefined
      ? undefined
      : parent.kind === "key"
        ? parent.key
        : parentKeyFor(parent.id)
  return parentMIG === undefined ? rest : { ...rest, parentMIG }
}

/**
 * File forms for a set of MIGs, parent links resolved against `pool` (the MIGs
 * available to name them — by default only the exported set itself, which is
 * what a self-contained backup can see).
 */
export function toMigDocuments(
  migs: readonly MessageImplementationGuide[],
  pool: readonly MessageImplementationGuide[] = migs
): MigDocument[] {
  const keyById = new Map(pool.map((m) => [m.id, getMigKey(m)]))
  return migs.map((m) => toMigDocument(m, (id) => keyById.get(id)))
}

/**
 * Adopt imported documents as stored MIGs. A document whose `name:version`
 * already exists takes over that MIG's `id` — an overwrite keeps its identity,
 * so its history and its children's parent links survive — and any other
 * document gets a fresh one. Every `parentMIG` is then resolved against the
 * batch plus `existing`, falling back to an unresolved `key` link when nothing
 * carries it. `mintId` is injectable so the result can be asserted on.
 */
export function adoptMigDocuments(
  docs: readonly MigDocument[],
  existing: readonly MessageImplementationGuide[],
  mintId: () => string = newMigId
): MessageImplementationGuide[] {
  const existingByKey = migsByKey(existing)

  // Pass 1: identity. Done for the whole batch first so a document can name a
  // sibling in the same file as its parent.
  const adopted = docs.map((doc) => ({
    doc,
    id: existingByKey.get(getMigKey(doc))?.id ?? mintId(),
  }))

  // Pass 2: parent links, resolved against the batch first (a file's own
  // parent wins over a same-named stored one it is about to replace).
  const batchIdByKey = new Map(
    adopted.map(({ doc, id }) => [getMigKey(doc), id])
  )
  const idFor = (key: string) =>
    batchIdByKey.get(key) ?? existingByKey.get(key)?.id

  return adopted.map(({ doc, id }) => {
    const { parentMIG, ...rest } = doc
    const mig: MessageImplementationGuide = { ...rest, id }
    if (parentMIG !== undefined) {
      const parentId = idFor(parentMIG)
      const parent: ParentRef =
        parentId === undefined
          ? { kind: "key", key: parentMIG }
          : { kind: "id", id: parentId }
      mig.parent = parent
    }
    return mig
  })
}
