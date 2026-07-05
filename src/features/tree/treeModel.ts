// The pure view-model of the element tree (REFACTORING_PLAN Stage 3): flatten
// + filter over the provenance projection's `MigNode`s, plus the per-row
// derivations the rows render — contributing-layer depths (the chips), delta
// summaries ("[1..1]→[0..0]", "maxLen 70→140", "+2 rules"), and the flat
// change list the Changes panel shows. No React, unit-tested in isolation.

import type { Constraint } from "@/core/types/types"
import type { MigNode, MigProjection, Projected } from "@/core/mig/projectMig"
import { FIELDS, type FieldKey } from "@/core/model/fields"
import { constraintPath } from "@/core/model/path"
import { treeFilterMatch } from "./treeFilterMatch"

/** Number of rows ↕ a PageUp/PageDown jumps. */
export const PAGE = 10

/**
 * Which layers' changes the "only changes" filter shows: every layer, or one
 * specific depth (the leaf depth = "my changes only").
 */
export type ChangesScope = "all" | number

/**
 * The "only changes" filter: which layers count, and — the override-state
 * query of spec §3.9 — which field. `field: null` is the plain change filter
 * (any registry field, any annotation, any constraint touch); naming a field
 * narrows it to "elements where *this* field is overridden", which is a state
 * no text query can find.
 */
export interface ChangesFilter {
  scope: ChangesScope
  field: FieldKey | null
}

// Flattened, in-order list of the currently visible tree nodes — drives the
// roving tabindex and arrow-key navigation (collapsed subtrees are omitted).
export type TreeRow = {
  path: string
  level: number
  parentPath: string | null
  hasChildren: boolean
  expanded: boolean
  /** Effective `maxOccurs:0` on this node or an ancestor — styled as excluded. */
  excluded: boolean
  /** Distinct chain depths that touched this row, ascending — the layer chips. */
  layerDepths: number[]
} & (
  | {
      kind: "element"
      node: MigNode
      /** Effective cardinality (own + inherited override over the base). */
      minOccurs: number
      maxOccurs: number | null
      /** Compact change summaries for the row's secondary text. */
      deltas: string[]
    }
  | {
      kind: "constraint"
      constraint: Constraint
      origin: ConstraintOrigin
      disabled: boolean
      /** This MIG re-enabled a rule an ancestor disabled (own `disabled: false`). */
      reEnabled: boolean
    }
)

/** Where a constraint shown in the tree comes from. */
export type ConstraintOrigin = "standard" | "own" | "inherited"

/** Whether the node is excluded in its own right — its effective `maxOccurs` is 0. */
export function isOwnExcluded(node: MigNode): boolean {
  return node.fields.maxOccurs?.effective === 0
}

/** Effective cardinality at a node — the projected value in force. */
export function effectiveOccurs(node: MigNode): {
  minOccurs: number
  maxOccurs: number | null
} {
  return {
    minOccurs: (node.fields.minOccurs?.effective as number | null) ?? 0,
    maxOccurs: (node.fields.maxOccurs?.effective as number | null) ?? null,
  }
}

/** Whether any of the projected values was touched at the scoped depth(s). */
function anyTouched(
  projecteds: Iterable<Projected<unknown> | undefined>,
  at: (depth: number) => boolean
): boolean {
  for (const p of projecteds) {
    if (p && p.stack.some((t) => at(t.layer.depth))) return true
  }
  return false
}

const scopePredicate = (scope: ChangesScope) =>
  scope === "all" ? () => true : (d: number) => d === scope

/** The projected values a changes filter looks at on an element. */
function scopedProjecteds(
  node: MigNode,
  field: FieldKey | null
): Iterable<Projected<unknown> | undefined> {
  // A field query asks about exactly that field; the unscoped filter asks
  // whether *anything* on the element moved, annotations included.
  return field === null
    ? [...Object.values(node.fields), ...Object.values(node.annotations)]
    : [node.fields[field]]
}

