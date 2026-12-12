// A MIG-added rule may not take the name of a standard (ISO) rule of the same
// element. Rules are told apart by name alone — it is the key of both
// `additionalConstraints` and `constraintOverrides`, and the `<element>#<rule>`
// ref — so two of one name at one element leave a single overlay applying to
// both and neither one addressable on its own. The editor never offers a taken
// name; a file can carry one, and so can a newer repository that introduces a
// rule under a name a stored MIG already used. This is the one rule behind
// the diagnostic (`validateMig.ts`) and the import check below.
//
// A rule a *parent* MIG added is not a clash: declaring it again is how a
// child replaces it (see `overrideFold.ts`).
// Pure.

import { elementAtPath } from "@/core/erepository/elementPath"
import { resolveMessage } from "@/core/erepository/resolveMessage"
import { getMigKey } from "./migKey"
import type { SourcedDocument } from "./importDuplicates"
import type {
  ElementOverride,
  ERepository,
  MessageElement,
} from "@/core/types/types"

/** The rules `override` adds under a name a standard rule of `element` has. */
export function clashingRuleNames(
  override: ElementOverride,
  element: MessageElement
): string[] {
  const added = Object.keys(override.additionalConstraints ?? {})
  if (added.length === 0) return []
  const standard = new Set(element.constraints.map((c) => c.name))
  return added.filter((name) => standard.has(name))
}

/**
 * Refuse every uploaded document that adds a rule under a standard rule's
 * name, with one error line per clash. Only what the repository can settle is
 * judged: a document for a message it doesn't hold, and an override at a path
 * the message doesn't have, pass — the first imports as it always has, the
 * second is an orphan with a diagnostic of its own.
 */
export function rejectRuleNameClashes(
  entries: readonly SourcedDocument[],
  repo: ERepository
): { entries: SourcedDocument[]; errors: string[] } {
  const kept: SourcedDocument[] = []
  const errors: string[] = []
  for (const entry of entries) {
    const { doc, source } = entry
    const root = resolveMessage(repo, doc.messageIdentifier)?.current
      .rootElement
    let clashes = 0
    if (root) {
      for (const [path, override] of Object.entries(doc.elementOverrides)) {
        const element = elementAtPath(root, path)
        if (!element) continue
        for (const name of clashingRuleNames(override, element)) {
          clashes++
          errors.push(
            `${source}: "${getMigKey(doc)}" adds a rule named "${name}" at ` +
              `${path}, where ${doc.messageIdentifier} already has one — ` +
              `not imported.`
          )
        }
      }
    }
    if (clashes === 0) kept.push(entry)
  }
  return { entries: kept, errors }
}
