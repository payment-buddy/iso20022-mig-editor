// The one diff engine — the single place
// that answers "what is different here, and in which direction".
//
// Two entry points share one `FieldChange` model:
//
//   - `diffProjection` — a projection against the ISO standard it projects.
//     This is the *effective* view (chain merged), so every change also names
//     the layer whose touch produced it. Feeds the Markdown report.
//   - `diffOverrides` — two MIGs' **declared** `elementOverrides` against each
//     other: "how do these two documents differ". Feeds Compare, Merge and the
//     revision summaries.
//
// Changes carry values, not pre-rendered strings. `DiffSide` records both
// key-presence and the tri-state value, so the two readings of `null` stay
// distinct: `cleared` (a document explicitly stores `null`) versus `unset`
// (nothing constrains the field). `renderSide` is the one display-string impl,
// delegating to `FIELDS[k].render`.
//
// Two classifications, because the consumers want different things:
//   - `kind` is presence-level — added / removed / changed — which is what the
//     side-by-side screens tint by.
//   - `direction` is the registry's tighten-direction applied to the pair
//     (tightened / loosened); only the ISO report needs it. What counts as
//     looser is not decided here: `loosening.ts` owns that, for the report as
//     for the editor's warnings and the diagnostics.

import {
  arraysEqual,
  FIELDS,
  FIELD_SPECS,
  type FieldKey,
  type FieldValue,
} from "@/core/model/fields"
import { lastStep } from "@/core/model/path"
import { loosens } from "./loosening"
import type {
  Layer,
  MigNode,
  MigProjection,
  ProjectedOrphan,
} from "./projectMig"
import type {
  AdditionalConstraint,
  ConstraintOverride,
  ElementOverride,
  ElementOverrides,
} from "@/core/types/types"

export type ChangeKind = "added" | "removed" | "changed"
export type ChangeDirection = "tightened" | "loosened"

/**
 * What a change touches — enough for `applyFieldCopy` to write the other side's
 * value in. Constraints are referenced whole-entry, by name, because that is the
 * unit both the format and the editor treat as one thing.
 */
export type ChangeRef =
  | { type: "field"; field: FieldKey }
  | { type: "annotation"; name: string }
  /** A MIG-added constraint (`additionalConstraints[name]`). */
  | { type: "constraint"; name: string }
  /** An overlay on a standard/inherited constraint (`constraintOverrides[name]`). */
  | { type: "constraintOverride"; name: string }

export type SideValue =
  FieldValue | AdditionalConstraint | ConstraintOverride | undefined

/**
 * How one side stands on a field:
 * `absent` — doesn't set it at all (inherits); `cleared` — stores an explicit
 * `null` (tri-state "remove the constraint"); `unset` — nothing constrains it
 * (an ISO baseline that isn't there, or an effective value cleared away);
 * `value` — a concrete value.
 */
export type SideState = "absent" | "cleared" | "unset" | "value"

export interface DiffSide {
  state: SideState
  /** The value this side carries; meaningless unless `state` is `"value"`. */
  value: SideValue
}

export interface FieldChange {
  ref: ChangeRef
  /** Display label — a field's registry label, or an annotation/constraint name. */
  label: string
  kind: ChangeKind
  /** Present only when the field has a tighten direction and both sides are values. */
  direction?: ChangeDirection
  a: DiffSide
  b: DiffSide
  /** Projection diffs only: the chain layer whose touch produced the `b` side. */
  layer?: Layer
}

/**
 * A constraint worth reporting at an element: MIG-added, or a standard rule the
 * MIG overlays. Facets are already resolved to their effective values (this is
 * the effective view, not a two-sided diff).
 */
export interface ConstraintReport {
  name: string
  origin: "standard" | "additional"
  definition: string
  expression?: string
  annotations: { name: string; value: string }[]
  disabled: boolean
  /**
   * The most-derived layer behind the rule as it stands — the one that overlaid
   * it, else the one that declared it. `null` for an untouched ISO rule.
   */
  layer: Layer | null
}