/**
 * Distinct chain depths (ascending) that touched an element's fields or
 * annotations. Constraint-only writes don't mark the element — the constraint
 * rows carry their own chips (v1's tint rule, kept).
 */
export function elementLayerDepths(node: MigNode): number[] {
  const depths = new Set<number>()
  for (const p of [
    ...Object.values(node.fields),
    ...Object.values(node.annotations),
  ]) {
    for (const t of p.stack) depths.add(t.layer.depth)
  }
  return [...depths].sort((a, b) => a - b)
}

/** Cardinality display, `[min..max]` with `*` for unbounded. */
export function cardinality(min: number, max: number | null): string {
  return `[${min}..${max ?? "*"}]`
}

// Terse per-facet labels for the row delta text; occurs is rendered as a
// combined cardinality delta and the long-form labels live in the registry.
const SHORT_LABELS: Partial<Record<FieldKey, string>> = {
  minLength: "minLen",
  maxLength: "maxLen",
  minInclusive: "min",
  maxInclusive: "max",
  totalDigits: "digits",
  fractionDigits: "fraction",
}

/**
 * Compact change summaries for an element row: a cardinality delta when occurs
 * changed, `label iso→effective` per changed facet, markers for long-form
 * fields (definition/pattern), count deltas for the list fields, an
 * `annotations` marker, and `+N rules` for chain-added constraints.
 */
export function elementDeltas(node: MigNode): string[] {
  const out: string[] = []

  const minP = node.fields.minOccurs
  const maxP = node.fields.maxOccurs
  if (minP?.state !== "iso" || maxP?.state !== "iso") {
    const isoMin = (minP?.iso as number | null) ?? 0
    const isoMax = (maxP?.iso as number | null) ?? null
    const eff = effectiveOccurs(node)
    out.push(
      `${cardinality(isoMin, isoMax)}→${cardinality(eff.minOccurs, eff.maxOccurs)}`
    )
  }

  for (const [key, p] of Object.entries(node.fields) as [
    FieldKey,
    Projected<unknown>,
  ][]) {
    if (p.state === "iso" || key === "minOccurs" || key === "maxOccurs")
      continue
    const spec = FIELDS[key]
    if (spec.kind === "number") {
      out.push(
        `${SHORT_LABELS[key] ?? spec.label} ${spec.render(p.iso as number | null)}→${spec.render(p.effective as number | null)}`
      )
    } else if (spec.kind === "stringList") {
      const count = (v: unknown) =>
        v === null ? "any" : String((v as string[]).length)
      const label = key === "allowedValues" ? "values" : "examples"
      out.push(`${label} ${count(p.iso)}→${count(p.effective)}`)
    } else {
      // Long-form text (definition/pattern): the delta is a marker, the value
      // lives in the detail panel and the blame popover.
      out.push(key)
    }
  }

  if (Object.values(node.annotations).some((p) => p.state !== "iso"))
    out.push("annotations")

  const added = node.constraints.filter((c) => c.declaredBy !== null).length
  if (added > 0) out.push(`+${added} ${added === 1 ? "rule" : "rules"}`)

  return out
}

/**
 * An element's constraints as shown in the tree — the projected ISO ∪ added
 * list. `origin` drives the read-only vs editable detail panel; `layerDepths`
 * are the chip depths (declaration + overlay touches).
 */
