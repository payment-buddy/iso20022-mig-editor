// The provenance-carrying projection (REFACTORING_PLAN.md §1.2) — one
// computed view of "ISO message + MIG chain" that every consumer folds over,
// replacing the scattered effective-override reads. Computed once per edit
// (memoized by the editor), never stored; the stored MIG remains the minimal
// declared overrides.
//
// Provenance model: each field/annotation/constraint facet is a `Projected<T>`
// carrying the ISO baseline, the ancestor-first stack of layer touches, and
// the value in force (last touch wins — same key-presence semantics as the
// classic merge, `overrideFold.ts` being the shared fold). Both "effective
// including the leaf" and "baseline excluding the leaf" (detail-panel reset
// targets) derive from the one stack via `projectedBelow` — no second merge.
//
// Added constraints keep v1's whole-entry union: the declaration in force is
// the *last* declaring layer's entry (`declaredBy`); `constraintOverrides`
// overlays then apply on top, whatever their depth. The two disable flags
// normalize into one `disabled: Projected<boolean>` here: the declaration's
// `enabled: false` is the base, overlay `disabled` touches stack on it, and
// the value in force is their OR (an overlay `disabled: false` cannot
// re-enable a rule its own declaration switched off — v1 behavior,
// property-tested).

import {
  FIELD_SPECS,
  type FieldKey,
  type FieldValue,
} from "@/core/model/fields"
import { createPathIndex, type ElementPath } from "@/core/model/path"
import {
  foldOverrides,
  flattenFold,
  layersOf,
  type ConstraintDeclaration,
  type ConstraintOverrideFold,
  type FieldTouch,
  type Layer,
  type PathFold,
} from "./overrideFold"
import { byString } from "@/core/utils/compare"
import type {
  AdditionalConstraint,
  ElementOverride,
  ElementOverrides,
  MessageDefinition,
  MessageElement,
  MessageImplementationGuide,
  ParentRef,
} from "@/core/types/types"

export type { Layer } from "./overrideFold"

/** One projected value: ISO baseline, value in force, and who put it there. */
export interface Projected<T> {
  /** The ISO-standard baseline (`null` = the standard sets nothing). */
  iso: T | null
  /** The value in force: last touch, else `iso`. `null` under state "removed" = unconstrained. */
  effective: T | null
  state: "iso" | "set" | "removed"
  /** The layer whose touch is in force; `null` = untouched (ISO). */
  source: Layer | null
  /** Every layer that touched the field, ancestor-first — powers blame UI. */
  stack: FieldTouch<T>[]
}

/** A constraint at an element, ISO ∪ added, with overlays applied per facet. */
export interface ProjectedConstraint {
  name: string
  origin: "standard" | "additional"
  /**
   * For an added constraint, the layer whose declaration is in force (v1
   * whole-entry union — the last declaring layer). `null` for ISO rules.
   */
  declaredBy: Layer | null
  /** The raw declaration in force (origin "additional" only) — un-overlaid. */
  declaration?: AdditionalConstraint
  /**
   * Every layer that carries a `constraintOverrides` entry for this rule,
   * ancestor-first — an empty entry counts, it is still declared.
   */
  overlaidBy: Layer[]
  definition: Projected<string>
  expression: Projected<string>
  /** Normalized disable state (see header). `iso`/base carries the declaration's `enabled: false`. */
  disabled: Projected<boolean>
  annotations: Record<string, Projected<string>>
}

/** Exclusion in force at a node (effective `maxOccurs === 0`). */
export interface ProjectedExclusion {
  effective: boolean
  /** The layer that set the excluding `maxOccurs: 0`; `null` when ISO or not excluded. */
  source: Layer | null
  /** True when an ancestor element's exclusion covers this node. */
  viaAncestor: boolean
}

/** One element of the message with everything the chain did to it. */
export interface MigNode {
  /** Canonical xmlPath — `ref.canonical`, kept flat for map keys and overrides. */
  path: string
  /** The structured path (steps + kinds), interned per projection. */
  ref: ElementPath
  /** Document-order ordinal (serialization/diff order). */
  ordinal: number
  /** The ISO element (read-only; shared across paths — the graph is a DAG). */
  element: MessageElement
  children: MigNode[]
  /** Applicable registry fields (plus any field a layer touched anyway). */
  fields: Partial<Record<FieldKey, Projected<FieldValue>>>
  constraints: ProjectedConstraint[]
  excluded: ProjectedExclusion
  annotations: Record<string, Projected<string>>
}

