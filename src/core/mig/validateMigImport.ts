// Zod validation for imported MIG YAML. The schema mirrors the `MigDocument`
// interface in `types.ts` — the *file* shape, with no stable id and the parent
// named `name:version` — and is pinned to it with `satisfies z.ZodType<…>`, so
// a drift between the two is a compile error. `adoptMigDocuments` turns the
// validated documents into stored MIGs. `formatVersion` is enforced (absent or
// 1 accepted, anything else is a clear error); accepted it is stripped like any
// other unknown key.
//
// Beyond the shape it checks the values a file can get wrong and the editor
// cannot: counts are non-negative integers, name and version are not blank,
// and the name holds no ":" (see `migNameProblem`). An empty list is read as
// absent, as MIG_FORMAT.md §5 says.

import { z } from "zod"
import type { CompositeKey, FieldKey } from "@/core/model/fields"
import type { MigDocument } from "@/core/types/types"

const additionalConstraint = z.object({
  definition: z.string(),
  expression: z.string().optional(),
  enabled: z.boolean().optional(),
  annotations: z.record(z.string(), z.string().nullable()).optional(),
})

const constraintOverride = z.object({
  definition: z.string().nullable().optional(),
  expression: z.string().nullable().optional(),
  disabled: z.boolean().optional(),
  annotations: z.record(z.string(), z.string().nullable()).optional(),
})

/** An occurrence, length or digit count — unlike a value bound, never negative or fractional. */
const count = z.number().int().nonnegative()

const elementOverride = z.object({
  definition: z.string().nullable().optional(),
  minOccurs: count.nullable().optional(),
  maxOccurs: count.nullable().optional(),
  minInclusive: z.number().nullable().optional(),
  maxInclusive: z.number().nullable().optional(),
  totalDigits: count.nullable().optional(),
  fractionDigits: count.nullable().optional(),
  minLength: count.nullable().optional(),
  maxLength: count.nullable().optional(),
  pattern: z.string().nullable().optional(),
  // Lists are tri-state too: `null` removes the restriction (MIG_FORMAT §5).
  allowedValues: z.array(z.string()).nullable().optional(),
  examples: z.array(z.string()).nullable().optional(),
  annotations: z.record(z.string(), z.string()).optional(),
  additionalConstraints: z.record(z.string(), additionalConstraint).optional(),
  constraintOverrides: z.record(z.string(), constraintOverride).optional(),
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
  parentMIG: z.string().optional(),
  description: z.string().optional(),
  elementAnnotationNames: z.array(z.string()).optional(),
  constraintAnnotationNames: z.array(z.string()).optional(),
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

/** The one format version this app reads and writes (MIG_FORMAT.md §1/§3). */
const FORMAT_VERSION = 1

/**
 * Validate one parsed YAML object as a MIG document. On success returns the
 * (extra-key-stripped) document; on failure, readable error lines for the
 * upload UI to surface.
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
  const result = migSchema.safeParse(value)
  return result.success
    ? { ok: true, doc: dropEmptyLists(result.data) }
    : { ok: false, errors: formatIssues(result.error) }
}
