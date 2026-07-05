// Canonical MIG → YAML serialization (deterministic, diff-stable form).
//
// The contract (not optional — it's what keeps diffs stable):
//   - A MIG file is a multi-document YAML stream: one MIG per document, the
//     second and later ones separated by a `---` marker. The first document
//     carries no marker, so the common single-MIG file opens on `formatVersion`
//     rather than on stream punctuation. Documents are sorted by `name:version`
//     (code-point order).
//   - Within a document: `formatVersion: 1` first, then keys in
//     MIG_PROPERTY_ORDER.
//   - `elementOverrides` ordered by message **schema (document) order**, parents
//     before children, via a `pathOrder` index; unknown paths sort last.
//     Without an index (message not resolvable — emergency backups only),
//     paths fall back to alphabetical order.
//   - Each override / constraint orders its keys per the property-order constants.
//   - `additionalConstraints` is a name-keyed map (sorted by name); every
//     `annotations` map is sorted alphabetically by name (declared-name lists
//     do not affect file order).
//   - Absent keys omitted and empty arrays/maps dropped, but explicit `null` is
//     **preserved** (tri-state "remove the constraint").
//   - `lineWidth: 0`, multi-line strings as block literals, no anchors/aliases,
//     2-space indent, trailing newline.

import { stringify } from "yaml"
import { createPathIndex, type ElementPath } from "@/core/model/path"
import {
  ADDITIONAL_CONSTRAINT_PROPERTY_ORDER,
  CONSTRAINT_OVERRIDE_PROPERTY_ORDER,
  ELEMENT_OVERRIDE_PROPERTY_ORDER,
  MIG_PROPERTY_ORDER,
} from "@/core/mig/migConstants"
import { getMigKey } from "@/core/mig/migKey"
import type {
  AdditionalConstraint,
  ConstraintOverride,
  ElementOverride,
  MessageElement,
  MigDocument,
} from "@/core/types/types"

// The lib's defaults already render multi-line strings as block literals (`|`)
// while keeping single-line strings plain/quoted. We only
// override line-wrapping, anchors, and indent.
const STRINGIFY_OPTIONS = {
  lineWidth: 0,
  aliasDuplicateObjects: false,
  indent: 2,
} as const

/** Sentinel ordinal for paths absent from the schema index (sorted to the end). */
const UNKNOWN = Number.MAX_SAFE_INTEGER

/**
 * Build a `xmlPath → document-ordinal` index by walking the message tree in
 * order. Paths come from the message's `PathIndex`, so they are the same
 * canonical strings the `elementOverrides` keys use. Pass to `serializeMig`
 * for schema-ordered output.
 */
export function buildPathOrder(root: MessageElement): Map<string, number> {
  const order = new Map<string, number>()
  const paths = createPathIndex(root)
  let i = 0
  const walk = (el: MessageElement, ref: ElementPath) => {
    order.set(ref.canonical, i++)
    for (const child of el.elements) walk(child, paths.child(ref, child))
  }
  walk(root, paths.root)
  return order
}

const byString = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/** Order an annotations map alphabetically by name; empty map = omit. */
function canonicalAnnotations(
  map: Record<string, string | null>
): Record<string, string | null> | null {
  const keys = Object.keys(map)
  if (keys.length === 0) return null
  keys.sort(byString)
  const out: Record<string, string | null> = {}
  for (const k of keys) out[k] = map[k]
  return out
}

/** One additional constraint with keys in canonical order (empty annotations dropped). */
function canonicalAdditionalConstraint(
  c: AdditionalConstraint
): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const key of ADDITIONAL_CONSTRAINT_PROPERTY_ORDER) {
    if (!(key in c)) continue
    if (key === "annotations") {
      const a = canonicalAnnotations(c.annotations ?? {})
      if (a) out.annotations = a
      continue
    }
    const v = c[key]
    if (v !== undefined) out[key] = v
  }
  return out
}

/** An `additionalConstraints` map, keyed by name (sorted); empty map dropped. */
function canonicalAdditionalConstraints(
  map: Record<string, AdditionalConstraint>
): Record<string, unknown> | null {
  const out: Record<string, unknown> = {}
  for (const name of Object.keys(map).sort(byString)) {
    out[name] = canonicalAdditionalConstraint(map[name])
  }
  return Object.keys(out).length > 0 ? out : null
}

/** One constraint override with keys in canonical order; preserves `null`, drops empties. */
function canonicalConstraintOverride(
  co: ConstraintOverride
): Record<string, unknown> | null {
  const out: Record<string, unknown> = {}
  for (const key of CONSTRAINT_OVERRIDE_PROPERTY_ORDER) {
    if (!(key in co)) continue
    if (key === "annotations") {
      const a = canonicalAnnotations(co.annotations ?? {})
      if (a) out.annotations = a
      continue
    }
    out[key] = co[key] // value or explicit null (tri-state preserved)
  }
  return Object.keys(out).length > 0 ? out : null
}