export interface MigProjection {
  root: MigNode
  /** Path → node for every element in the message (orphan paths excluded). */
  byPath: Map<string, MigNode>
  /** Chain layers, ancestor-first; empty for the read-only explorer view. */
  layers: Layer[]
  /** `layers.length` — the leaf MIG's depth (0 with no layers). */
  leafDepth: number
  chain: MessageImplementationGuide[]
  /** A parent link that couldn't be resolved (chain stops below it). */
  missingParent?: ParentRef | undefined
  /** Union of the chain's declared annotation-name lists, ancestor-first. */
  elementAnnotationNames: string[]
  constraintAnnotationNames: string[]
  /** Override paths that don't exist in this message version (document order n/a; sorted). */
  orphans: ProjectedOrphan[]
}

/**
 * What the chain declares at a path this message version doesn't have. There
 * is no element, so no node and no ISO baseline — only the chain's own words.
 */
export interface ProjectedOrphan {
  path: string
  /** The chain's overrides at the path, merged (the classic effective shape). */
  override: ElementOverride
  /**
   * Per added rule: the layer whose declaration is in force, then every layer
   * that overlays the rule.
   */
  constraintLayers: Record<string, Layer[]>
}

/**
 * The fold each projection was built from, for the helpers below that need a
 * prefix of the chain. Kept off the projection itself: consumers read nodes,
 * never touch stacks by path.
 */
const folds = new WeakMap<MigProjection, Map<string, PathFold>>()

function project<T>(
  iso: T | null,
  stack: FieldTouch<T>[] | undefined
): Projected<T> {
  if (!stack || stack.length === 0)
    return { iso, effective: iso, state: "iso", source: null, stack: [] }
  const top = stack[stack.length - 1]
  return {
    iso,
    effective: top.value,
    state: top.value === null ? "removed" : "set",
    source: top.layer,
    stack,
  }
}

function projectConstraints(
  element: MessageElement,
  fold: PathFold | undefined
): ProjectedConstraint[] {
  const out: ProjectedConstraint[] = []

  for (const c of element.constraints) {
    const overlay = fold?.overrides.get(c.name)
    out.push({
      name: c.name,
      origin: "standard",
      declaredBy: null,
      overlaidBy: overlay?.touchedBy ?? [],
      definition: project(c.definition, overlay?.definition),
      expression: project(c.expression ?? null, overlay?.expression),
      disabled: project<boolean>(false, overlay?.disabled),
      annotations: projectAnnotationOverlay(c.annotations ?? {}, overlay),
    })
  }

  for (const [name, declarations] of fold?.added ?? []) {
    const overlay = fold?.overrides.get(name)
    out.push(projectAddedConstraint(name, declarations, overlay))
  }

  return out
}

/**
 * Project one MIG-added constraint. Declarations are layer touches like any
 * other write — a redeclaration (v1 whole-entry union) shows up in the stack
 * as the later touch, and every facet of the entry it replaces reads as
 * dropped (an absent expression/annotation projects a `null` touch at the
 * redeclaring layer). `constraintOverrides` overlays stack after the
 * declarations because they apply *on top of* the entry in force, whatever
 * their depth. `iso` is always `null` — an added rule has no ISO baseline.
 */
function projectAddedConstraint(
  name: string,
  declarations: ConstraintDeclaration[],
  overlay: ConstraintOverrideFold | undefined
): ProjectedConstraint {
  const winning = declarations[declarations.length - 1]

  const definition = project<string>(null, [
    ...declarations.map((d) => ({
      layer: d.layer,
      value: d.constraint.definition ?? null,
    })),
    ...(overlay?.definition ?? []),
  ])
  const expression = project<string>(null, [
    ...declarations.map((d) => ({
      layer: d.layer,
      value: d.constraint.expression ?? null,
    })),
    ...(overlay?.expression ?? []),
  ])

  // Disabled is the one facet that is NOT last-touch-wins: v1 ORs the winning
  // declaration's own off-switch with the overlay (`enabled: false` cannot be
  // re-enabled by an overlay `disabled: false`). The stack still records both
  // sides for blame; effective/source/state are derived together so the
  // attribution matches the value in force.
  const declOffTouches = declarations
    .filter((d) => d.constraint.enabled === false)
    .map((d) => ({ layer: d.layer, value: true }))
  const overlayDisabled = overlay?.disabled ?? []
  const lastOverlay = overlayDisabled[overlayDisabled.length - 1]
  const winningOff = winning.constraint.enabled === false
  const disabled: Projected<boolean> = winningOff
    ? {
        iso: null,
        effective: true,
        state: "set",
        source: winning.layer,
        stack: [...declOffTouches, ...overlayDisabled],
      }
    : {
        iso: null,
        effective: lastOverlay ? lastOverlay.value === true : false,
        state: lastOverlay ? "set" : "iso",
        source: lastOverlay?.layer ?? null,
        stack: [...declOffTouches, ...overlayDisabled],
      }

  // Annotations: per name, each declaration that carries the name is a touch;
  // a redeclaration that drops a previously-declared name records the drop as
  // a `null` touch at the redeclaring layer. Overlay touches apply after.
  const names = new Set<string>()
  for (const d of declarations)
    for (const n of Object.keys(d.constraint.annotations ?? {})) names.add(n)
  for (const n of overlay?.annotations.keys() ?? []) names.add(n)
  const annotations: Record<string, Projected<string>> = {}
  for (const n of names) {
    const declTouches: FieldTouch<string>[] = []
    for (const d of declarations) {
      const value = d.constraint.annotations?.[n]
      if (value !== undefined) declTouches.push({ layer: d.layer, value })
      else if (declTouches.length > 0 && d === winning)
        declTouches.push({ layer: d.layer, value: null })
    }
    annotations[n] = project<string>(null, [
      ...declTouches,
      ...(overlay?.annotations.get(n) ?? []),
    ])
  }

  return {
    name,
    origin: "additional",
    declaredBy: winning.layer,
    declaration: winning.constraint,
    overlaidBy: overlay?.touchedBy ?? [],
    definition,
    expression,
    disabled,
    annotations,
  }
}