export interface PathDiff {
  path: string
  /** Display name — the element's human name where resolvable, else its last path step. */
  name: string
  /** `added` = only on the `b` side, `removed` = only on `a`, `changed` = both but differing. */
  kind: ChangeKind
  /** Effective `maxOccurs: 0` — the element is removed from the message. */
  excluded: boolean
  /** The path carries overrides but isn't in the message version being diffed. */
  orphan: boolean
  fields: FieldChange[]
  /** Populated by `diffProjection` only; the declared diff reports constraints as fields. */
  constraints: ConstraintReport[]
}

const ABSENT: DiffSide = { state: "absent", value: null }
const UNSET: DiffSide = { state: "unset", value: null }

// ---------------------------------------------------------------- comparison

const sameSet = (a: readonly string[], b: readonly string[]) => {
  const sb = new Set(b)
  return (
    a.length === b.length &&
    new Set(a).size === sb.size &&
    a.every((x) => sb.has(x))
  )
}
const subsetOf = (a: readonly string[], b: readonly string[]) => {
  const sb = new Set(b)
  return a.every((x) => sb.has(x))
}

/**
 * Lists compare by `arraysEqual` — the rule the editor and the import
 * normalizer decide "is this an override at all" by. A list is stored, exported
 * and shown in its order, so a reorder those two keep must be a change here;
 * a set comparison would hide it from Compare, Merge and revision summaries.
 * (Which *way* a list moves is a different question: see `directionOf`.)
 */
function sameValue(a: SideValue, b: SideValue): boolean {
  if (Array.isArray(a) && Array.isArray(b)) return arraysEqual(a, b)
  return a === b
}

/**
 * Presence and value together. Both sides `absent` or equal → no change. One
 * side absent → added/removed (only a declared diff can produce that). Both in
 * force but one carrying nothing → also added/removed: that is what the ISO
 * report means when a MIG clears a standard facet away.
 */
function classify(a: DiffSide, b: DiffSide): ChangeKind | null {
  const inA = a.state !== "absent"
  const inB = b.state !== "absent"
  if (!inA && !inB) return null
  if (!inB) return "removed"
  if (!inA) return "added"
  if (a.state === b.state && sameValue(a.value, b.value)) return null
  if (a.state === "value" && b.state === "unset") return "removed"
  if (a.state === "unset" && b.state === "value") return "added"
  return "changed"
}

/** A side's value as the loosening predicate reads it: `null` = no limit. */
const limitOf = (side: DiffSide): FieldValue =>
  side.state === "value" ? (side.value as FieldValue) : null

/**
 * Which way the change moves against the baseline, for the fields that restrict
 * the value space. Looser is whatever `loosens` says. A restriction *added*
 * where the baseline had none always tightens; one taken away is a removal, not
 * a direction. A list tightens when it is a subset of the baseline's; any other
 * list is just a change — like two patterns, two lists aren't ordered. The
 * values a list admits are a set, so a mere reorder moves neither way.
 *
 * A direction needs a baseline to move against, so a declared diff (where the
 * `a` side may simply not mention the field) yields none.
 */
function directionOf(
  field: FieldKey,
  a: DiffSide,
  b: DiffSide
): ChangeDirection | undefined {
  const spec = FIELDS[field]
  if (!spec.constraining) return undefined
  if (a.state === "absent" || b.state !== "value") return undefined
  if (loosens(field, limitOf(a), limitOf(b))) return "loosened"

  if (spec.kind === "number") {
    if (a.state !== "value") return "tightened"
    return a.value === b.value ? undefined : "tightened"
  }
  if (spec.kind === "stringList") {
    if (a.state !== "value") return "tightened"
    const av = a.value as string[]
    const bv = b.value as string[]
    if (sameSet(av, bv)) return undefined
    return subsetOf(bv, av) ? "tightened" : undefined
  }
  // `pattern`: two regexes can't be ordered, so a changed one stays presence-
  // classified. Only its removal is detectable as a loosening (`isLoosening`).
  return undefined
}

