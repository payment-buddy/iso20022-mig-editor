import { isExternalCodeSet } from "@/core/erepository/codeSet"
import { FIELDS, fieldValue } from "@/core/model/fields"
import type { ElementOverride, MessageElement } from "@/core/types/types"

/**
 * Significant total/fraction digit counts of a decimal string (XSD-style: leading
 * integer zeros and trailing fraction zeros don't count), or `null` if the value
 * isn't a plain decimal — in which case the digit facets simply don't apply.
 */
function digitCounts(
  value: string
): { total: number; fraction: number } | null {
  const m = /^[+-]?(\d*)(?:\.(\d*))?$/.exec(value.trim())
  if (!m || (m[1] === "" && (m[2] ?? "") === "")) return null
  const intDigits = (m[1] ?? "").replace(/^0+/, "")
  const fracDigits = (m[2] ?? "").replace(/0+$/, "")
  return {
    total: intDigits.length + fracDigits.length,
    fraction: fracDigits.length,
  }
}

const plural = (n: number) => (n === 1 ? "" : "s")

/**
 * Build a validator for a string value against the element's **effective**
 * length, pattern and total/fraction-digit facets — the override value when
 * present (key-presence, honoring a tri-state `null` that removes the
 * constraint), otherwise the e-Repository baseline. Digit facets only apply when
 * the value parses as a decimal. Returns an error message, or `null` when the
 * value is acceptable. Advisory only.
 *
 * These are the facets alone — the right check for an *allowed value*, whose
 * list is deliberately not held to the inherited/ISO one (MIG_FORMAT.md §5).
 * A value the message will actually carry answers to more: see
 * `createLeafValidator`.
 */
export function createValueValidator(
  element: MessageElement,
  override: ElementOverride | undefined
): (value: string) => string | null {
  // Effective facets via the registry: the override when it sets the key
  // (tri-state `null` removes the constraint), else the ISO baseline — which
  // already folds an exact `length` into min/max when those are unset.
  const num = (
    f: "minLength" | "maxLength" | "totalDigits" | "fractionDigits"
  ) => fieldValue(f, element, override) as number | null
  const minLength = num("minLength")
  const maxLength = num("maxLength")
  const pattern = fieldValue("pattern", element, override) as string | null
  const totalDigits = num("totalDigits")
  const fractionDigits = num("fractionDigits")
  // Compiled on first use and kept for the validator's lifetime — a validator
  // is typically run over many values. `undefined`: not compiled yet; `null`:
  // the pattern isn't a valid regular expression.
  let regex: RegExp | null | undefined

  // Every message names the value and reads as a sentence: these surface in the
  // instance-diagnostics list and the MIG's own diagnostics, where the offending
  // value is otherwise nowhere in sight.
  return (value: string): string | null => {
    if (minLength != null && value.length < minLength)
      return `"${value}" is shorter than min length ${minLength}.`
    if (maxLength != null && value.length > maxLength)
      return `"${value}" is longer than max length ${maxLength}.`
    if (pattern != null && pattern !== "") {
      if (regex === undefined) {
        try {
          regex = new RegExp(`^(?:${pattern})$`)
        } catch {
          regex = null
        }
      }
      if (regex === null) return null // Unparseable — can't validate, so don't flag.
      if (!regex.test(value))
        return `"${value}" does not match pattern ${pattern}.`
    }
    if (totalDigits != null || fractionDigits != null) {
      const counts = digitCounts(value)
      if (counts) {
        if (fractionDigits != null && counts.fraction > fractionDigits) {
          return `"${value}" has more than ${fractionDigits} fraction digit${plural(fractionDigits)}.`
        }
        if (totalDigits != null && counts.total > totalDigits) {
          return `"${value}" has more than ${totalDigits} total digit${plural(totalDigits)}.`
        }
      }
    }
    return null
  }
}

