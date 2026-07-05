// The one diff engine (REFACTORING_PLAN.md §2, Stage 4) — the single place
// that answers "what is different here, and in which direction".
//
// Three entry points share one `FieldChange` model:
//
//   - `diffProjection` — a projection against the ISO standard it projects.
//     This is the *effective* view (chain merged), so every change also names
//     the layer whose touch produced it. Feeds the Markdown report.
//   - `diffOverrides` — two MIGs' **declared** `elementOverrides` against each
//     other: "how do these two documents differ". Feeds Compare, Merge and the
//     revision summaries.
//   - `diffProjections` — one chain projected over two message versions: "what
//     moved underneath these overrides". Feeds the re-base assistant.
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
//     (tightened / loosened); only the ISO report needs it, and it is what
//     makes "this MIG is looser than the standard" detectable.

import {
  FIELDS,
  FIELD_SPECS,
  type FieldKey,
  type FieldValue,
} from "@/core/model/fields"
import { flattenFold, type PathFold } from "./overrideFold"
import type { Layer, MigNode, MigProjection, Projected } from "./projectMig"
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
  | FieldValue
  | AdditionalConstraint
  | ConstraintOverride
  | undefined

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
const lastStep = (path: string) => path.slice(path.lastIndexOf("/") + 1)
const byString = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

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

