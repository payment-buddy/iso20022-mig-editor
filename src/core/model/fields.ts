// The field registry — the single source of truth for every overridable
// element field (REFACTORING_PLAN.md §1.1). Everything any consumer needs to
// know about a field is declared here once: its display label, value kind,
// serialization order, base-type applicability, ISO baseline (including the
// `length` → min/max fallback), and — for numeric facets — which direction
// *tightens* it and which min-facet bounds it from below.
//
// Derived from this registry: the YAML key order (`migConstants.ts`), baseline
// and effective-value resolution (here), diff classification (`migDiff.ts`,
// `compareMigs.ts`), consistency validation (`validateMig.ts`), import-time
// normalization (`normalizeMig.ts`), the Excel export's type facets
// (`migXlsx.ts`), and the editor's per-field applicability
// (`MigElementDetail.tsx`). Do not re-declare field lists elsewhere.

import type { ElementOverride, MessageElement } from "@/core/types/types"

export type NumericFieldKey =
  | "minOccurs"
  | "maxOccurs"
  | "minInclusive"
  | "maxInclusive"
  | "totalDigits"
  | "fractionDigits"
  | "minLength"
  | "maxLength"

export type FieldKey =
  | "definition"
  | NumericFieldKey
  | "pattern"
  | "allowedValues"
  | "examples"

/** The composite (non-scalar) override keys that live outside this registry. */
export type CompositeKey =
  | "annotations"
  | "additionalConstraints"
  | "constraintOverrides"

// Compile-time exhaustiveness: every `ElementOverride` key is either a
// registry field or a composite, and vice versa. Adding a field to one side
// without the other is a type error here.
type MissingFromRegistry = Exclude<
  keyof ElementOverride,
  FieldKey | CompositeKey
>
type UnknownInRegistry = Exclude<FieldKey | CompositeKey, keyof ElementOverride>
const _exhaustive: [MissingFromRegistry, UnknownInRegistry] extends [
  never,
  never,
]
  ? true
  : never = true
void _exhaustive

export type FieldValue = number | string | string[] | null

export interface FieldSpec {
  key: FieldKey
  /** Display label, e.g. "Max length". */
  label: string
  kind: "number" | "string" | "stringList"
  /**
   * For numeric facets: the direction that tightens. Crossing it the other way
   * (a `min` lowered, a `max` raised) *loosens* the message.
   */
  tightenDir?: "min" | "max"
  /**
   * For `max`-direction facets bounded from below: the matching min facet and
   * the range's display label ("Occurs: max 0 is below min 1"). Drives the
   * empty-range consistency check.
   */
  range?: { minKey: NumericFieldKey; label: string }
  /**
   * The field restricts the value space, so *removing* it loosens the message
   * (unlike `definition`/`examples`, which only describe it). For a restricting
   * list field, "tightened" means the new list is a subset of the old one.
   */
  constraining?: boolean
  /** Describes the data type (drives the Excel export's synthetic "Type" row). */
  typeFacet?: boolean
  /** Whether the field applies to this element (base-type applicability). */
  appliesTo(element: MessageElement): boolean
  /** The ISO-standard baseline carried by the message element. */
  isoBaseline(element: MessageElement): FieldValue
  /** The one display-string impl for a value of this field (`null` = unset). */
  render(value: FieldValue): string
}

/** Base types that carry a length facet. */
const LENGTH_BASE_TYPES = new Set([
  "Text",
  "CodeSet",
  "IdentifierSet",
  "Binary",
])
/** Base types that carry an inclusive-range facet (values may be decimals). */
const INCLUSIVE_BASE_TYPES = new Set(["Year", "Amount", "Quantity", "Rate"])
/** Base types that carry total/fraction-digits facets. */
const DIGITS_BASE_TYPES = new Set(["Amount", "Quantity", "Rate"])
/** Base types that carry a pattern (regex) facet. */
const PATTERN_BASE_TYPES = new Set([
  "Text",
  "CodeSet",
  "IdentifierSet",
  "DateTime",
  "Quantity",
])
/** Base types that carry an enumerated allowed-values facet. */
const ALLOWED_VALUES_BASE_TYPES = new Set(["Text", "CodeSet"])