function change(
  ref: ChangeRef,
  label: string,
  a: DiffSide,
  b: DiffSide,
  layer?: Layer | null
): FieldChange | null {
  const kind = classify(a, b)
  if (!kind) return null
  const direction =
    ref.type === "field" ? directionOf(ref.field, a, b) : undefined
  return {
    ref,
    label,
    kind,
    ...(direction ? { direction } : {}),
    a,
    b,
    ...(layer ? { layer } : {}),
  }
}

/**
 * Does this change make the message looser than its baseline? The shared
 * predicate's answer for the two sides: a bound moved the loose way, or a
 * restriction cleared away. Only a change with a baseline in force on the `a`
 * side can be one, so a declared diff's `absent`/`cleared` sides never are.
 */
export function isLoosening(c: FieldChange): boolean {
  if (c.ref.type !== "field") return false
  const inForce = (s: DiffSide) => s.state === "value" || s.state === "unset"
  if (!inForce(c.a) || !inForce(c.b)) return false
  return loosens(c.ref.field, limitOf(c.a), limitOf(c.b))
}

// ----------------------------------------------------------------- rendering

/** Beyond this many list entries, a rendered list is truncated with a count. */
const LIST_PREVIEW = 8

const summarizeList = (xs: readonly string[]) =>
  xs.length === 0
    ? "none"
    : xs.length > LIST_PREVIEW
      ? `${xs.slice(0, LIST_PREVIEW).join(", ")}, … (${xs.length})`
      : xs.join(", ")

function renderConstraint(c: AdditionalConstraint, name: string): string {
  const parts = [c.definition]
  if (c.expression) parts.push(`[${c.expression}]`)
  if (c.enabled === false) parts.push("(disabled)")
  return parts.filter(Boolean).join(" ") || name
}

function renderConstraintOverride(co: ConstraintOverride): string {
  const parts: string[] = []
  if ("definition" in co) parts.push(co.definition ?? "definition cleared")
  if ("expression" in co)
    parts.push(
      co.expression == null ? "expression cleared" : `[${co.expression}]`
    )
  if (co.disabled !== undefined)
    parts.push(co.disabled ? "disabled" : "enabled")
  const annotations = Object.keys(co.annotations ?? {})
  if (annotations.length > 0)
    parts.push(
      `${annotations.length} annotation${annotations.length === 1 ? "" : "s"}`
    )
  return parts.filter(Boolean).join(" ") || "overlaid"
}

/**
 * The one display-string impl for a side of a change. `null` means "this side
 * says nothing" — callers render that as *inherits* (Compare) or `—` (report).
 * `emptyText` is what an explicitly empty string reads as.
 */
export function renderSide(
  ref: ChangeRef,
  side: DiffSide,
  emptyText = "(empty)"
): string | null {
  if (side.state === "absent") return null
  if (side.state === "cleared") return "cleared"

  switch (ref.type) {
    case "field": {
      const spec = FIELDS[ref.field]
      // An unset enumeration doesn't mean "no values are allowed" — it means the
      // enumeration is gone, so every value passes.
      if (side.state === "unset")
        return ref.field === "allowedValues" ? "any" : spec.render(null)
      if (spec.kind === "stringList")
        return summarizeList(side.value as string[])
      if (side.value === "") return emptyText
      return spec.render(side.value as FieldValue)
    }
    case "annotation":
      if (side.state === "unset") return "none"
      return side.value === "" ? emptyText : String(side.value)
    case "constraint":
      return side.state === "unset"
        ? "none"
        : renderConstraint(side.value as AdditionalConstraint, ref.name)
    case "constraintOverride":
      return side.state === "unset"
        ? "none"
        : renderConstraintOverride(side.value as ConstraintOverride)
  }
}