export function constraintsAt(
  node: MigNode,
  leafDepth: number
): {
  constraint: Constraint
  origin: ConstraintOrigin
  disabled: boolean
  /** This MIG explicitly switched a rule back on (own `disabled: false`) that an
   * ancestor had disabled — otherwise invisible behind the "own" chip. */
  reEnabled: boolean
  layerDepths: number[]
  /** Projected per-name annotations (effective values drive the text filter). */
  annotations: Record<string, Projected<string>>
}[] {
  return node.constraints.map((pc) => {
    const origin: ConstraintOrigin =
      pc.declaredBy === null
        ? "standard"
        : pc.declaredBy.depth === leafDepth
          ? "own"
          : "inherited"
    let constraint: Constraint
    if (pc.origin === "standard") {
      // The ISO constraint object verbatim (incl. isoExpression) — the detail
      // panel derives the overlay itself.
      constraint = node.element.constraints.find((c) => c.name === pc.name)!
    } else {
      // The declared rule minus `enabled` — that's the rule's own off switch
      // (already folded into `pc.disabled`), not a constraint field.
      const decl = pc.declaration!
      constraint = { name: pc.name, definition: decl.definition }
      if (decl.expression !== undefined) constraint.expression = decl.expression
      if (decl.annotations !== undefined)
        constraint.annotations = decl.annotations
    }
    const depths = new Set<number>()
    if (pc.declaredBy) depths.add(pc.declaredBy.depth)
    for (const p of [
      pc.definition,
      pc.expression,
      pc.disabled,
      ...Object.values(pc.annotations),
    ]) {
      for (const t of p.stack) depths.add(t.layer.depth)
    }
    return {
      constraint,
      origin,
      disabled: pc.disabled.effective === true,
      // An explicit own `disabled: false` is only ever stored to re-enable a
      // rule an ancestor turned off (the smart toggle clears, rather than
      // stores false, when the inherited baseline is already enabled).
      reEnabled: pc.disabled.stack.some(
        (t) => t.layer.depth === leafDepth && t.value === false
      ),
      layerDepths: [...depths].sort((a, b) => a - b),
      annotations: pc.annotations,
    }
  })
}

/**
 * Count what "Hide excluded" removes tree-wide: elements excluded in their own
 * right (effective `maxOccurs:0`) plus disabled constraints (the projection's
 * effective disable state — a declaration's off switch or an overlay).
 */
export function countExcluded(projection: MigProjection): number {
  let n = 0
  for (const node of projection.byPath.values()) {
    if (isOwnExcluded(node)) n++
    for (const pc of node.constraints) {
      if (pc.disabled.effective === true) n++
    }
  }
  return n
}

/**
 * A computed filter: `keep` is every path to render (matches + their
 * ancestors + matching constraints), `expand` is every ancestor to auto-open so
 * the matches are revealed. Built once per query in `buildFilter`.
 */
export type TreeFilter = { keep: Set<string>; expand: Set<string> }

/** True when any *effective* annotation value matches the (non-empty) query.
 * Lets the text filter find elements/constraints by the contents of their MIG
 * annotations, not just by name/tag. Cleared values (`null` in force) never
 * match. */
function annotationMatch(
  annotations: Record<string, Projected<string>>,
  q: string
): boolean {
  for (const p of Object.values(annotations)) {
    if (p.effective != null && treeFilterMatch(p.effective, q)) return true
  }
  return false
}

/**
 * Compute the kept/expanded paths for the active filters: a text query and/or
 * "changes only" scoped to a layer and optionally to a single field (`changes`
 * — see `ChangesFilter`; `null` disables the change filter). A node "matches"
 * when it satisfies every active
 * filter; an element is kept when it or any descendant matches, and ancestors
 * of a match are kept and auto-expanded so the match — and the structure
 * leading to it — stays visible. The text query matches an element's name/tag
 * or any of its annotation values, and a constraint's name or its *effective*
 * annotation values. `q` is the raw, trimmed filter text (empty = no text
 * filter); `treeFilterMatch` handles case folding and CamelHumps matching.
 */
