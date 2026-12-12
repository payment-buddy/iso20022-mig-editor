// Zod validation for imported MIG YAML. The schema mirrors the `MigDocument`
// interface in `types.ts` — the *file* shape, with no stable id and the parent
// named `name:version` — and is pinned to it with `satisfies z.ZodType<…>`, so
// a drift between the two is a compile error. Optional keys are
// `exactOptional`: absent or a value, never an explicit `undefined` — which
// YAML cannot spell anyway, and which the key-presence merges would misread. `adoptMigDocuments` turns the
// validated documents into stored MIGs. `formatVersion` is enforced (absent or
// 1 accepted, anything else is a clear error); accepted it is stripped like any
// other unknown key.
//
// Beyond the shape it checks the values a file can get wrong and the editor
// cannot: counts are non-negative integers, name and version are not blank,
// and the name holds no ":" (see `migNameProblem`). An empty list is read as
// absent, as MIG_FORMAT.md §5 says.
//
// One check runs on the raw value, before the schema: a rule, annotation or
// path named `__proto__` (`reservedName.ts`). `z.record` leaves that key out of
// its result without a word, so by the time the schema has run there is
// nothing left to object to.

import { z } from "zod"
import type { CompositeKey, FieldKey } from "@/core/model/fields"
import type { MigDocument } from "@/core/types/types"
import { isReservedName } from "./reservedName"

const additionalConstraint = z.object({
  definition: z.string(),
  expression: z.string().exactOptional(),
  enabled: z.boolean().exactOptional(),
  annotations: z.record(z.string(), z.string().nullable()).exactOptional(),
})

const constraintOverride = z.object({
  definition: z.string().nullable().exactOptional(),
  expression: z.string().nullable().exactOptional(),
  disabled: z.boolean().exactOptional(),
  annotations: z.record(z.string(), z.string().nullable()).exactOptional(),
})

/** An occurrence, length or digit count — unlike a value bound, never negative or fractional. */
const count = z.number().int().nonnegative()

const elementOverride = z.object({
  definition: z.string().nullable().exactOptional(),
  minOccurs: count.nullable().exactOptional(),
  maxOccurs: count.nullable().exactOptional(),
  minInclusive: z.number().nullable().exactOptional(),
  maxInclusive: z.number().nullable().exactOptional(),
  totalDigits: count.nullable().exactOptional(),
  fractionDigits: count.nullable().exactOptional(),
  minLength: count.nullable().exactOptional(),
  maxLength: count.nullable().exactOptional(),
  pattern: z.string().nullable().exactOptional(),
  // Lists are tri-state too: `null` removes the restriction (MIG_FORMAT §5).
  allowedValues: z.array(z.string()).nullable().exactOptional(),
  examples: z.array(z.string()).nullable().exactOptional(),
  annotations: z.record(z.string(), z.string()).exactOptional(),
  additionalConstraints: z
    .record(z.string(), additionalConstraint)
    .exactOptional(),
  constraintOverrides: z.record(z.string(), constraintOverride).exactOptional(),
})

// Drift guard against the field registry: every registry field and composite
// key must appear in the zod shape above, and nothing else may. Combined with
// the registry's own exhaustiveness check against `ElementOverride`, adding or
// renaming an override field without updating this schema is a compile error.
type ZodOverrideKeys = keyof z.infer<typeof elementOverride>
const _zodDrift: [
  Exclude<FieldKey | CompositeKey, ZodOverrideKeys>,
  Exclude<ZodOverrideKeys, FieldKey | CompositeKey>,
] extends [never, never]
  ? true
  : never = true
void _zodDrift

const notBlank = (value: string) => value.trim() !== ""

export const migSchema = z.object({
  name: z
    .string()
    .refine(notBlank, "must not be empty")
    .refine(
      (name) => !name.includes(":"),
      'must not contain ":" — it separates the name from the version'
    ),
  version: z.string().refine(notBlank, "must not be empty"),
  messageIdentifier: z.string(),
  parentMIG: z.string().exactOptional(),
  description: z.string().exactOptional(),
  elementAnnotationNames: z.array(z.string()).exactOptional(),
  constraintAnnotationNames: z.array(z.string()).exactOptional(),
  elementOverrides: z.record(z.string(), elementOverride),
}) satisfies z.ZodType<MigDocument>

