// Consolidated MIG consistency check. A MIG should only *tighten* the message; this flags where it loosens
// or is internally inconsistent, across every path it overrides — the same
// per-field rules the editor shows, aggregated for the diagnostics drawer.
// Advisory only (all warnings). Pure. Reads the provenance projection: "own"
// is a leaf-depth touch, the baseline is the value in force below the leaf.

import { createLeafValidator, patternWarning } from "./fieldValidation"
import { looseningWarning } from "./loosening"
import { getMigKey } from "./migKey"
import { clashingRuleNames } from "./ruleNameClash"
import {
  FIELDS,
  NUMERIC_FIELD_SPECS,
  TYPE_FACET_KEYS,
  type FieldKey,
  type FieldValue,
  type NumericFieldKey,
} from "@/core/model/fields"
import { lastStep } from "@/core/model/path"
import {
  effectiveOverrideAt,
  flattenOverridesBelow,
  projectedBelow,
  touchedAt,
  type MigNode,
  type MigProjection,
  type Projected,
} from "./projectMig"
import type { ElementOverride } from "@/core/types/types"

/**
 * `loosening` — the MIG relaxes the message (a dropped restriction); often
 * intentional, so it's advisory and kept out of the editor's "issues" banner.
 * `consistency` — an internal contradiction (empty range, invalid pattern);
 * a genuine problem.
 * `orphan` — the override has nothing to apply to: a path this message version
 * doesn't have, or an overlay on a rule the element doesn't carry. Inert rather
 * than wrong, but silently so, which is why it earns a row.
 * `clash` — the MIG adds a rule under the name of a standard rule of the same
 * element (`ruleNameClash.ts`). Its own kind because the fix is its own: the
 * rule can't be opened to rename — the name selects the standard one — so the
 * banner renames it.
 * `chain` — a MIG-level finding about the parent link rather than any one
 * override, e.g. a parent that targets another message version.
 */
export type DiagnosticKind =
  "loosening" | "consistency" | "orphan" | "clash" | "chain"

export type Diagnostic = {
  /** Empty for a MIG-level finding, which is about no path at all. */
  path: string
  elementName: string
  /** Field label, e.g. "Max length". */
  field: string
  message: string
  kind: DiagnosticKind
  /**
   * Nothing in the tree carries this diagnostic, so the drawer has nothing to
   * select: an override path this message version doesn't have (same sense as
   * `PathDiff.orphan`), or a MIG-level finding with no path. Note a *rule*
   * orphan sits on an element that does exist, so it is `kind: "orphan"` with
   * `orphan: false`.
   */
  orphan: boolean
  /**
   * The constraint a rule-level diagnostic is about — which, for an orphan, is
   * also the overlay to delete, and for a clash the added rule to rename.
   * Absent on element-field diagnostics, where the whole override entry at
   * `path` is the unit.
   */
  constraint?: string
}

/**
 * The baseline a leaf-set field loosens against: the value in force below the
 * leaf. Mirrors the classic `fieldBaseline` conventions — a corrupt non-number
 * on a numeric facet falls back to the ISO baseline.
 */
function numericBaseline(
  p: Projected<FieldValue>,
  leafDepth: number
): number | null {
  const below = projectedBelow(p, leafDepth)
  if (below.state === "iso") return p.iso as number | null
  if (below.value === null) return null
  return typeof below.value === "number"
    ? below.value
    : (p.iso as number | null)
}