const ofBaseType = (types: Set<string>) => (el: MessageElement) =>
  el.baseType !== null && types.has(el.baseType)
const always = () => true
const anySimpleType = (el: MessageElement) => el.baseType !== null

// Shared `render` impls per kind. "none" is the app-wide reading of an unset
// value; `maxOccurs: null` alone reads "unbounded" (its `null` is a real state,
// not the absence of a constraint).
const renderNumber = (v: FieldValue) => (v === null ? "none" : String(v))
const renderText = (v: FieldValue) =>
  v === null || v === "" ? "none" : String(v)
const renderList = (v: FieldValue) =>
  v === null || (Array.isArray(v) && v.length === 0)
    ? "none"
    : (v as string[]).join(", ")

/** Registry entries in canonical serialization order (docs/MIG_FORMAT.md §4). */
export const FIELD_SPECS: readonly FieldSpec[] = [
  {
    key: "definition",
    label: "Definition",
    kind: "string",
    appliesTo: always,
    isoBaseline: (el) => el.definition,
    render: renderText,
  },
  {
    key: "minOccurs",
    label: "Min occurs",
    kind: "number",
    constraining: true,
    tightenDir: "min",
    appliesTo: always,
    isoBaseline: (el) => el.minOccurs,
    render: renderNumber,
  },
  {
    key: "maxOccurs",
    label: "Max occurs",
    kind: "number",
    constraining: true,
    tightenDir: "max",
    range: { minKey: "minOccurs", label: "Occurs" },
    appliesTo: always,
    isoBaseline: (el) => el.maxOccurs,
    render: (v) => (v === null ? "unbounded" : String(v)),
  },
  {
    key: "minInclusive",
    label: "Min inclusive",
    kind: "number",
    constraining: true,
    tightenDir: "min",
    typeFacet: true,
    appliesTo: ofBaseType(INCLUSIVE_BASE_TYPES),
    isoBaseline: (el) => el.minInclusive,
    render: renderNumber,
  },
  {
    key: "maxInclusive",
    label: "Max inclusive",
    kind: "number",
    constraining: true,
    tightenDir: "max",
    range: { minKey: "minInclusive", label: "Inclusive" },
    typeFacet: true,
    appliesTo: ofBaseType(INCLUSIVE_BASE_TYPES),
    isoBaseline: (el) => el.maxInclusive,
    render: renderNumber,
  },
  {
    key: "totalDigits",
    label: "Total digits",
    kind: "number",
    constraining: true,
    tightenDir: "max",
    typeFacet: true,
    appliesTo: ofBaseType(DIGITS_BASE_TYPES),
    isoBaseline: (el) => el.totalDigits,
    render: renderNumber,
  },
  {
    key: "fractionDigits",
    label: "Fraction digits",
    kind: "number",
    constraining: true,
    tightenDir: "max",
    typeFacet: true,
    appliesTo: ofBaseType(DIGITS_BASE_TYPES),
    isoBaseline: (el) => el.fractionDigits,
    render: renderNumber,
  },
  {
    key: "minLength",
    label: "Min length",
    kind: "number",
    constraining: true,
    tightenDir: "min",
    typeFacet: true,
    appliesTo: ofBaseType(LENGTH_BASE_TYPES),
    // An exact `length` acts as both bounds when the dedicated facets are unset.
    isoBaseline: (el) => el.minLength ?? el.length,
    render: renderNumber,
  },
  {
    key: "maxLength",
    label: "Max length",
    kind: "number",
    constraining: true,
    tightenDir: "max",
    range: { minKey: "minLength", label: "Length" },
    typeFacet: true,
    appliesTo: ofBaseType(LENGTH_BASE_TYPES),
    isoBaseline: (el) => el.maxLength ?? el.length,
    render: renderNumber,
  },
  {
    key: "pattern",
    label: "Pattern",
    kind: "string",
    constraining: true,
    typeFacet: true,
    appliesTo: ofBaseType(PATTERN_BASE_TYPES),
    isoBaseline: (el) => el.pattern,
    render: renderText,
  },
  {
    key: "allowedValues",
    label: "Allowed values",
    kind: "stringList",
    constraining: true,
    typeFacet: true,
    appliesTo: ofBaseType(ALLOWED_VALUES_BASE_TYPES),
    isoBaseline: (el) => el.codes.map((c) => c.codeName),
    render: renderList,
  },
  {
    key: "examples",
    label: "Examples",
    kind: "stringList",
    appliesTo: anySimpleType,
    isoBaseline: (el) => el.examples,
    render: renderList,
  },
]

