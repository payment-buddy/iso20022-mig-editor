// Structured paths into a message tree (REFACTORING_PLAN.md Stage 5).
//
// Everything that names a node — an `elementOverrides` key, a tree row, a
// `?path=` deep link, a diagnostic — was a slash-joined string that every
// walker rebuilt by concatenation, and constraint nodes borrowed the *same*
// namespace (`<element>/<ruleName>`), so a rule named like a sibling element
// was indistinguishable from it. Two types fix both halves:
//
//   - `ElementPath` — the ordered steps (tag + whether the step is an XML
//     attribute) alongside the canonical string. That string is unchanged from
//     v1 (`/` + the root tag, then `/` + each child tag) because it is the
//     on-disk override key — which is exactly why the attribute/element kind
//     has to ride along structurally rather than in the spelling.
//   - `ConstraintRef` — a rule *at* an element, in its own namespace
//     (`<element>#<name>`). `#` can't occur in an XML tag, so no element path
//     can spell a constraint ref, and `parseNodeRef` splits the two apart
//     without consulting the message.
//
// Paths are built once per message by a `PathIndex` and interned: a walker
// extends its parent's path instead of re-deriving it, repeated visits to the
// same path (the element graph is a shared DAG) return the same object, and
// `===` is path equality.

import { rootPath } from "@/core/erepository/elementPath"
import type { MessageElement } from "@/core/types/types"

/** One step of an `ElementPath` — a child's XML tag and what kind of node it is. */
export interface PathStep {
  readonly tag: string
  /**
   * XML attributes are addressed exactly like child elements in the canonical
   * string (the ISO form has no `@` marker), so the distinction only survives
   * here.
   */
  readonly isAttribute: boolean
}

/** A path from the message root to one element or attribute. */
export interface ElementPath {
  /** Root step first, this node's step last. */
  readonly steps: readonly PathStep[]
  /** The v1-identical `xmlPath`: the override key, the deep link, the row id. */
  readonly canonical: string
  /** The owning element's path; `null` at the root. */
  readonly parent: ElementPath | null
  /** The last step — the node this path names. */
  readonly leaf: PathStep
}

/**
 * One message's paths, interned. Seeded with the root; walkers call `child` to
 * descend, which is the single place a path string is ever built.
 */
export interface PathIndex {
  readonly root: ElementPath
  /** `parent` extended by `element` — the same object on every repeat visit. */
  child(parent: ElementPath, element: MessageElement): ElementPath
  /** A path this index has already built, or `undefined`. */
  lookup(canonical: string): ElementPath | undefined
}

/** Create a `PathIndex` seeded with `root`'s own path (`/${root.xmlTag}`). */
export function createPathIndex(root: MessageElement): PathIndex {
  const interned = new Map<string, ElementPath>()

  const step: PathStep = { tag: root.xmlTag, isAttribute: root.isAttribute }
  const rootEntry: ElementPath = {
    steps: [step],
    canonical: rootPath(root),
    parent: null,
    leaf: step,
  }
  interned.set(rootEntry.canonical, rootEntry)

  return {
    root: rootEntry,
    child(parent, element) {
      const canonical = `${parent.canonical}/${element.xmlTag}`
      const existing = interned.get(canonical)
      if (existing) return existing
      const leaf: PathStep = {
        tag: element.xmlTag,
        isAttribute: element.isAttribute,
      }
      const path: ElementPath = {
        steps: [...parent.steps, leaf],
        canonical,
        parent,
        leaf,
      }
      interned.set(canonical, path)
      return path
    },
    lookup: (canonical) => interned.get(canonical),
  }
}

/**
 * Separates a constraint's name from its element's path. Deliberately not `/`:
 * an XML tag can't contain `#`, so element paths and constraint refs live in
 * disjoint namespaces and neither can be mistaken for the other.
 */
export const CONSTRAINT_SEPARATOR = "#"

/** A rule at an element — the tree row, the deep link, the diagnostic target. */
export interface ConstraintRef {
  readonly element: ElementPath
  readonly name: string
  readonly canonical: string
}

/** The canonical string naming constraint `name` at the element path `path`. */
export function constraintPath(path: string, name: string): string {
  return path + CONSTRAINT_SEPARATOR + name
}

/** A `ConstraintRef` for `name` at `element`. */
export function constraintRef(
  element: ElementPath,
  name: string
): ConstraintRef {
  return {
    element,
    name,
    canonical: constraintPath(element.canonical, name),
  }
}

/** What a canonical string names: an element, or a constraint at one. */
export type NodeRef =
  | { kind: "element"; path: string }
  | { kind: "constraint"; path: string; name: string }

/**
 * Split a canonical string into what it names. Purely lexical — the separator
 * makes the two namespaces disjoint, so this never needs the message.
 */
export function parseNodeRef(ref: string): NodeRef {
  const i = ref.indexOf(CONSTRAINT_SEPARATOR)
  return i === -1
    ? { kind: "element", path: ref }
    : { kind: "constraint", path: ref.slice(0, i), name: ref.slice(i + 1) }
}