/** A `constraintOverrides` map, keyed by name (sorted); empty entries/map dropped. */
function canonicalConstraintOverrides(
  map: Record<string, ConstraintOverride>
): Record<string, unknown> | null {
  const out: Record<string, unknown> = {}
  for (const name of Object.keys(map).sort(byString)) {
    const co = canonicalConstraintOverride(map[name])
    if (co) out[name] = co
  }
  return Object.keys(out).length > 0 ? out : null
}

/** One element override with keys in canonical order; preserves `null`, drops empties. */
function canonicalOverride(override: ElementOverride): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const key of ELEMENT_OVERRIDE_PROPERTY_ORDER) {
    if (!(key in override)) continue
    if (key === "annotations") {
      const a = canonicalAnnotations(override.annotations ?? {})
      if (a) out.annotations = a
      continue
    }
    if (key === "additionalConstraints") {
      const ac = canonicalAdditionalConstraints(
        override.additionalConstraints ?? {}
      )
      if (ac) out.additionalConstraints = ac
      continue
    }
    if (key === "constraintOverrides") {
      const co = canonicalConstraintOverrides(
        override.constraintOverrides ?? {}
      )
      if (co) out.constraintOverrides = co
      continue
    }
    const v = override[key]
    if (v === undefined) continue
    if (Array.isArray(v) && v.length === 0) continue // empty list → omit (use null to remove)
    out[key] = v // value or explicit null (tri-state preserved)
  }
  return out
}

/** Element overrides, schema-ordered by `pathOrder` (unknown paths last), empties dropped. */
function canonicalOverrides(
  mig: MigDocument,
  pathOrder: Map<string, number> | undefined
): Record<string, unknown> {
  const ordinal = (p: string) => pathOrder?.get(p) ?? UNKNOWN
  const out: Record<string, unknown> = {}
  for (const [path, override] of Object.entries(mig.elementOverrides).sort(
    ([a], [b]) => ordinal(a) - ordinal(b) || byString(a, b)
  )) {
    const co = canonicalOverride(override)
    if (Object.keys(co).length > 0) out[path] = co
  }
  return out
}

/** Build the canonical, ordered plain object for one MIG (`formatVersion` first). */
function canonicalMig(
  mig: MigDocument,
  pathOrder: Map<string, number> | undefined
): Record<string, unknown> {
  const out: Record<string, unknown> = { formatVersion: 1 }
  for (const key of MIG_PROPERTY_ORDER) {
    if (key === "elementOverrides") {
      out.elementOverrides = canonicalOverrides(mig, pathOrder)
      continue
    }
    const v = mig[key]
    if (v === undefined) continue
    if (Array.isArray(v) && v.length === 0) continue
    out[key] = v
  }
  return out
}

const withTrailingNewline = (s: string) => s.replace(/\n*$/, "\n")

/**
 * Serialize one MIG to one canonical YAML document (no `---` marker). The
 * building block of `serializeMigStream`; also the per-document form tests
 * assert against. Pass `pathOrder` (from `buildPathOrder`) to order overrides
 * by message schema order; without it, overrides fall back to alphabetical
 * path order.
 */
export function serializeMig(
  mig: MigDocument,
  pathOrder?: Map<string, number>
): string {
  return withTrailingNewline(
    stringify(canonicalMig(mig, pathOrder), STRINGIFY_OPTIONS)
  )
}

/**
 * Serialize MIGs as the canonical multi-document YAML stream — the one on-disk
 * file form for single and bulk export alike. Documents are sorted by
 * `name:version` (code-point order, input order irrelevant) and separated by a
 * `---` marker; the first carries none, so a single-MIG export is exactly its
 * document. (Concatenating two exported files therefore needs a `---` between
 * them to stay a valid stream.) `pathOrderFor` resolves each MIG's own message's
 * `buildPathOrder` index (MIGs may target different messages); returning
 * `undefined` for a MIG falls back to alphabetical path order.
 */
export function serializeMigStream(
  migs: readonly MigDocument[],
  pathOrderFor?: (mig: MigDocument) => Map<string, number> | undefined
): string {
  return [...migs]
    .sort((a, b) => byString(getMigKey(a), getMigKey(b)))
    .map(
      (m, i) => (i === 0 ? "" : "---\n") + serializeMig(m, pathOrderFor?.(m))
    )
    .join("")
}
