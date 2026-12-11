// Duplicate handling for MIG import. Incoming MIG *documents* are keyed
// by `name:version`; when a key already exists the user resolves how to bring it
// in — skip the duplicates, upload them as a new (version-bumped) identity, or
// overwrite the existing ones. Overwriting keeps the stored MIG's stable id
// (`adoptMigDocuments` reuses it), so its history and children survive.
// A key repeated *within* the upload is a different matter: there is nothing
// to resolve it against, so `rejectRepeatedKeys` refuses it up front.
// Pure; the dialog/list wiring lives in the UI.

import { getMigKey } from "./migKey"
import type { MigDocument } from "@/core/types/types"

export type DuplicateResolution = "skip" | "overwrite" | "new"

/** Keys among `incoming` that already exist in `existing`. */
export function duplicateKeysOf(
  incoming: MigDocument[],
  existing: Iterable<string>
): Set<string> {
  const have = new Set(existing)
  return new Set(incoming.map(getMigKey).filter((k) => have.has(k)))
}

/**
 * The MIGs to persist for a chosen resolution:
 * - `skip` — only the non-duplicate (new) incoming MIGs; existing ones untouched.
 * - `overwrite` — every incoming MIG, replacing the same-key existing ones.
 * - `new` — duplicates re-versioned to `<version>-<timestamp>` (a fresh identity,
 *   leaving the existing one intact), plus the non-duplicates unchanged. A
 *   `parentMIG` naming a re-versioned sibling follows it to its new key, so a
 *   child uploaded with its parent stays under that copy rather than moving
 *   onto the stored MIG the copy was kept apart from.
 *
 * `timestamp` is passed in (not read from the clock) so the result is pure.
 */
export function migsForResolution(
  incoming: MigDocument[],
  duplicateKeys: Set<string>,
  resolution: DuplicateResolution,
  timestamp: number
): MigDocument[] {
  switch (resolution) {
    case "overwrite":
      return incoming
    case "skip":
      return incoming.filter((m) => !duplicateKeys.has(getMigKey(m)))
    case "new": {
      const bump = (version: string) => `${version}-${timestamp}`
      const bumpedKeys = new Map(
        incoming
          .filter((m) => duplicateKeys.has(getMigKey(m)))
          .map((m) => [
            getMigKey(m),
            getMigKey({ name: m.name, version: bump(m.version) }),
          ])
      )
      return incoming.map((m) => {
        const version = duplicateKeys.has(getMigKey(m))
          ? bump(m.version)
          : m.version
        const parentMIG =
          m.parentMIG === undefined
            ? undefined
            : (bumpedKeys.get(m.parentMIG) ?? m.parentMIG)
        if (version === m.version && parentMIG === m.parentMIG) return m
        return {
          ...m,
          version,
          ...(parentMIG === undefined ? {} : { parentMIG }),
        }
      })
    }
  }
}

/** A parsed document and the file it came from. */
export type SourcedDocument = { doc: MigDocument; source: string }

/**
 * Refuse every document whose `name:version` occurs more than once in one
 * upload — two documents of a stream, or two selected files. Storing both
 * would leave two MIGs under one key, one of them unreachable by route, and
 * nothing says which was meant, so neither is taken. One error line per key,
 * naming the files involved.
 */
export function rejectRepeatedKeys(entries: readonly SourcedDocument[]): {
  docs: MigDocument[]
  errors: string[]
} {
  const sourcesByKey = new Map<string, string[]>()
  for (const { doc, source } of entries) {
    const key = getMigKey(doc)
    sourcesByKey.set(key, [...(sourcesByKey.get(key) ?? []), source])
  }
  const errors: string[] = []
  for (const [key, sources] of sourcesByKey) {
    if (sources.length < 2) continue
    const files = [...new Set(sources)].join(", ")
    errors.push(
      `${files}: "${key}" appears ${sources.length} times in this upload — not imported.`
    )
  }
  return {
    docs: entries
      .map(({ doc }) => doc)
      .filter((doc) => sourcesByKey.get(getMigKey(doc))?.length === 1),
    errors,
  }
}