// ------------------------------------------------- declared-overrides diffing

export interface DeclaredDiffOptions {
  /** Path → schema index (from `buildPathOrder`); unknown paths sort last, alphabetically. */
  order?: Map<string, number> | undefined
  /** Resolve a path to its element's human name; falls back to the last path step. */
  nameFor?: ((path: string) => string | undefined) | undefined
}

/** One side of a declared diff: key-presence decides, a stored `null` is "cleared". */
function declaredSide(key: FieldKey, ov: ElementOverride): DiffSide {
  if (!(key in ov)) return ABSENT
  const value = ov[key] ?? null
  return value === null
    ? { state: "cleared", value: null }
    : { state: "value", value }
}

const entrySide = (value: SideValue | undefined): DiffSide =>
  value === undefined ? ABSENT : { state: "value", value }

/** Two additional-constraint entries are the same when every authored facet matches. */
function sameConstraintEntry(
  a: AdditionalConstraint,
  b: AdditionalConstraint
): boolean {
  if (
    a.definition !== b.definition ||
    (a.expression ?? "") !== (b.expression ?? "") ||
    (a.enabled ?? true) !== (b.enabled ?? true)
  )
    return false
  return sameAnnotationMaps(a.annotations, b.annotations)
}

/** Two constraint overlays are the same when every field matches by key-presence. */
function sameOverrideEntry(
  a: ConstraintOverride,
  b: ConstraintOverride
): boolean {
  for (const key of ["definition", "expression", "disabled"] as const) {
    if (key in a !== key in b) return false
    if (a[key] !== b[key]) return false
  }
  return sameAnnotationMaps(a.annotations, b.annotations)
}

/**
 * Per name, by key-presence first: an annotation a document doesn't mention
 * inherits, while one stored as `null` clears the inherited value. Collapsing
 * the two would hide a real edit.
 */
function sameAnnotationMaps(
  a: Record<string, string | null> | undefined,
  b: Record<string, string | null> | undefined
): boolean {
  const aa = a ?? {}
  const ba = b ?? {}
  const names = new Set([...Object.keys(aa), ...Object.keys(ba)])
  for (const n of names) {
    if (n in aa !== n in ba) return false
    if (aa[n] !== ba[n]) return false
  }
  return true
}

/** Field-level changes between two declared overrides (either may be `{}`). */
function diffDeclaredOverride(
  ovA: ElementOverride,
  ovB: ElementOverride
): FieldChange[] {
  const out: FieldChange[] = []
  const push = (c: FieldChange | null) => {
    if (c) out.push(c)
  }

  for (const spec of FIELD_SPECS) {
    push(
      change(
        { type: "field", field: spec.key },
        spec.label,
        declaredSide(spec.key, ovA),
        declaredSide(spec.key, ovB)
      )
    )
  }

  const annA = ovA.annotations ?? {}
  const annB = ovB.annotations ?? {}
  for (const name of new Set([...Object.keys(annA), ...Object.keys(annB)])) {
    push(
      change(
        { type: "annotation", name },
        name,
        entrySide(annA[name]),
        entrySide(annB[name])
      )
    )
  }

  const consA = ovA.additionalConstraints ?? {}
  const consB = ovB.additionalConstraints ?? {}
  for (const name of new Set([...Object.keys(consA), ...Object.keys(consB)])) {
    const ca = consA[name]
    const cb = consB[name]
    if (ca && cb && sameConstraintEntry(ca, cb)) continue
    push(
      change(
        { type: "constraint", name },
        `Constraint “${name}”`,
        entrySide(ca),
        entrySide(cb)
      )
    )
  }

  // Overlays on standard/inherited rules — invisible to the v1 comparison, which
  // is why disabling an ISO rule never showed up in Compare or a revision summary.
  const ovrA = ovA.constraintOverrides ?? {}
  const ovrB = ovB.constraintOverrides ?? {}
  for (const name of new Set([...Object.keys(ovrA), ...Object.keys(ovrB)])) {
    const oa = ovrA[name]
    const ob = ovrB[name]
    if (oa && ob && sameOverrideEntry(oa, ob)) continue
    push(
      change(
        { type: "constraintOverride", name },
        `Rule “${name}”`,
        entrySide(oa),
        entrySide(ob)
      )
    )
  }

  return out
}