/** Base constraint annotations (ISO's, or the added declaration's) + overlay stacks. */
function projectAnnotationOverlay(
  base: Record<string, string | null>,
  overlay: ConstraintOverrideFold | undefined
): Record<string, Projected<string>> {
  const out: Record<string, Projected<string>> = {}
  for (const [name, value] of Object.entries(base))
    out[name] = project(value, overlay?.annotations.get(name))
  for (const [name, stack] of overlay?.annotations ?? []) {
    if (!(name in out)) out[name] = project<string>(null, stack)
  }
  return out
}

/** Union a per-MIG name list across the chain, ancestor-first, de-duplicated. */
function unionNames(
  chain: MessageImplementationGuide[],
  pick: (m: MessageImplementationGuide) => string[] | undefined
): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const m of chain) {
    for (const name of pick(m) ?? []) {
      if (!seen.has(name)) {
        seen.add(name)
        out.push(name)
      }
    }
  }
  return out
}

/**
 * Project a message and a resolved chain (ancestor-first, e.g. from
 * `resolveParentChain`) into the provenance tree. An empty chain projects the
 * plain ISO message (the read-only explorer view).
 */
export function projectMig(
  message: MessageDefinition,
  chain: MessageImplementationGuide[],
  missingParent?: ParentRef | undefined
): MigProjection {
  const layers = layersOf(chain)
  const fold = foldOverrides(chain, layers)
  const byPath = new Map<string, MigNode>()
  // Paths are extended from the parent's, never rebuilt from the root.
  const paths = createPathIndex(message.rootElement)
  // The element graph is a shared DAG (type re-entry): the same element object
  // may appear under many paths (each gets its own node), but it can never sit
  // on the *current* walk stack twice — that would be a cycle. Guard and cut.
  const onStack = new Set<MessageElement>()
  let ordinal = 0

  const walk = (
    element: MessageElement,
    ref: ElementPath,
    ancestorExcluded: boolean
  ): MigNode => {
    const path = ref.canonical
    const pf = fold.get(path)

    const fields: Partial<Record<FieldKey, Projected<FieldValue>>> = {}
    for (const spec of FIELD_SPECS) {
      const stack = pf?.fields.get(spec.key)
      if (stack || spec.appliesTo(element))
        fields[spec.key] = project(spec.isoBaseline(element), stack)
    }

    const annotations: Record<string, Projected<string>> = {}
    for (const [name, stack] of pf?.annotations ?? [])
      annotations[name] = project<string>(null, stack)

    const max = fields.maxOccurs
    const excludedHere = max !== undefined && max.effective === 0
    const excluded: ProjectedExclusion = {
      effective: ancestorExcluded || excludedHere,
      source: excludedHere ? (max?.source ?? null) : null,
      viaAncestor: ancestorExcluded,
    }

    const node: MigNode = {
      path,
      ref,
      ordinal: ordinal++,
      element,
      children: [],
      fields,
      constraints: projectConstraints(element, pf),
      excluded,
      annotations,
    }
    byPath.set(path, node)

    onStack.add(element)
    for (const child of element.elements) {
      if (onStack.has(child)) {
        console.warn(
          `projectMig: cyclic element re-entry at ${path}/${child.xmlTag} — subtree cut`
        )
        continue
      }
      node.children.push(
        walk(child, paths.child(ref, child), excluded.effective)
      )
    }
    onStack.delete(element)
    return node
  }

  const root = walk(message.rootElement, paths.root, false)

  const orphanFold = new Map<string, PathFold>()
  for (const path of [...fold.keys()].sort(byString)) {
    if (!byPath.has(path)) orphanFold.set(path, fold.get(path)!)
  }
  const orphanOverrides = flattenFold(orphanFold)
  const orphans: ProjectedOrphan[] = []
  for (const [path, pf] of orphanFold) {
    const constraintLayers: Record<string, Layer[]> = {}
    for (const [name, declarations] of pf.added)
      constraintLayers[name] = [
        declarations[declarations.length - 1].layer,
        ...(pf.overrides.get(name)?.touchedBy ?? []),
      ]
    orphans.push({
      path,
      // A path whose merge comes out empty still is an orphan path.
      override: orphanOverrides[path] ?? {},
      constraintLayers,
    })
  }

  const projection: MigProjection = {
    root,
    byPath,
    layers,
    leafDepth: layers.length,
    chain,
    missingParent,
    elementAnnotationNames: unionNames(chain, (m) => m.elementAnnotationNames),
    constraintAnnotationNames: unionNames(
      chain,
      (m) => m.constraintAnnotationNames
    ),
    orphans,
  }
  folds.set(projection, fold)
  return projection
}