/** Per-field diagnostics for one element vs its below-leaf baseline. */
function elementDiagnostics(
  node: MigNode,
  leafDepth: number,
  /** The chain without the leaf, at this path — what the leaf inherited. */
  inherited: ElementOverride | undefined
): { field: string; message: string; kind: DiagnosticKind }[] {
  const out: { field: string; message: string; kind: DiagnosticKind }[] = []
  const add = (field: string, message: string | null, kind: DiagnosticKind) => {
    if (message) out.push({ field, message, kind })
  }
  const ownHas = (f: keyof MigNode["fields"]) => {
    const p = node.fields[f]
    return p !== undefined && touchedAt(p, leafDepth)
  }
  // Effective value (own → inherited → ISO) and the baseline it loosens against.
  const numAt = (f: NumericFieldKey) => {
    const p = node.fields[f]
    if (!p) return { baseline: null, effective: null }
    const baseline = numericBaseline(p, leafDepth)
    const effective = touchedAt(p, leafDepth)
      ? ((p.effective ?? null) as number | null)
      : baseline
    return { baseline, effective }
  }
  const values = new Map(NUMERIC_FIELD_SPECS.map((s) => [s.key, numAt(s.key)]))

  // One pass over the numeric facets, in registry order. A `min` facet loosens
  // when lowered below its baseline. A `max` facet first checks for an empty
  // range against its min partner when this MIG touches either side —
  // `maxOccurs: 0` only consistently excludes when min is 0 too, so an
  // exclusion that still requires the element is flagged like the others —
  // otherwise it loosens when raised (for digits: when allowing more digits),
  // or when the limit is taken away altogether (`loosening.ts`).
  for (const spec of NUMERIC_FIELD_SPECS) {
    const { key, label, range } = spec
    const v = values.get(key)!
    if (range) {
      const min = values.get(range.minKey)!
      if (
        (ownHas(key) || ownHas(range.minKey)) &&
        v.effective !== null &&
        min.effective !== null &&
        v.effective < min.effective
      ) {
        add(
          label,
          `${range.label}: max ${v.effective} is below min ${min.effective}.`,
          "consistency"
        )
        continue
      }
    }
    if (ownHas(key))
      add(label, looseningWarning(key, v.baseline, v.effective), "loosening")
  }

  // The restricting fields that aren't numbers loosen one way only: by being
  // removed over a restriction in force below. Two patterns can't be ordered,
  // and a list is never held to the list below it (see the note further down).
  for (const key of ["pattern", "allowedValues"] satisfies FieldKey[]) {
    const p = node.fields[key]
    if (!p || !ownHas(key)) continue
    const below = projectedBelow(p, leafDepth)
    add(
      FIELDS[key].label,
      looseningWarning(
        key,
        below.state === "iso" ? p.iso : below.value,
        p.effective
      ),
      "loosening"
    )
  }

  if (ownHas("pattern")) {
    const pattern = node.fields.pattern?.effective
    add(
      "Pattern",
      patternWarning(typeof pattern === "string" ? pattern : null),
      "consistency"
    )
  }

  // Examples are values of the element, so they answer to everything an instance
  // value does — facets, allowed values, inclusive range. Checked when the leaf
  // declared the examples or any of the type facets they answer to: either side
  // can create the contradiction. One finding per offending example.
  //
  // What the leaf answers for differs by side. Declaring an example makes every
  // violation of it this MIG's, inherited constraint or not — it chose a value
  // its own chain rejects. Merely tightening a facet under *inherited* examples
  // makes it answer for the violations that tightening introduced, and no more:
  // anything already true below the leaf is the ancestor's diagnostic, reported
  // in its own editor, and would only mask what this MIG actually broke.
  if (ownHas("examples") || TYPE_FACET_KEYS.some(ownHas)) {
    const examples = node.fields.examples?.effective
    if (Array.isArray(examples)) {
      const check = createLeafValidator(node.element, effectiveOverrideAt(node))
      const checkInherited = ownHas("examples")
        ? null
        : createLeafValidator(node.element, inherited)
      for (const value of examples) {
        const already = checkInherited ? new Set(checkInherited(value)) : null
        const introduced = check(value).filter((e) => !already?.has(e))
        add("Examples", introduced[0] ?? null, "consistency")
      }
    }
  }

  // Allowed values are intentionally NOT validated against the inherited/ISO
  // code set: an override's listed codes are never checked for membership in the
  // standard set (external or not). Such lists are only validated against simple
  // facets (pattern/length) elsewhere, at edit time. See `fieldValidation.ts`.
  // Only removing the list altogether is a loosening, flagged above.

  return out
}

