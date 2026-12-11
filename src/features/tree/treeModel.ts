// The pure view-model of the element tree (REFACTORING_PLAN Stage 3): flatten
// + filter over the provenance projection's `MigNode`s, plus the per-row
// derivations the rows render — contributing-layer depths (the chips) — and
// the flat change list the Changes panel shows. No React, unit-tested in
// isolation.
//
// Rows are elements only. An element's rules are not tree nodes: they are
// listed in the detail pane (`constraintsAt`), and the row just says how many
// there are and folds their layer touches into its own chips.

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
  /**
   * Distinct chain depths that touched this row, ascending — the layer chips.
   * Covers the element's fields and annotations *and* its rules, which have no
   * row of their own to carry them.
   */
  layerDepths: number[]
  node: MigNode
  /** Effective cardinality (own + inherited override over the base). */
  minOccurs: number
  maxOccurs: number | null
  /** How many rules the element carries (ISO ∪ added) — the row's rule marker. */
  constraintCount: number
}

/** Where a constraint shown in the detail pane comes from. */
export type ConstraintOrigin = "standard" | "own" | "inherited"

/** One of an element's rules as the detail pane lists it — see `constraintsAt`. */
export interface ConstraintEntry {
  /** The rule's node ref, `<elementPath>#<name>` — what a deep link selects. */
  path: string
  constraint: Constraint
  origin: ConstraintOrigin
  disabled: boolean
  /** This MIG explicitly switched a rule back on (own `disabled: false`) that an
   * ancestor had disabled — otherwise invisible behind the "own" chip. */
  reEnabled: boolean
  /** Chip depths: the declaring layer plus every overlay touch. */
  layerDepths: number[]
  /** Projected per-name annotations (effective values drive the text filter). */
  annotations: Record<string, Projected<string>>
}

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
 * annotations — the element in its own right, rules excluded (those report
 * their own depths through `constraintsAt`).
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

/**
 * The chips an element's tree row shows: the layers that touched the element
 * itself plus those that touched any of its rules. A rule has no row, so the
 * element's is the only place the tree can say a layer changed something here
 * — without this a rule-only edit would be invisible until the element is
 * selected, and the "only changes" filter would keep rows with no chip.
 */
export function rowLayerDepths(node: MigNode, leafDepth: number): number[] {
  const depths = new Set(elementLayerDepths(node))
  for (const con of constraintsAt(node, leafDepth)) {
    for (const d of con.layerDepths) depths.add(d)
  }
  return [...depths].sort((a, b) => a - b)
}

/** Cardinality display, `[min..max]` with `*` for unbounded. */
export function cardinality(min: number, max: number | null): string {
  return `[${min}..${max ?? "*"}]`
}

/**
 * An element's constraints as the detail pane lists them — the projected
 * ISO ∪ added list. `origin` drives the read-only vs editable detail panel;
 * `layerDepths` are the chip depths (declaration + overlay touches).
 */
export function constraintsAt(
  node: MigNode,
  leafDepth: number
): ConstraintEntry[] {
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
      path: constraintPath(node.path, pc.name),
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
 * right (effective `maxOccurs:0`). Disabled rules don't count — they aren't
 * tree rows, and the detail pane always lists them (struck through).
 */
export function countExcluded(projection: MigProjection): number {
  let n = 0
  for (const node of projection.byPath.values()) {
    if (isOwnExcluded(node)) n++
  }
  return n
}

/**
 * A computed filter: `keep` is every element path to render (matches + their
 * ancestors), `expand` is every ancestor to auto-open so the matches are
 * revealed. Built once per query in `buildFilter`.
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
 * annotation values. A matching rule keeps its *element* — the rule itself is
 * listed in the detail pane, not the tree. `q` is the raw, trimmed filter text
 * (empty = no text filter); `treeFilterMatch` handles case folding and
 * CamelHumps matching.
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
    // A rule that satisfies every active filter counts for its element. With
    // no filter narrowing anything a rule adds nothing the element didn't
    // already match on, so only look when one is active.
    const ruleMatch =
      (q !== "" || at !== null) &&
      constraintsAt(node, leafDepth).some(
        (con) =>
          (q === "" ||
            treeFilterMatch(con.constraint.name, q) ||
            annotationMatch(con.annotations, q)) &&
          // A rule is not a registry field, so a field query never matches one.
          (at === null || (field === null && con.layerDepths.some(at)))
      )
    const selfMatch = (textMatch && changeMatch) || ruleMatch
    let descMatch = false
    for (const child of node.children) {
      if (visit(child)) descMatch = true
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
 * `hideExcluded` is set, drop `maxOccurs:0` elements (and their subtrees)
 * entirely. Exclusion styling and cardinality come from the projection's
 * effective values; the chips from its touch stacks.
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
    const hasChildren = childEls.length > 0
    const isOpen = filter
      ? filter.expand.has(path) || expanded.has(path)
      : expanded.has(path)
    out.push({
      node,
      ...effectiveOccurs(node),
      layerDepths: rowLayerDepths(node, leafDepth),
      constraintCount: node.constraints.length,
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
  }
  walk(root, 0, null)
  return out
}

/** Collect every expandable path at or under `node` (for the `*` subtree-expand key). */
export function collectExpandable(node: MigNode, into: Set<string>): void {
  if (node.children.length > 0) into.add(node.path)
  for (const child of node.children) {
    collectExpandable(child, into)
  }
}

/**
 * One effective change of the MIG for the Changes panel: element · field ·
 * ISO → effective · contributing layer. `selectPath` is the node to jump to
 * (the rule's own ref for constraint entries, else the element).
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