/**
 * The value in force considering only layers *below* `depth` (exclusive) —
 * e.g. `projectedBelow(p, projection.leafDepth)` is the detail panel's
 * baseline: what the field would return to if the leaf's touch were cleared.
 */
export function projectedBelow<T>(
  p: Projected<T>,
  depth: number
): { value: T | null; state: "iso" | "set" | "removed"; source: Layer | null } {
  for (let i = p.stack.length - 1; i >= 0; i--) {
    const touch = p.stack[i]
    if (touch.layer.depth < depth)
      return {
        value: touch.value,
        state: touch.value === null ? "removed" : "set",
        source: touch.layer,
      }
  }
  return { value: p.iso, state: "iso", source: null }
}

/**
 * The whole chain's scalar fields at one node, in the classic `ElementOverride`
 * shape: every field some layer touched, at the value in force — key-presence
 * preserved, so an effective `null` still reads as "removed". Composites
 * (annotations, constraints) stay on the node itself.
 *
 * This is what the value validators (`core/mig/fieldValidation.ts`) read, so
 * both the editor's per-field checks and the consistency validator derive it
 * from the projection rather than re-merging the chain themselves.
 */
export function effectiveOverrideAt(node: MigNode): ElementOverride {
  const out: Record<string, FieldValue> = {}
  for (const [field, p] of Object.entries(node.fields)) {
    if (p.state !== "iso") out[field] = p.effective
  }
  return out as ElementOverride
}

/** Whether the layer at `depth` touched this field (key-presence, `null` counts). */
export function touchedAt<T>(p: Projected<T>, depth: number): boolean {
  return p.stack.some((t) => t.layer.depth === depth)
}

/**
 * Flatten the layers *below* `depth` (exclusive) into the classic effective
 * override map. `projection.leafDepth` gives the "inherited" view (the chain
 * without the leaf MIG); anything above it gives the whole chain — which is
 * what per-layer instance validation asks for, one layer at a time.
 */
export function flattenOverridesBelow(
  projection: MigProjection,
  depth: number
): ElementOverrides {
  const filtered = new Map<string, PathFold>()
  const below = <T>(stack: FieldTouch<T>[]) =>
    stack.filter((t) => t.layer.depth < depth)
  for (const [path, pf] of folds.get(projection) ?? []) {
    const fields = new Map<FieldKey, FieldTouch<FieldValue>[]>()
    for (const [k, stack] of pf.fields) {
      const s = below(stack)
      if (s.length > 0) fields.set(k, s)
    }
    const annotations = new Map<string, FieldTouch<string>[]>()
    for (const [k, stack] of pf.annotations) {
      const s = below(stack)
      if (s.length > 0) annotations.set(k, s)
    }
    const added = new Map<string, ConstraintDeclaration[]>()
    for (const [k, declarations] of pf.added) {
      const s = declarations.filter((d) => d.layer.depth < depth)
      if (s.length > 0) added.set(k, s)
    }
    const overrides = new Map<string, ConstraintOverrideFold>()
    for (const [k, co] of pf.overrides) {
      const touchedBy = co.touchedBy.filter((l) => l.depth < depth)
      if (touchedBy.length === 0) continue
      const filteredAnnotations = new Map<string, FieldTouch<string>[]>()
      for (const [ann, stack] of co.annotations) {
        const s = below(stack)
        if (s.length > 0) filteredAnnotations.set(ann, s)
      }
      overrides.set(k, {
        touchedBy,
        definition: below(co.definition),
        expression: below(co.expression),
        disabled: below(co.disabled),
        annotations: filteredAnnotations,
      })
    }
    if (
      fields.size > 0 ||
      annotations.size > 0 ||
      added.size > 0 ||
      overrides.size > 0
    )
      filtered.set(path, { fields, annotations, added, overrides })
  }
  return flattenFold(filtered)
}