export type ImportResult =
  { ok: true; doc: MigDocument } | { ok: false; errors: string[] }

/** Readable `field.path: message` lines from a Zod error. */
function formatIssues(error: z.ZodError): string[] {
  return error.issues.map((issue) => {
    const path = issue.path.join(".")
    return path ? `${path}: ${issue.message}` : issue.message
  })
}

/**
 * Read an empty list as absent (MIG_FORMAT.md §5: `[]` is not a way to say
 * "nothing permitted"; `null` removes the restriction). The key is deleted,
 * not set to `undefined` — merges go by key presence. An override that leaves
 * empty goes too, as the serializer would drop it.
 */
function dropEmptyLists(doc: MigDocument): MigDocument {
  const elementOverrides: MigDocument["elementOverrides"] = {}
  for (const [path, override] of Object.entries(doc.elementOverrides)) {
    const kept = Object.fromEntries(
      Object.entries(override).filter(
        ([, value]) => !(Array.isArray(value) && value.length === 0)
      )
    )
    if (Object.keys(kept).length > 0) elementOverrides[path] = kept
  }
  return { ...doc, elementOverrides }
}

const isMap = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/**
 * Error lines for every reserved name in a raw document: a key of a
 * name-keyed map, an entry of a declared-names list, or an override's path.
 * Reads only what has the right shape — a wrong one is the schema's to report.
 */
function reservedNameErrors(doc: Record<string, unknown>): string[] {
  const errors: string[] = []
  const check = (where: string, names: unknown[], what = "name") => {
    for (const name of names)
      if (typeof name === "string" && isReservedName(name))
        errors.push(`${where}: "${name}" cannot be used as a ${what}`)
  }
  const checkKeys = (where: string, map: unknown) => {
    if (isMap(map)) check(where, Object.keys(map))
  }

  for (const list of ["elementAnnotationNames", "constraintAnnotationNames"]) {
    const names = doc[list]
    if (Array.isArray(names)) check(list, names)
  }

  const overrides = doc.elementOverrides
  if (!isMap(overrides)) return errors
  check("elementOverrides", Object.keys(overrides), "path")
  for (const [path, override] of Object.entries(overrides)) {
    if (!isMap(override)) continue
    const at = `elementOverrides.${path}`
    checkKeys(`${at}.annotations`, override.annotations)
    for (const key of ["additionalConstraints", "constraintOverrides"]) {
      const rules = override[key]
      if (!isMap(rules)) continue
      check(`${at}.${key}`, Object.keys(rules))
      for (const [rule, entry] of Object.entries(rules))
        if (isMap(entry))
          checkKeys(`${at}.${key}.${rule}.annotations`, entry.annotations)
    }
  }
  return errors
}

/** The one format version this app reads and writes (MIG_FORMAT.md §1/§3). */
const FORMAT_VERSION = 1

/**
 * Validate one parsed YAML object as a MIG document. On success returns the
 * (extra-key-stripped) document; on failure, readable error lines for the
 * upload UI to surface.
 * A reserved name is an error of its own, reported beside the schema's.
 * `formatVersion` is enforced first: absent or the supported version proceeds
 * (and is stripped like any unknown key); anything else is a clear error
 * instead of a silently mis-read newer file.
 */
export function validateMigImport(value: unknown): ImportResult {
  if (
    typeof value === "object" &&
    value !== null &&
    "formatVersion" in value &&
    value.formatVersion !== FORMAT_VERSION
  ) {
    return {
      ok: false,
      errors: [
        `Unsupported formatVersion ${JSON.stringify(value.formatVersion)} — this app reads MIG format ${FORMAT_VERSION}.`,
      ],
    }
  }
  const reserved = isMap(value) ? reservedNameErrors(value) : []
  const result = migSchema.safeParse(value)
  if (result.success && reserved.length === 0)
    return { ok: true, doc: dropEmptyLists(result.data) }
  return {
    ok: false,
    errors: [
      ...reserved,
      ...(result.success ? [] : formatIssues(result.error)),
    ],
  }
}
