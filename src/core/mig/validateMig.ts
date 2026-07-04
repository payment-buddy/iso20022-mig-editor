// Consolidated MIG consistency check. A MIG should only *tighten* the message; this flags where it loosens
// or is internally inconsistent, across every path it overrides — the same
// per-field rules the editor shows, aggregated for the diagnostics drawer.
// Advisory only (all warnings). Pure.

import { looseningWarning, patternWarning } from "./fieldValidation"
import { elementAtPath } from "@/core/erepository/elementPath"
import {
  fieldBaseline,
  NUMERIC_FIELD_SPECS,
  type NumericFieldKey,
} from "@/core/model/fields"
import type {
  ElementOverride,
  ElementOverrides,
  MessageDefinition,
  MessageElement,
  MessageImplementationGuide,
} from "@/core/types/types"

/**
 * `loosening` — the MIG relaxes the message (a dropped restriction); often
 * intentional, so it's advisory and kept out of the editor's "issues" banner.
 * `consistency` — an internal contradiction (empty range, invalid pattern);
 * a genuine problem.
 */
export type DiagnosticKind = "loosening" | "consistency"

export type Diagnostic = {
  path: string
  elementName: string
  /** Field label, e.g. "Max length". */
  field: string
  message: string
  kind: DiagnosticKind
}

/** Per-field diagnostics for one element vs its inherited/ISO baseline. */
function elementDiagnostics(
  element: MessageElement,
  inherited: ElementOverride | undefined,
  own: ElementOverride
): { field: string; message: string; kind: DiagnosticKind }[] {
  const out: { field: string; message: string; kind: DiagnosticKind }[] = []
  const ownHas = (f: keyof ElementOverride) => f in own
  const add = (field: string, message: string | null, kind: DiagnosticKind) => {
    if (message) out.push({ field, message, kind })
  }
  // Effective value (own → inherited → ISO) and the baseline it loosens against.
  const numAt = (f: NumericFieldKey) => {
    const baseline = fieldBaseline(f, element, inherited) as number | null
    const effective = ownHas(f) ? ((own[f] ?? null) as number | null) : baseline
    return { baseline, effective }
  }
  const values = new Map(NUMERIC_FIELD_SPECS.map((s) => [s.key, numAt(s.key)]))

  // One pass over the numeric facets, in registry order. A `min` facet loosens
  // when lowered below its baseline. A `max` facet first checks for an empty
  // range against its min partner when this MIG touches either side —
  // `maxOccurs: 0` only consistently excludes when min is 0 too, so an
  // exclusion that still requires the element is flagged like the others —
  // otherwise it loosens when raised (for digits: when allowing more digits).
  for (const spec of NUMERIC_FIELD_SPECS) {
    const { key, label, tightenDir, range } = spec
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
      add(
        label,
        looseningWarning(
          label.toLowerCase(),
          v.baseline,
          v.effective,
          tightenDir
        ),
        "loosening"
      )
  }

  if (ownHas("pattern"))
    add("Pattern", patternWarning(own.pattern ?? null), "consistency")

  // Allowed values are intentionally NOT validated against the inherited/ISO
  // code set: an override's listed codes are never checked for membership in the
  // standard set (external or not). Such lists are only validated against simple
  // facets (pattern/length) elsewhere, at edit time. See `fieldValidation.ts`.

  // Disabling a rule drops a restriction — looser, unless an ancestor already
  // disabled it (then this MIG adds nothing).
  for (const [name, co] of Object.entries(own.constraintOverrides ?? {})) {
    const inhDisabled =
      inherited?.constraintOverrides?.[name]?.disabled === true
    if (co.disabled === true && !inhDisabled) {
      add(
        "Constraint",
        `Disables the "${name}" rule — looser than the original.`,
        "loosening"
      )
    }
  }

  return out
}

/**
 * Validate a MIG against its inherited baseline and the ISO message, returning
 * advisory loosening/consistency diagnostics for every path it overrides.
 * `inherited` is the merged parent-chain overrides (empty when there's no parent).
 */
export function validateMigConsistency(
  mig: MessageImplementationGuide,
  inherited: ElementOverrides,
  message: MessageDefinition
): Diagnostic[] {
  const out: Diagnostic[] = []
  for (const [path, own] of Object.entries(mig.elementOverrides)) {
    const element = elementAtPath(message.rootElement, path)
    if (!element) continue
    for (const { field, message: msg, kind } of elementDiagnostics(
      element,
      inherited[path],
      own
    )) {
      out.push({ path, elementName: element.name, field, message: msg, kind })
    }
  }
  return out
}
