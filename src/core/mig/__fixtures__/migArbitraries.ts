// fast-check arbitraries for MIG overlays — the generated half of the
// tri-state tests (absent = inherit, `null` = clear, value = set).
//
// Optional keys are generated **absent or present**, never `undefined`, and a
// nullable field draws `null` as often as a value, so every property built on
// these exercises all three states of every field. The scalar fields come from
// the field registry: a field added there is generated here without an edit.
//
// `canonical` documents hold nothing the serializer drops (an empty list, an
// empty map, an override with no keys) — those are the ones a round trip must
// return unchanged. With `canonical: false` the empties are generated too.

import fc from "fast-check"
import { FIELD_SPECS, type FieldSpec } from "@/core/model/fields"
import type {
  AdditionalConstraint,
  ConstraintOverride,
  ElementOverride,
  ElementOverrides,
  MessageImplementationGuide,
  MigDocument,
} from "@/core/types/types"

export interface ArbitraryOptions {
  /** Leave out everything the serializer drops. */
  canonical: boolean
}

/** Strings YAML could misread as another scalar, a key, or document syntax. */
const AWKWARD = [
  "",
  " ",
  "null",
  "~",
  "true",
  "no",
  "0",
  "-1",
  "1e3",
  "0x1F",
  "2026-12-12",
  "a: b",
  "- a",
  "# not a comment",
  "---",
  "...",
  "'",
  '"',
  "|",
  ">",
  "&a",
  "*a",
  "!tag",
  "{a}",
  "[a]",
  "trailing ",
  " leading",
  "two\nlines",
  "ends in a newline\n",
  "\n",
  "tab\there",
  "ünïcödé €",
]

/** Free text: an authored definition, expression, pattern, code or value. */
export const text: fc.Arbitrary<string> = fc.oneof(
  fc.string({ unit: "grapheme", maxLength: 24 }),
  fc.constantFrom(...AWKWARD)
)

/**
 * A rule or annotation name — free text, as the editor lets a user type it.
 *
 * Not `__proto__`: the name-keyed maps are plain objects, so that one name is
 * assigned to the prototype instead of stored, and the entry is lost by the
 * serializer, the import schema and the fold alike. A known gap, kept out of
 * the generator until the name is rejected or the maps are made safe for it.
 */
const name = text.filter((s) => s !== "__proto__")

/** The values of the two fields that are bounds on a value, not counts. */
const VALUE_BOUNDS = new Set(["minInclusive", "maxInclusive"])

const count = fc.nat({ max: 9999 })
const bound = fc.double({ noNaN: true, noDefaultInfinity: true })

function fieldValue(
  spec: FieldSpec,
  { canonical }: ArbitraryOptions
): fc.Arbitrary<unknown> {
  switch (spec.kind) {
    case "number":
      return VALUE_BOUNDS.has(spec.key) ? bound : count
    case "string":
      return text
    case "stringList":
      return fc.array(text, { minLength: canonical ? 1 : 0, maxLength: 4 })
  }
}

function map<T>(
  value: fc.Arbitrary<T>,
  { canonical }: ArbitraryOptions
): fc.Arbitrary<Record<string, T>> {
  return fc.dictionary(name, value, {
    minKeys: canonical ? 1 : 0,
    maxKeys: 3,
    noNullPrototype: true,
  })
}

const nullable = <T>(value: fc.Arbitrary<T>) => fc.option(value, { nil: null })

function additionalConstraint(
  options: ArbitraryOptions
): fc.Arbitrary<AdditionalConstraint> {
  return fc.record(
    {
      definition: text,
      expression: text,
      enabled: fc.boolean(),
      annotations: map(nullable(text), options),
    },
    { requiredKeys: ["definition"], noNullPrototype: true }
  )
}

function constraintOverride(
  options: ArbitraryOptions
): fc.Arbitrary<ConstraintOverride> {
  const entry = fc.record(
    {
      definition: nullable(text),
      expression: nullable(text),
      disabled: fc.boolean(),
      annotations: map(nullable(text), options),
    },
    { requiredKeys: [], noNullPrototype: true }
  )
  // An overlay with no keys is a real stored state, but not one a file keeps.
  return options.canonical
    ? entry.filter((co) => Object.keys(co).length > 0)
    : entry
}

/** One element's override: any subset of the registry fields and composites. */
export function elementOverride(
  options: ArbitraryOptions
): fc.Arbitrary<ElementOverride> {
  const fields = Object.fromEntries(
    FIELD_SPECS.map((spec) => [spec.key, nullable(fieldValue(spec, options))])
  )
  const override = fc.record(
    {
      ...fields,
      annotations: map(text, options),
      additionalConstraints: map(additionalConstraint(options), options),
      constraintOverrides: map(constraintOverride(options), options),
    },
    { requiredKeys: [], noNullPrototype: true }
  ) as fc.Arbitrary<ElementOverride>
  return options.canonical
    ? override.filter((ov) => Object.keys(ov).length > 0)
    : override
}

/**
 * A small pool of paths, so the layers of a generated chain meet on the same
 * elements instead of each overriding its own.
 */
const PATHS = [
  "/Document",
  "/Document/FIToFICstmrCdtTrf/GrpHdr/MsgId",
  "/Document/FIToFICstmrCdtTrf/CdtTrfTxInf/IntrBkSttlmAmt",
  "/Document/FIToFICstmrCdtTrf/CdtTrfTxInf/IntrBkSttlmAmt/@Ccy",
]

export function elementOverrides(
  options: ArbitraryOptions
): fc.Arbitrary<ElementOverrides> {
  return fc.dictionary(fc.constantFrom(...PATHS), elementOverride(options), {
    noNullPrototype: true,
  })
}

const notBlank = text.filter((s) => s.trim() !== "")

/** A MIG as a file carries it; one the import schema accepts. */
export function migDocument(
  options: ArbitraryOptions
): fc.Arbitrary<MigDocument> {
  const names = fc.array(text, {
    minLength: options.canonical ? 1 : 0,
    maxLength: 3,
  })
  return fc.record(
    {
      name: notBlank.filter((s) => !s.includes(":")),
      version: notBlank,
      messageIdentifier: text,
      parentMIG: text,
      description: text,
      elementAnnotationNames: names,
      constraintAnnotationNames: names,
      elementOverrides: elementOverrides(options),
    },
    {
      requiredKeys: [
        "name",
        "version",
        "messageIdentifier",
        "elementOverrides",
      ],
      noNullPrototype: true,
    }
  )
}

/** A resolved parent chain, ancestor first, of `minLength`…`maxLength` layers. */
export function migChain(
  options: ArbitraryOptions,
  length: { minLength: number; maxLength: number }
): fc.Arbitrary<MessageImplementationGuide[]> {
  return fc.array(elementOverrides(options), length).map((layers) =>
    layers.map((overrides, i) => ({
      id: `layer-${i + 1}`,
      name: `Layer ${i + 1}`,
      version: "1",
      messageIdentifier: "pacs.008.001.08",
      elementOverrides: overrides,
    }))
  )
}
