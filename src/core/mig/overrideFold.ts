// Attributed override merge — the single home of the chain-merge semantics.
//
// `foldOverrides` walks a resolved parent chain (ancestor-first) once and
// records, per path and per field, **every layer that touched the field** and
// the value it wrote (`null` included — tri-state "remove" counts as set).
// Everything downstream derives from these stacks:
//   - `flattenFold` reproduces the classic effective-override map (the last
//     touch wins per scalar by key-presence — never `??`; annotations
//     accumulate per name; `additionalConstraints` union whole-entry by name,
//     the last declaration winning; `constraintOverrides` merge per field).
//   - `projectMig` (Stage 2) turns the same stacks into provenance-carrying
//     `Projected` values without a second merge pass.
//
// Fidelity note: only registry fields and the composite keys are folded. A
// corrupt store carrying unknown keys loses them here — the serializer and the
// import schema drop such keys anyway, so nothing observable changes.

import { FIELDS, type FieldKey, type FieldValue } from "@/core/model/fields"
import { getMigKey } from "@/core/mig/migKey"
import type {
  AdditionalConstraint,
  ConstraintOverride,
  ElementOverride,
  ElementOverrides,
  MessageImplementationGuide,
} from "@/core/types/types"

/** One MIG in a resolved chain; `depth` 1 = root ancestor … `layers.length` = leaf. */
export interface Layer {
  key: string
  name: string
  version: string
  depth: number
}

/** One layer's write to a field: the value it set, `null` meaning "remove". */
export interface FieldTouch<T> {
  layer: Layer
  value: T | null
}

/** Per-name fold of a `constraintOverrides` overlay across the chain. */
export interface ConstraintOverrideFold {
  /** Layers that carried the entry at all — an empty entry still materializes one. */
  touchedBy: Layer[]
  definition: FieldTouch<string>[]
  expression: FieldTouch<string>[]
  disabled: FieldTouch<boolean>[]
  /** Per annotation name; a stored `null` value is a real touch (clears). */
  annotations: Map<string, FieldTouch<string>[]>
}

/** One layer's whole `additionalConstraints` declaration (entries union whole-entry). */
export interface ConstraintDeclaration {
  layer: Layer
  constraint: AdditionalConstraint
}

/** Everything the chain wrote at one xmlPath, ancestor-first per stack. */
export interface PathFold {
  fields: Map<FieldKey, FieldTouch<FieldValue>[]>
  annotations: Map<string, FieldTouch<string>[]>
  added: Map<string, ConstraintDeclaration[]>
  overrides: Map<string, ConstraintOverrideFold>
}

/** Chain → layers, ancestor-first, `depth` starting at 1. */
export function layersOf(chain: MessageImplementationGuide[]): Layer[] {
  return chain.map((m, i) => ({
    key: getMigKey(m),
    name: m.name,
    version: m.version,
    depth: i + 1,
  }))
}

function pushTouch<K, T>(
  map: Map<K, FieldTouch<T>[]>,
  key: K,
  touch: FieldTouch<T>
) {
  const stack = map.get(key)
  if (stack) stack.push(touch)
  else map.set(key, [touch])
}

function overrideFoldAt(fold: PathFold, name: string): ConstraintOverrideFold {
  let co = fold.overrides.get(name)
  if (!co) {
    co = {
      touchedBy: [],
      definition: [],
      expression: [],
      disabled: [],
      annotations: new Map(),
    }
    fold.overrides.set(name, co)
  }
  return co
}