/**
 * Diff two MIGs' declared overrides. Returns only paths that differ; within
 * each, only the differing fields. With `order` supplied, paths come back in
 * message schema order (unknown paths appended alphabetically).
 */
export function diffOverrides(
  a: ElementOverrides,
  b: ElementOverrides,
  { order, nameFor }: DeclaredDiffOptions = {}
): PathDiff[] {
  const out: PathDiff[] = []

  for (const path of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const fields = diffDeclaredOverride(a[path] ?? {}, b[path] ?? {})
    if (fields.length === 0) continue // absent from both, or present and identical
    const inA = path in a
    const inB = path in b
    out.push({
      path,
      name: nameFor?.(path) ?? lastStep(path),
      kind: inA && inB ? "changed" : inA ? "removed" : "added",
      excluded: b[path]?.maxOccurs === 0,
      orphan: false,
      fields,
      constraints: [],
    })
  }

  const rank = (p: string) => order?.get(p) ?? Number.POSITIVE_INFINITY
  out.sort(
    (x, y) => rank(x.path) - rank(y.path) || x.path.localeCompare(y.path)
  )
  return out
}

// ------------------------------------------------------- projection diffing

/** A projected value as a diff side: nothing in force reads as `unset`. */
function projectedSide(value: FieldValue): DiffSide {
  if (value === null) return UNSET
  if (Array.isArray(value) && value.length === 0) return UNSET
  return { state: "value", value }
}

/**
 * The most-derived layer among several — for a constraint, whichever of its
 * declaration and its overlay touches sits deepest. A leaf that overlays an
 * ancestor's rule is what produced the content in force, so it, not the
 * ancestor that first declared the rule, is the layer to name.
 */
function deepestLayer(...layers: (Layer | null | undefined)[]): Layer | null {
  let winner: Layer | null = null
  for (const l of layers) {
    if (l && (!winner || l.depth > winner.depth)) winner = l
  }
  return winner
}

/**
 * The constraints worth reporting at a node: every MIG-added rule, plus any
 * standard rule the chain overlays (a changed definition/expression, a disable,
 * an annotation — or even an empty overlay entry, which v1 also reported).
 */
function constraintReports(node: MigNode): ConstraintReport[] {
  const out: ConstraintReport[] = []
  for (const pc of node.constraints) {
    if (pc.origin === "standard" && pc.overlaidBy.length === 0) continue
    const annotationSources = Object.values(pc.annotations).map((p) => p.source)
    out.push({
      name: pc.name,
      origin: pc.origin,
      definition: pc.definition.effective ?? "",
      ...(pc.expression.effective
        ? { expression: pc.expression.effective }
        : {}),
      annotations: Object.entries(pc.annotations)
        .filter(([, p]) => p.effective != null && p.effective !== "")
        .map(([name, p]) => ({ name, value: p.effective as string })),
      disabled: pc.disabled.effective === true,
      layer: deepestLayer(
        pc.declaredBy,
        pc.definition.source,
        pc.expression.source,
        pc.disabled.source,
        ...annotationSources
      ),
    })
  }
  return out
}