export function buildFilter(
  root: MigNode,
  q: string,
  changes: ChangesFilter | null,
  leafDepth: number
): TreeFilter {
  const keep = new Set<string>()
  const expand = new Set<string>()
  const at = changes === null ? null : scopePredicate(changes.scope)
  const field = changes?.field ?? null
  const visit = (node: MigNode): boolean => {
    const el = node.element
    const textMatch =
      q === "" ||
      treeFilterMatch(el.name, q) ||
      treeFilterMatch(el.xmlTag, q) ||
      annotationMatch(node.annotations, q)
    const changeMatch =
      at === null || anyTouched(scopedProjecteds(node, field), at)
    const selfMatch = textMatch && changeMatch
    let descMatch = false
    for (const child of node.children) {
      if (visit(child)) descMatch = true
    }
    for (const con of constraintsAt(node, leafDepth)) {
      // A rule is not a registry field, so a field query never keeps one.
      const conChanged =
        at === null || (field === null && con.layerDepths.some((d) => at(d)))
      const conMatch =
        (q === "" ||
          treeFilterMatch(con.constraint.name, q) ||
          annotationMatch(con.annotations, q)) &&
        conChanged
      if (conMatch) {
        keep.add(constraintPath(node.path, con.constraint.name))
        descMatch = true
      }
    }
    if (selfMatch || descMatch) keep.add(node.path)
    if (descMatch) expand.add(node.path)
    return selfMatch || descMatch
  }
  visit(root)
  return { keep, expand }
}

/**
 * Walk the projected tree, emitting only nodes whose ancestors are all
 * expanded. When `filter` is set, prune to its `keep` set and force its
 * `expand` paths open (a node also stays open if the user expanded it). When
 * `hideExcluded` is set, drop `maxOccurs:0` elements (and their subtrees) and
 * disabled constraints entirely. Exclusion styling and cardinality come from
 * the projection's effective values; the chips from its touch stacks.
 */
export function flattenTree(
  root: MigNode,
  expanded: Set<string>,
  filter: TreeFilter | null,
  hideExcluded: boolean,
  leafDepth: number
): TreeRow[] {
  const out: TreeRow[] = []
  const walk = (node: MigNode, level: number, parentPath: string | null) => {
    const path = node.path
    if (filter && !filter.keep.has(path)) return
    const excluded = node.excluded.effective
    if (hideExcluded && excluded) return

    // Children are visible unless filtered out or (when hiding) excluded.
    const childEls = node.children.filter((c) => {
      if (filter && !filter.keep.has(c.path)) return false
      if (hideExcluded && isOwnExcluded(c)) return false
      return true
    })
    const cons = constraintsAt(node, leafDepth)
    const childCons = cons.filter((c) => {
      if (filter && !filter.keep.has(constraintPath(path, c.constraint.name)))
        return false
      // "Hide excluded" also drops disabled rules (a re-enabled rule reports
      // `disabled: false`, so it stays).
      if (hideExcluded && c.disabled) return false
      return true
    })
    const hasChildren = childEls.length > 0 || childCons.length > 0
    const isOpen = filter
      ? filter.expand.has(path) || expanded.has(path)
      : expanded.has(path)
    out.push({
      kind: "element",
      node,
      ...effectiveOccurs(node),
      deltas: elementDeltas(node),
      layerDepths: elementLayerDepths(node),
      path,
      level,
      parentPath,
      hasChildren,
      expanded: isOpen,
      excluded,
    })
    if (!hasChildren || !isOpen) return
    for (const child of childEls) {
      walk(child, level + 1, path)
    }
    for (const {
      constraint,
      origin,
      disabled,
      reEnabled,
      layerDepths,
    } of childCons) {
      out.push({
        kind: "constraint",
        constraint,
        origin,
        disabled,
        reEnabled,
        layerDepths,
        path: constraintPath(path, constraint.name),
        level: level + 1,
        parentPath: path,
        hasChildren: false,
        expanded: false,
        excluded,
      })
    }
  }
  walk(root, 0, null)
  return out
}

/** Collect every expandable path at or under `node` (for the `*` subtree-expand key). */
export function collectExpandable(node: MigNode, into: Set<string>): void {
  if (node.children.length > 0 || node.constraints.length > 0)
    into.add(node.path)
  for (const child of node.children) {
    collectExpandable(child, into)
  }
}

