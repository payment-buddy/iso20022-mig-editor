// The one loosening predicate: does a field's value leave the message looser
// than the value it sits on? Shared by the editor's field warnings, the
// consistency diagnostics (`validateMig.ts`) and the report's loosening count
// (`diff.ts`), so the three can't disagree.
//
// Judged on the resulting value, never on how it was written. "No limit" is
// the loosest value any restricting field can take, so:
//
//   - a limit taken away (`null`: unbounded max, no pattern, no code list) over
//     a limit loosens;
//   - a limit set where there was none — or put back where a layer below had
//     removed it — tightens, and is silent;
//   - a value equal to the one below changes nothing. "Reset to inherited"
//     removes the override, leaving exactly that, so it can never warn.
//
// Only numeric facets are ordered beyond that (the registry's `tightenDir`).
// Two patterns can't be compared, and two allowed-values lists deliberately
// aren't: a MIG may enumerate values the standard doesn't (MIG_FORMAT.md §5).
//
// The caller picks what "below" is: the value in force one layer down (the
// parent chain's, or ISO for a root MIG) for the editor and the diagnostics;
// the ISO baseline for the report, whose rows are the whole chain against ISO.

import { FIELDS, type FieldKey, type FieldValue } from "@/core/model/fields"

/** Nothing restricts the field: `null`, a blank pattern, an empty list. */
function isUnlimited(value: FieldValue): boolean {
  return (
    value === null ||
    value === "" ||
    (Array.isArray(value) && value.length === 0)
  )
}

/**
 * Whether `value` is looser than `below`, the value it overrides. Always false
 * for the fields that only describe the element (`definition`, `examples`).
 */
export function loosens(
  field: FieldKey,
  below: FieldValue,
  value: FieldValue
): boolean {
  const spec = FIELDS[field]
  if (!spec.constraining) return false
  if (isUnlimited(below)) return false
  if (isUnlimited(value)) return true
  if (typeof below !== "number" || typeof value !== "number") return false
  return spec.tightenDir === "min" ? value < below : value > below
}

/**
 * The advisory warning for a field that {@link loosens} its baseline, or
 * `null`. "The original" is whatever the field would reset to.
 */
export function looseningWarning(
  field: FieldKey,
  below: FieldValue,
  value: FieldValue
): string | null {
  if (!loosens(field, below, value)) return null
  const spec = FIELDS[field]
  const label = spec.label.toLowerCase()
  if (isUnlimited(value)) {
    return spec.kind === "number"
      ? `Looser than the original: the ${label} limit of ${String(below)} is removed.`
      : `Looser than the original: the ${label} restriction is removed.`
  }
  const side = spec.tightenDir === "min" ? "below" : "above"
  return `Looser than the original: ${label} ${String(value)} is ${side} ${String(below)}.`
}