function diffNode(node: MigNode): PathDiff | null {
  // Excluded *here* (a layer set `maxOccurs: 0`), not merely under an excluded
  // ancestor — an ancestor's exclusion is reported on the ancestor's own row.
  const excluded = node.excluded.source !== null
  const base = {
    path: node.path,
    name: node.element.name,
    kind: "changed" as const,
    excluded,
    orphan: false,
  }
  if (excluded) return { ...base, fields: [], constraints: [] }

  const fields: FieldChange[] = []
  const push = (c: FieldChange | null) => {
    if (c) fields.push(c)
  }

  for (const spec of FIELD_SPECS) {
    const p = node.fields[spec.key]
    if (!p || p.state === "iso") continue
    push(
      change(
        { type: "field", field: spec.key },
        spec.label,
        projectedSide(p.iso),
        projectedSide(p.effective),
        p.source
      )
    )
  }

  for (const [name, p] of Object.entries(node.annotations)) {
    if (p.state === "iso") continue
    // ISO carries no element annotations, so the baseline side is always unset.
    push(
      change(
        { type: "annotation", name },
        name,
        UNSET,
        p.effective ? { state: "value", value: p.effective } : UNSET,
        p.source
      )
    )
  }

  const constraints = constraintReports(node)
  if (fields.length === 0 && constraints.length === 0) return null
  return { ...base, fields, constraints }
}

/**
 * A stale path's own added rules, reported structurally like any element's, so
 * their expressions, annotations and disabled state survive into the report.
 * There is no ISO element here, so these are the only rules that exist — but
 * the chain may still overlay them, and the overlay applies on top of the
 * declaration exactly as `projectMig` applies it: last write wins per facet,
 * annotations accumulate, and `disabled` is the OR (an overlay cannot re-enable
 * a rule its own declaration switched off).
 */
function orphanConstraints({
  override: ov,
  constraintLayers,
}: ProjectedOrphan): ConstraintReport[] {
  return Object.entries(ov.additionalConstraints ?? {}).map(([name, c]) => {
    const overlay = ov.constraintOverrides?.[name]
    const expression =
      overlay && "expression" in overlay ? overlay.expression : c.expression
    return {
      name,
      origin: "additional" as const,
      definition:
        (overlay && "definition" in overlay
          ? overlay.definition
          : c.definition) ?? "",
      ...(expression ? { expression } : {}),
      annotations: Object.entries({
        ...(c.annotations ?? {}),
        ...(overlay?.annotations ?? {}),
      })
        .filter(([, v]) => v != null && v !== "")
        .map(([n, v]) => ({ name: n, value: v as string })),
      disabled: c.enabled === false || overlay?.disabled === true,
      layer: deepestLayer(...(constraintLayers[name] ?? [])),
    }
  })
}

/**
 * Diff an override that has no element in this message version. There is no ISO
 * baseline to compare against, so every declared field reads as an addition and
 * nothing carries a direction. An overlay on a rule this path doesn't declare
 * stays a field row — there is no rule here for it to be folded into.
 */
function diffOrphanPath(orphan: ProjectedOrphan): PathDiff {
  const { path, override: ov } = orphan
  const excluded = ov.maxOccurs === 0
  const declared = new Set(Object.keys(ov.additionalConstraints ?? {}))
  return {
    path,
    name: lastStep(path),
    kind: "added",
    excluded,
    orphan: true,
    fields: excluded
      ? []
      : diffDeclaredOverride({}, ov).filter(
          (c) =>
            c.ref.type !== "constraint" &&
            !(c.ref.type === "constraintOverride" && declared.has(c.ref.name))
        ),
    constraints: excluded ? [] : orphanConstraints(orphan),
  }
}

/**
 * Diff a projection against the ISO standard it projects, in message document
 * order. Only nodes the chain actually changed come back; orphan override paths
 * follow, sorted, at the end.
 */
export function diffProjection(projection: MigProjection): PathDiff[] {
  const out: PathDiff[] = []
  // `byPath` is built during the document-order walk, so iteration is that order.
  for (const node of projection.byPath.values()) {
    const d = diffNode(node)
    if (d) out.push(d)
  }

  for (const orphan of projection.orphans) {
    // A path whose chain-wide merge is empty declares nothing to report.
    if (Object.keys(orphan.override).length > 0)
      out.push(diffOrphanPath(orphan))
  }

  return out
}