function sameValue(a: SideValue, b: SideValue): boolean {
  if (Array.isArray(a) && Array.isArray(b)) return sameSet(a, b)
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

/**
 * Which way the change moves against the baseline, for the fields that restrict
 * the value space. A restriction *added* where the baseline had none always
 * tightens; one taken away is a removal, not a direction. Restricting list
 * fields compare as sets — a subset tightens, anything else loosens.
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

  if (spec.kind === "number") {
    if (a.state !== "value") return "tightened"
    const av = a.value as number
    const bv = b.value as number
    if (av === bv) return undefined
    const tighter = spec.tightenDir === "min" ? bv > av : bv < av
    return tighter ? "tightened" : "loosened"
  }
  if (spec.kind === "stringList") {
    if (a.state !== "value") return "tightened"
    const av = a.value as string[]
    const bv = b.value as string[]
    if (sameSet(av, bv)) return undefined
    return subsetOf(bv, av) ? "tightened" : "loosened"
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
 * Does this change make the message looser than its baseline? A loosening
 * direction, or a restriction cleared away — dropping a `definition` or an
 * `examples` list restricts nothing, so it doesn't count.
 */
export function isLoosening(c: FieldChange): boolean {
  if (c.direction === "loosened") return true
  return (
    c.kind === "removed" &&
    c.ref.type === "field" &&
    FIELDS[c.ref.field].constraining === true
  )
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
  order?: Map<string, number>
  /** Resolve a path to its element's human name; falls back to the last path step. */
  nameFor?: (path: string) => string | undefined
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
function constraintReports(
  node: MigNode,
  fold: PathFold | undefined
): ConstraintReport[] {
  const out: ConstraintReport[] = []
  for (const pc of node.constraints) {
    if (pc.origin === "standard" && !fold?.overrides.has(pc.name)) continue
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

function diffNode(node: MigNode, fold: PathFold | undefined): PathDiff | null {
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

  const constraints = constraintReports(node, fold)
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
function orphanConstraints(
  ov: ElementOverride,
  fold: PathFold | undefined
): ConstraintReport[] {
  return Object.entries(ov.additionalConstraints ?? {}).map(([name, c]) => {
    const overlay = ov.constraintOverrides?.[name]
    const declarations = fold?.added.get(name)
    const overlaidBy = fold?.overrides.get(name)?.touchedBy ?? []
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
      layer: deepestLayer(
        declarations?.[declarations.length - 1]?.layer,
        ...overlaidBy
      ),
    }
  })
}

/**
 * Diff an override that has no element in this message version. There is no ISO
 * baseline to compare against, so every declared field reads as an addition and
 * nothing carries a direction. An overlay on a rule this path doesn't declare
 * stays a field row — there is no rule here for it to be folded into.
 */
function diffOrphanPath(
  path: string,
  ov: ElementOverride,
  fold: PathFold | undefined
): PathDiff {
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
    constraints: excluded ? [] : orphanConstraints(ov, fold),
  }
}

// --------------------------------------------------- projection ↔ projection

/**
 * Which reading of a projected field the two sides compare.
 *
 * `"effective"` — the values in force: "how do these two views of the message
 * differ". `"iso"` — the ISO baselines: "how did the standard underneath them
 * move". Re-basing asks the second: the same chain projects both sides, so an
 * override sits identically on each and only the baseline can have shifted
 * under it — which is exactly the shift the user has to review.
 */
export type ProjectionReading = "effective" | "iso"

const readingOf = (p: Projected<FieldValue>, on: ProjectionReading) =>
  on === "iso" ? p.iso : p.effective

/**
 * One field across two projections. A field that isn't applicable on a side
 * (the element's base type changed between versions, so the facet is gone)
 * reads as `absent` — an added/removed field rather than a changed value.
 */
function projectionField(
  spec: (typeof FIELD_SPECS)[number],
  a: MigNode,
  b: MigNode,
  on: ProjectionReading
): FieldChange | null {
  const pa = a.fields[spec.key]
  const pb = b.fields[spec.key]
  if (!pa && !pb) return null
  return change(
    { type: "field", field: spec.key },
    spec.label,
    pa ? projectedSide(readingOf(pa, on)) : ABSENT,
    pb ? projectedSide(readingOf(pb, on)) : ABSENT,
    // Only the effective reading has a layer behind it; an ISO baseline is the
    // standard's, never a layer's.
    on === "effective" ? pb?.source : undefined
  )
}

/** The same, per annotation name; ISO carries none, so `"iso"` finds nothing. */
function projectionAnnotations(
  a: MigNode,
  b: MigNode,
  on: ProjectionReading
): FieldChange[] {
  const out: FieldChange[] = []
  const names = new Set([
    ...Object.keys(a.annotations),
    ...Object.keys(b.annotations),
  ])
  for (const name of names) {
    const pa = a.annotations[name]
    const pb = b.annotations[name]
    const c = change(
      { type: "annotation", name },
      name,
      pa ? projectedSide(readingOf(pa, on)) : ABSENT,
      pb ? projectedSide(readingOf(pb, on)) : ABSENT,
      on === "effective" ? pb?.source : undefined
    )
    if (c) out.push(c)
  }
  return out
}

/**
 * Diff two projections of the same chain over different message versions — the
 * re-base question (`on` picks the reading, see `ProjectionReading`).
 *
 * A path on one side only comes back with an empty `fields` list: the element's
 * presence *is* the change and there is nothing to compare it against. Result
 * order is `b`'s document order, then the `a`-only paths, sorted.
 *
 * Constraints are deliberately out of scope here: a projected rule is a bundle
 * of facets, not a `SideValue` the shared `ChangeRef`/`renderSide` contract can
 * carry, and its one consumer — the re-base planner — needs only "does the rule
 * this MIG overlays still exist", which it reads off the projections directly.
 */
export function diffProjections(
  a: MigProjection,
  b: MigProjection,
  { on = "effective" }: { on?: ProjectionReading } = {}
): PathDiff[] {
  const out: PathDiff[] = []

  const bare = (node: MigNode, kind: ChangeKind): PathDiff => ({
    path: node.path,
    name: node.element.name,
    kind,
    excluded: node.excluded.effective,
    orphan: false,
    fields: [],
    constraints: [],
  })

  // `byPath` is built during the document-order walk, so this is that order.
  for (const [path, nb] of b.byPath) {
    const na = a.byPath.get(path)
    if (!na) {
      out.push(bare(nb, "added"))
      continue
    }
    const fields: FieldChange[] = []
    for (const spec of FIELD_SPECS) {
      const c = projectionField(spec, na, nb, on)
      if (c) fields.push(c)
    }
    fields.push(...projectionAnnotations(na, nb, on))
    if (fields.length > 0) out.push({ ...bare(nb, "changed"), fields })
  }

  const gone = [...a.byPath.keys()]
    .filter((p) => !b.byPath.has(p))
    .sort(byString)
  for (const path of gone) out.push(bare(a.byPath.get(path)!, "removed"))

  return out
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
    const d = diffNode(node, projection.fold.get(node.path))
    if (d) out.push(d)
  }

  if (projection.orphanPaths.length > 0) {
    const orphanFold = new Map<string, PathFold>()
    for (const path of projection.orphanPaths) {
      const pf = projection.fold.get(path)
      if (pf) orphanFold.set(path, pf)
    }
    const flattened = flattenFold(orphanFold)
    for (const path of projection.orphanPaths) {
      const ov = flattened[path]
      if (ov) out.push(diffOrphanPath(path, ov, orphanFold.get(path)))
    }
  }

  return out
}