/**
 * Validate the chain's leaf MIG against its inherited baseline and the ISO
 * message, returning advisory diagnostics for every path it overrides. Only the
 * leaf's *own* declarations are checked — an ancestor's overrides are that
 * ancestor's to answer for, and its editor reports them in its own right.
 */
export function validateMigConsistency(
  projection: MigProjection
): Diagnostic[] {
  const leaf = projection.chain[projection.chain.length - 1]
  if (!leaf) return []
  const { leafDepth } = projection
  // The chain without the leaf: the baseline a leaf-set field is judged against
  // where the finding depends on what was already true (see `elementDiagnostics`).
  const inherited = flattenOverridesBelow(projection, leafDepth)

  const out: Diagnostic[] = []

  // A parent written against another message version: what it declares is
  // inherited as-is, so anything that version has and this one doesn't arrives
  // inert, and the two drift further apart with every ISO release. The parent
  // picker only offers same-message MIGs, so this comes in by import — which is
  // why it has to be said here rather than prevented. Only the immediate parent
  // is checked: a mismatch further up is that ancestor's own diagnostic.
  const parent = projection.chain[projection.chain.length - 2]
  if (parent && parent.messageIdentifier !== leaf.messageIdentifier) {
    out.push({
      path: "",
      elementName: "Parent",
      field: "Message version",
      message:
        `${getMigKey(parent)} targets ${parent.messageIdentifier}, ` +
        `not ${leaf.messageIdentifier} — what it declares may not apply here.`,
      kind: "chain",
      orphan: true,
    })
  }

  for (const [path, own] of Object.entries(leaf.elementOverrides)) {
    const node = projection.byPath.get(path)

    // A path this message version doesn't have. Everything below needs a node,
    // and the whole override is inert anyway, so this is the only thing to say
    // about it.
    if (!node) {
      out.push({
        path,
        elementName: lastStep(path),
        field: "Path",
        message: `Not in ${leaf.messageIdentifier} — this override has no effect.`,
        kind: "orphan",
        orphan: true,
      })
      continue
    }

    for (const { field, message, kind } of elementDiagnostics(
      node,
      leafDepth,
      inherited[path]
    )) {
      out.push({
        path,
        elementName: node.element.name,
        field,
        message,
        kind,
        orphan: false,
      })
    }

    // Only the leaf's own additions: a parent's clash is the parent's to fix.
    for (const name of clashingRuleNames(own, node.element)) {
      out.push({
        path,
        elementName: node.element.name,
        field: "Constraint",
        message:
          `Adds a "${name}" rule, but the standard already has one by that ` +
          `name here — the two can't be told apart.`,
        kind: "clash",
        orphan: false,
        constraint: name,
      })
    }

    // The projection's constraint list is exactly ISO ∪ chain-added, so absence
    // from it means the overlay has no rule to overlay.
    const present = new Set(node.constraints.map((c) => c.name))

    for (const [name, co] of Object.entries(own.constraintOverrides ?? {})) {
      if (!present.has(name)) {
        out.push({
          path,
          elementName: node.element.name,
          field: "Constraint",
          message: `Overlays the "${name}" rule, which this element doesn’t have.`,
          kind: "orphan",
          orphan: false,
          constraint: name,
        })
        continue
      }

      // Disabling a rule drops a restriction — looser, unless an ancestor
      // already disabled it (then this MIG adds nothing).
      if (co.disabled !== true) continue
      const inheritedDisabled =
        inherited[path]?.constraintOverrides?.[name]?.disabled
      if (inheritedDisabled !== true)
        out.push({
          path,
          elementName: node.element.name,
          field: "Constraint",
          message: `Disables the "${name}" rule — looser than the original.`,
          kind: "loosening",
          orphan: false,
          constraint: name,
        })
    }
  }
  return out
}
