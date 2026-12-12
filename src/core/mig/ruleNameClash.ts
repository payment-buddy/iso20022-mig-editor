// A MIG-added rule may not take the name of a standard (ISO) rule of the same
// element. Rules are told apart by name alone — it is the key of both
// `additionalConstraints` and `constraintOverrides`, and the `<element>#<rule>`
// ref — so two of one name at one element leave a single overlay applying to
// both and neither one addressable on its own. The editor never offers a taken
// name; a file can carry one, and so can a newer repository that introduces a
// rule under a name a stored MIG already used. Neither is refused: like an
// orphan, the clash is imported and reported (`validateMig.ts`), and the
// editor's banner renames the rule out of it.
//
// A rule a *parent* MIG added is not a clash: declaring it again is how a
// child replaces it (see `overrideFold.ts`).
// Pure.

import type { ElementOverride, MessageElement } from "@/core/types/types"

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
