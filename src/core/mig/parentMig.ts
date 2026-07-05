import { getMigKey, migsById, migsByKey } from "./migKey"
import type { MessageImplementationGuide, ParentRef } from "@/core/types/types"

/**
 * The MIG a parent link names, or `null` when it isn't among `all`. An id link
 * is authoritative; a `key` link is one import couldn't resolve yet, so it is
 * looked up by `name:version` and heals the moment that MIG appears.
 */
export function resolveParentRef(
  ref: ParentRef | undefined,
  all: readonly MessageImplementationGuide[]
): MessageImplementationGuide | null {
  if (!ref) return null
  const found =
    ref.kind === "id" ? migsById(all).get(ref.id) : migsByKey(all).get(ref.key)
  return found ?? null
}

/** `mig`'s parent, or `null` when it has none / it isn't loaded. */
export function resolveParent(
  mig: MessageImplementationGuide,
  all: readonly MessageImplementationGuide[]
): MessageImplementationGuide | null {
  return resolveParentRef(mig.parent, all)
}

/**
 * How to name a parent link that couldn't be resolved. A `key` link still
 * carries the `name:version` its file named; an id link can only have come
 * from a MIG that was here and is now gone.
 */
export function missingParentLabel(ref: ParentRef): string {
  return ref.kind === "key" ? ref.key : "A deleted MIG"
}

/**
 * Eligible parents for `current`: other stored MIGs that target the **same
 * message** and whose selection would not create a cycle.
 * A candidate is rejected when it already descends from `current` — making it
 * the parent would close a loop.
 */
export function eligibleParents(
  all: MessageImplementationGuide[],
  current: Pick<MessageImplementationGuide, "id" | "messageIdentifier">
): MessageImplementationGuide[] {
  const byId = migsById(all)
  const byKey = migsByKey(all)
  const parentOf = (m: MessageImplementationGuide) =>
    m.parent === undefined
      ? undefined
      : m.parent.kind === "id"
        ? byId.get(m.parent.id)
        : byKey.get(m.parent.key)

  // Does `m` reach `current` by following parent links? (cycle if so)
  const descendsFromCurrent = (m: MessageImplementationGuide): boolean => {
    const seen = new Set<string>()
    let cursor = parentOf(m)
    while (cursor && !seen.has(cursor.id)) {
      if (cursor.id === current.id) return true
      seen.add(cursor.id)
      cursor = parentOf(cursor)
    }
    return false
  }

  return all.filter(
    (m) =>
      m.id !== current.id &&
      m.messageIdentifier === current.messageIdentifier &&
      !descendsFromCurrent(m)
  )
}

/** A parent link pointing at `mig` — what the parent picker commits. */
export function parentRefTo(mig: MessageImplementationGuide): ParentRef {
  return { kind: "id", id: mig.id }
}

/** The `name:version` a parent link names, when it can be worked out. */
export function parentKeyOf(
  ref: ParentRef | undefined,
  all: readonly MessageImplementationGuide[]
): string | undefined {
  if (!ref) return undefined
  if (ref.kind === "key") return ref.key
  const parent = migsById(all).get(ref.id)
  return parent ? getMigKey(parent) : undefined
}