/**
 * The values a leaf is enumerated to, or `null` when nothing enumerates it —
 * tri-state, as MIG_FORMAT.md §5 reads it:
 *
 * - **set** — the value is restricted to exactly that list. Its items are never
 *   themselves checked against the inherited/ISO set, so a MIG may enumerate
 *   values the standard doesn't.
 * - **`null`** — the restriction is dropped *entirely*: nothing is enforced, not
 *   even the ISO code set. Like every other field, a removal leaves the value
 *   unconstrained rather than reverting to the standard, and the result is
 *   looser than the standard by design.
 * - **absent** — the ISO code set applies, waived for an **open external code
 *   set**: the repository carries a snapshot, not the authoritative list, so a
 *   value beyond it isn't wrong. A MIG that sets its own list lifts the waiver —
 *   that list is enforced as written, external or not.
 */
function enforcedAllowedValues(
  element: MessageElement,
  override: ElementOverride | undefined
): string[] | null {
  if (override !== undefined && "allowedValues" in override) {
    const declared = override.allowedValues
    // `null` removes the restriction; an empty list enumerates nothing to check.
    return declared != null && declared.length > 0 ? declared : null
  }
  if (isExternalCodeSet(element)) return null
  const iso = FIELDS.allowedValues.isoBaseline(element) as string[]
  return iso.length > 0 ? iso : null
}

/**
 * Build the full check of a leaf value against everything the element allows
 * under the override in force: the facets above, membership of the allowed
 * values, and the inclusive range. Returns every violation, facets first.
 *
 * This is the one judgement of a value in a MIG's terms. Instance validation
 * walks it over a message; the editor and the consistency validator hold every
 * `example` to it, because an example *is* a value of the element — one the MIG
 * itself would reject documents something nobody may send.
 */
export function createLeafValidator(
  element: MessageElement,
  override: ElementOverride | undefined
): (value: string) => string[] {
  const facets = createValueValidator(element, override)
  const allowed = enforcedAllowedValues(element, override)
  const num = (f: "minInclusive" | "maxInclusive") =>
    fieldValue(f, element, override) as number | null
  const minInclusive = num("minInclusive")
  const maxInclusive = num("maxInclusive")

  return (value: string): string[] => {
    const errors: string[] = []
    const facet = facets(value)
    if (facet) errors.push(facet)
    if (allowed && !allowed.includes(value))
      errors.push(`"${value}" is not an allowed value.`)
    if (minInclusive != null || maxInclusive != null) {
      const n = Number(value)
      if (Number.isFinite(n)) {
        if (minInclusive != null && n < minInclusive)
          errors.push(`"${value}" is below the minimum ${minInclusive}.`)
        if (maxInclusive != null && n > maxInclusive)
          errors.push(`"${value}" is above the maximum ${maxInclusive}.`)
      }
    }
    return errors
  }
}

/**
 * Build a validator for an **example**: the first way it violates what the
 * element allows, or `null`. The same judgement as an instance value, since that
 * is what an example claims to be. Advisory only.
 */
export function createExampleValidator(
  element: MessageElement,
  override: ElementOverride | undefined
): (value: string) => string | null {
  const check = createLeafValidator(element, override)
  return (value: string): string | null => check(value)[0] ?? null
}

/** Which direction loosens a numeric facet: a `min` dropped, or a `max` raised. */
export type FacetDirection = "min" | "max"

/**
 * Advisory warning when a numeric facet override loosens its baseline (the
 * inherited/original limit): a `min` facet below it, or a `max` facet above it.
 * `null` within the baseline, or when either side is
 * unconstrained (raising or adding a limit only tightens).
 */
export function looseningWarning(
  label: string,
  baseline: number | null,
  value: number | null,
  dir: FacetDirection
): string | null {
  if (baseline === null || value === null) return null
  if (dir === "min" ? value < baseline : value > baseline) {
    return `Looser than the original: ${label} ${value} is ${dir === "min" ? "below" : "above"} ${baseline}.`
  }
  return null
}

/** Warning when a `max` is below the `min` of the same facet (an empty range). */
export function rangeWarning(
  label: string,
  min: number | null,
  max: number | null
): string | null {
  if (min === null || max === null || max >= min) return null
  return `${label}: max ${max} is below min ${min}.`
}

/** Warning when a pattern override isn't a valid regular expression. */
export function patternWarning(pattern: string | null): string | null {
  if (pattern == null || pattern === "") return null
  try {
    new RegExp(`^(?:${pattern})$`)
    return null
  } catch {
    return "Invalid pattern — not a valid regular expression."
  }
}