function foldLayer(fold: PathFold, layer: Layer, ov: ElementOverride): void {
  for (const key of Object.keys(ov) as (keyof ElementOverride)[]) {
    if (key === "annotations") {
      for (const [name, value] of Object.entries(ov.annotations ?? {}))
        pushTouch(fold.annotations, name, { layer, value })
      continue
    }
    if (key === "additionalConstraints") {
      for (const [name, constraint] of Object.entries(
        ov.additionalConstraints ?? {}
      )) {
        const stack = fold.added.get(name)
        if (stack) stack.push({ layer, constraint })
        else fold.added.set(name, [{ layer, constraint }])
      }
      continue
    }
    if (key === "constraintOverrides") {
      for (const [name, co] of Object.entries(ov.constraintOverrides ?? {})) {
        const entry = overrideFoldAt(fold, name)
        entry.touchedBy.push(layer)
        if ("definition" in co)
          entry.definition.push({ layer, value: co.definition ?? null })
        if ("expression" in co)
          entry.expression.push({ layer, value: co.expression ?? null })
        if ("disabled" in co)
          entry.disabled.push({ layer, value: co.disabled ?? null })
        for (const [ann, value] of Object.entries(co.annotations ?? {}))
          pushTouch(entry.annotations, ann, { layer, value })
      }
      continue
    }
    // Scalar registry field — key-presence is the touch, `null` preserved.
    if (key in FIELDS)
      pushTouch(fold.fields, key, { layer, value: ov[key] ?? null })
  }
}

/**
 * Fold a chain's element overrides (ancestor-first) into per-path, per-field
 * touch stacks. `layers` must be `layersOf(chain)`.
 */
export function foldOverrides(
  chain: MessageImplementationGuide[],
  layers: Layer[]
): Map<string, PathFold> {
  const out = new Map<string, PathFold>()
  chain.forEach((mig, i) => {
    const layer = layers[i]
    for (const [path, ov] of Object.entries(mig.elementOverrides)) {
      let fold = out.get(path)
      if (!fold) {
        fold = {
          fields: new Map(),
          annotations: new Map(),
          added: new Map(),
          overrides: new Map(),
        }
        out.set(path, fold)
      }
      foldLayer(fold, layer, ov)
    }
  })
  return out
}

const last = <T>(stack: T[]): T => stack[stack.length - 1]

/**
 * Flatten one constraint-override fold to the classic merged entry: scalars by
 * key-presence (last touch wins, `null`/`false` preserved), annotations
 * accumulated per name (`null` values kept — a real stored state).
 */
function flattenConstraintOverride(
  co: ConstraintOverrideFold
): ConstraintOverride {
  const out: ConstraintOverride = {}
  if (co.definition.length > 0) out.definition = last(co.definition).value
  if (co.expression.length > 0) out.expression = last(co.expression).value
  // A stored `disabled: null` is "not disabled"; the entry has no such state,
  // so the key stays absent rather than present-and-undefined.
  const disabled = co.disabled.length > 0 ? last(co.disabled).value : null
  if (disabled !== null) out.disabled = disabled
  if (co.annotations.size > 0) {
    const annotations: Record<string, string | null> = {}
    for (const [name, stack] of co.annotations)
      annotations[name] = last(stack).value
    out.annotations = annotations
  }
  return out
}

/**
 * Flatten a fold back to the effective override map — the exact semantics the
 * classic chain merge had: last touch wins per scalar, annotations accumulate,
 * `additionalConstraints` union whole-entry by name (the last declaration
 * wins, so a leaf redefinition drops an ancestor's `enabled: false` — the
 * long-standing v1 quirk, preserved on purpose), `constraintOverrides` merge
 * per field. Paths whose merge comes out empty are pruned.
 */
export function flattenFold(fold: Map<string, PathFold>): ElementOverrides {
  const out: ElementOverrides = {}
  for (const [path, pf] of fold) {
    const ov: ElementOverride = {}

    for (const [field, stack] of pf.fields) {
      ;(ov as Record<FieldKey, FieldValue>)[field] = last(stack).value
    }

    if (pf.annotations.size > 0) {
      const annotations: Record<string, string> = {}
      for (const [name, stack] of pf.annotations) {
        const value = last(stack).value
        if (value !== null) annotations[name] = value
      }
      if (Object.keys(annotations).length > 0) ov.annotations = annotations
    }

    if (pf.added.size > 0) {
      const added: Record<string, AdditionalConstraint> = {}
      for (const [name, declarations] of pf.added)
        added[name] = last(declarations).constraint
      ov.additionalConstraints = added
    }

    if (pf.overrides.size > 0) {
      const overrides: Record<string, ConstraintOverride> = {}
      for (const [name, co] of pf.overrides)
        overrides[name] = flattenConstraintOverride(co)
      ov.constraintOverrides = overrides
    }

    if (Object.keys(ov).length > 0) out[path] = ov
  }
  return out
}
