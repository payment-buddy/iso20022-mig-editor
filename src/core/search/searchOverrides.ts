// Override-state search (spec §3.9): "which elements have a maxLength override?"
//
// The other two scopes search *text* — what a message says, what a MIG writes.
// This one searches **state**: the fact that a field is overridden at all, which
// no amount of full-text matching can find (an override to `70` is invisible to
// a query for "max length"). A hit is one declared field on one MIG, so the
// query matches either the field (label or key) or the element carrying it.
//
// Deliberately declaration-scoped, not chain-scoped: every MIG of a chain is
// searched in its own right, so a rulebook's own override surfaces under the
// rulebook's name rather than being folded into each descendant. The *layer*
// dimension — "this MIG's changes vs. an ancestor's" — belongs to the editor's
// tree filter, which has the resolved chain in hand; here it would only produce
// the same override once per descendant. That also keeps this off the
// projection: it walks declared override paths, never the message tree, so it
// stays cheap enough to run on every keystroke across every MIG.

import { elementAtPath } from "@/core/erepository/elementPath"
import { getMigKey } from "@/core/mig/migKey"
import { FIELDS, FIELD_KEYS, type FieldKey } from "@/core/model/fields"
import type {
  ERepository,
  MessageDefinition,
  MessageImplementationGuide,
} from "@/core/types/types"
import { lastSegment, matchesQuery, MIN_QUERY, normalizeQuery } from "./search"

/** One overridden field on one MIG. */
export interface OverrideHit {
  migKey: string
  migName: string
  migVersion: string
  xmlPath: string
  elementName: string
  field: FieldKey
  /** The field's registry label, e.g. "Max length". */
  label: string
  /** The ISO baseline, rendered; "—" when the element can't be resolved. */
  iso: string
  /** The declared value, rendered; "cleared" for the tri-state `null`. */
  value: string
}

/** Find a message definition by exact identifier, scanning every business area. */
function findMessage(
  repo: ERepository,
  identifier: string
): MessageDefinition | undefined {
  for (const area of repo.businessAreas) {
    const msg = area.messages.find((m) => m.identifier === identifier)
    if (msg) return msg
  }
  return undefined
}

/**
 * Every declared override field across `migs` whose field or element matches
 * `query`. Returns `[]` for queries shorter than `MIN_QUERY`. Ordered by MIG
 * name, then path, then the registry's serialization order; capped at `limit`.
 */
export function searchOverrides(
  repo: ERepository,
  migs: MessageImplementationGuide[],
  query: string,
  limit = 100
): OverrideHit[] {
  const q = normalizeQuery(query)
  if (q.trim().length < MIN_QUERY) return []

  const messageCache = new Map<string, MessageDefinition | undefined>()
  const messageFor = (identifier: string) => {
    if (!messageCache.has(identifier))
      messageCache.set(identifier, findMessage(repo, identifier))
    return messageCache.get(identifier)
  }

  // Which registry fields the query names at all — computed once, not per path.
  const namedFields = FIELD_KEYS.filter(
    (key) =>
      matchesQuery(FIELDS[key].label.toLowerCase(), q) ||
      matchesQuery(key.toLowerCase(), q)
  )

  const hits: OverrideHit[] = []
  for (const mig of migs) {
    const migKey = getMigKey(mig)
    const root = messageFor(mig.messageIdentifier)?.rootElement

    for (const [xmlPath, ov] of Object.entries(mig.elementOverrides)) {
      const element = root ? elementAtPath(root, xmlPath) : null
      const elementName = element?.name ?? lastSegment(xmlPath)
      // Naming the element brings every field it overrides; naming a field
      // brings that field wherever it is overridden.
      const byElement =
        matchesQuery(elementName.toLowerCase(), q) ||
        (element !== null && matchesQuery(element.xmlTag.toLowerCase(), q))
      const fields = byElement ? FIELD_KEYS : namedFields

      for (const field of fields) {
        if (!(field in ov)) continue
        const spec = FIELDS[field]
        const value = ov[field] ?? null
        hits.push({
          migKey,
          migName: mig.name,
          migVersion: mig.version,
          xmlPath,
          elementName,
          field,
          label: spec.label,
          iso: element ? spec.render(spec.isoBaseline(element)) : "—",
          value: value === null ? "cleared" : spec.render(value),
        })
      }
    }
  }

  const order = new Map(FIELD_KEYS.map((k, i) => [k, i]))
  hits.sort(
    (a, b) =>
      a.migName.localeCompare(b.migName) ||
      a.migVersion.localeCompare(b.migVersion) ||
      a.xmlPath.localeCompare(b.xmlPath) ||
      order.get(a.field)! - order.get(b.field)!
  )
  return hits.slice(0, limit)
}
