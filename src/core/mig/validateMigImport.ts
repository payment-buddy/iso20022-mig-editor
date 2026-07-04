// Zod validation for imported MIG YAML. The
// schema mirrors the `MessageImplementationGuide` interface in `types.ts` and is
// pinned to it with `satisfies z.ZodType<…>`, so a drift between the two is a
// compile error. `formatVersion` is enforced (absent or 1 accepted, anything
// else is a clear error); accepted it is stripped like any other unknown key.

import { z } from "zod"
import type { CompositeKey, FieldKey } from "@/core/model/fields"
import type { MessageImplementationGuide } from "@/core/types/types"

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

const elementOverride = z.object({
  definition: z.string().nullable().optional(),
  minOccurs: z.number().nullable().optional(),
  maxOccurs: z.number().nullable().optional(),
  minInclusive: z.number().nullable().optional(),
  maxInclusive: z.number().nullable().optional(),
  totalDigits: z.number().nullable().optional(),
  fractionDigits: z.number().nullable().optional(),
  minLength: z.number().nullable().optional(),
  maxLength: z.number().nullable().optional(),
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

export const migSchema = z.object({
  name: z.string(),
  version: z.string(),
  messageIdentifier: z.string(),
  parentMIG: z.string().optional(),
  description: z.string().optional(),
  elementAnnotationNames: z.array(z.string()).optional(),
  constraintAnnotationNames: z.array(z.string()).optional(),
  elementOverrides: z.record(z.string(), elementOverride),
}) satisfies z.ZodType<MessageImplementationGuide>

export type ImportResult =
  | { ok: true; mig: MessageImplementationGuide }
  | { ok: false; errors: string[] }

/** Readable `field.path: message` lines from a Zod error. */
function formatIssues(error: z.ZodError): string[] {
  return error.issues.map((issue) => {
    const path = issue.path.join(".")
    return path ? `${path}: ${issue.message}` : issue.message
  })
}

/** The one format version this app reads and writes (MIG_FORMAT.md §1/§3). */
const FORMAT_VERSION = 1

/**
 * Validate one parsed YAML object as a MIG. On success returns the (extra-key-
 * stripped) MIG; on failure, readable error lines for the upload UI to surface.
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
    ? { ok: true, mig: result.data }
    : { ok: false, errors: formatIssues(result.error) }
}