/** Registry lookup by key. */
export const FIELDS = Object.fromEntries(
  FIELD_SPECS.map((s) => [s.key, s])
) as Record<FieldKey, FieldSpec>

/** All field keys in canonical serialization order. */
export const FIELD_KEYS: readonly FieldKey[] = FIELD_SPECS.map((s) => s.key)

export type NumericFieldSpec = FieldSpec & {
  key: NumericFieldKey
  tightenDir: "min" | "max"
}

/** The numeric facets, in serialization order, with their tighten direction. */
export const NUMERIC_FIELD_SPECS: readonly NumericFieldSpec[] =
  FIELD_SPECS.filter((s): s is NumericFieldSpec => s.kind === "number")

/** Numeric facet keys (baseline is a `number | null`). */
export const NUMERIC_FIELD_KEYS: readonly NumericFieldKey[] =
  NUMERIC_FIELD_SPECS.map((s) => s.key)

/** Fields that describe the data type (the Excel export's "Type" row). */
export const TYPE_FACET_KEYS: readonly FieldKey[] = FIELD_SPECS.filter(
  (s) => s.typeFacet
).map((s) => s.key)

/** Shallow, order-sensitive equality of two string lists. */
export function arraysEqual(
  a: readonly string[],
  b: readonly string[]
): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i])
}

/**
 * The baseline a field "resets to" in the editor and normalizes against on
 * import: the parent-MIG chain's value when the chain sets the field
 * (key-presence, never `??`, so a stored `null` counts as set), else the ISO
 * standard from the message element.
 *
 * Editor conventions preserved per kind: an inherited `definition: null` reads
 * as the empty string (the editor's "blank definition" state); a corrupt
 * non-numeric value on a numeric facet falls back to the ISO baseline.
 */
export function fieldBaseline(
  field: FieldKey,
  element: MessageElement,
  inherited: ElementOverride | undefined
): FieldValue {
  const spec = FIELDS[field]
  if (inherited === undefined || !(field in inherited))
    return spec.isoBaseline(element)
  const raw = inherited[field] ?? null
  if (field === "definition") return raw ?? ""
  if (spec.kind === "number" && raw !== null && typeof raw !== "number")
    return spec.isoBaseline(element)
  return raw
}

/**
 * The value of a field in force at an element: the last (most-derived) layer
 * that sets the key wins — a stored `null` counts as set and means
 * "unconstrained" — else the ISO baseline. Pass layers ancestor-first; each
 * may be `undefined` (no override at this element).
 */
export function fieldValue(
  field: FieldKey,
  element: MessageElement,
  ...layers: (ElementOverride | undefined)[]
): FieldValue {
  for (let i = layers.length - 1; i >= 0; i--) {
    const layer = layers[i]
    if (layer !== undefined && field in layer) return layer[field] ?? null
  }
  return FIELDS[field].isoBaseline(element)
}