/**
 * One effective change of the MIG for the Changes panel: element · field ·
 * ISO → effective · contributing layer. `selectPath` is the tree node to jump
 * to (the constraint row for constraint entries, else the element).
 */
export interface ChangeEntry {
  path: string
  selectPath: string
  elementName: string
  field: string
  iso: string
  effective: string
  /** The chain depth whose touch is in force. */
  depth: number
}

/**
 * Every `state !== "iso"` entry across the projection, in document order
 * (fields in registry order, then annotations, then constraints). The Changes
 * panel groups these by element or by layer.
 */
export function collectChanges(projection: MigProjection): ChangeEntry[] {
  const out: ChangeEntry[] = []
  for (const node of projection.byPath.values()) {
    const base = { path: node.path, elementName: node.element.name }

    for (const [key, p] of Object.entries(node.fields) as [
      FieldKey,
      Projected<unknown>,
    ][]) {
      if (p.state === "iso" || p.source === null) continue
      const spec = FIELDS[key]
      out.push({
        ...base,
        selectPath: node.path,
        field: spec.label,
        iso: spec.render(p.iso as never),
        effective:
          p.state === "removed" ? "removed" : spec.render(p.effective as never),
        depth: p.source.depth,
      })
    }

    for (const [name, p] of Object.entries(node.annotations)) {
      if (p.state === "iso" || p.source === null) continue
      out.push({
        ...base,
        selectPath: node.path,
        field: name,
        iso: "none",
        effective: p.state === "removed" ? "removed" : (p.effective ?? "none"),
        depth: p.source.depth,
      })
    }

    for (const pc of node.constraints) {
      const conPath = constraintPath(node.path, pc.name)
      if (pc.declaredBy !== null) {
        out.push({
          ...base,
          selectPath: conPath,
          field: `rule ${pc.name}`,
          iso: "none",
          effective: "added",
          depth: pc.declaredBy.depth,
        })
      }
      const facets: [string, Projected<unknown>][] = [
        ["definition", pc.definition],
        ["expression", pc.expression],
      ]
      for (const [facet, p] of facets) {
        if (p.state === "iso" || p.source === null) continue
        // An added rule's own declaration isn't an overlay change on top of it.
        if (pc.declaredBy !== null && p.source.depth === pc.declaredBy.depth)
          continue
        out.push({
          ...base,
          selectPath: conPath,
          field: `${pc.name} · ${facet}`,
          iso: pc.declaredBy === null ? renderText(p.iso) : "—",
          effective:
            p.state === "removed" ? "removed" : renderText(p.effective),
          depth: p.source.depth,
        })
      }
      if (pc.disabled.state !== "iso" && pc.disabled.source !== null) {
        out.push({
          ...base,
          selectPath: conPath,
          field: `rule ${pc.name}`,
          iso: "enabled",
          effective: pc.disabled.effective === true ? "disabled" : "enabled",
          depth: pc.disabled.source.depth,
        })
      }
      for (const [name, p] of Object.entries(pc.annotations)) {
        if (p.state === "iso" || p.source === null) continue
        if (pc.declaredBy !== null && p.source.depth === pc.declaredBy.depth)
          continue
        out.push({
          ...base,
          selectPath: conPath,
          field: `${pc.name} · ${name}`,
          iso: renderText(p.iso),
          effective:
            p.state === "removed" ? "removed" : renderText(p.effective),
          depth: p.source.depth,
        })
      }
    }
  }
  return out
}

const renderText = (v: unknown) =>
  v === null || v === undefined || v === "" ? "none" : String(v)

/**
 * Element/constraint paths with any change, in document order — the `n`/`p`
 * jump-key ring. De-duplicated `selectPath`s from `collectChanges`.
 */
export function changedPaths(projection: MigProjection): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const e of collectChanges(projection)) {
    if (!seen.has(e.selectPath)) {
      seen.add(e.selectPath)
      out.push(e.selectPath)
    }
  }
  return out
}
