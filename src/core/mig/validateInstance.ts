// Message-instance validation. Walk a parsed
// message XML against the ISO message definition + the effective MIG, reporting
// cardinality / exclusion / code / length / pattern / inclusive-range / digit
// violations — plus MIG-added constraint expressions — with their schema xmlPath
// (for tree navigation). Pure — the DOM parsing lives in a separate adapter
// (features/mig/parseMessageXml).

import { createValueValidator } from "./fieldValidation"
import { resolveConstraints } from "./constraints"
import { evaluateExpression, parseExpression } from "./expression"
import { isExternalCodeSet } from "@/core/erepository/codeSet"
import {
  constraintPath,
  createPathIndex,
  type ElementPath,
  type PathIndex,
} from "@/core/model/path"
import type {
  ElementOverride,
  ElementOverrides,
  MessageDefinition,
  MessageElement,
} from "@/core/types/types"

/** A minimal, framework-agnostic view of a parsed XML element. */
export type InstanceNode = {
  /** Local element name (namespace prefix stripped). */
  localName: string
  /** Attribute values by local name (xmlns declarations excluded). */
  attributes: Record<string, string>
  /** Direct text content (for leaf elements). */
  text: string
  children: InstanceNode[]
}

export type InstanceDiagnostic = {
  /** Schema xmlPath of the element/attribute (a constraint node for `kind`
   *  "constraint") — used to navigate the tree. */
  path: string
  elementName: string
  message: string
  /** A MIG rule-expression violation, vs. an (absent) structural one. */
  kind?: "constraint"
}

/** Effective cardinality of `el` at a path, given its (merged) override. */
function effOccurs(override: ElementOverride | undefined, el: MessageElement) {
  return {
    minOccurs:
      override && "minOccurs" in override
        ? (override.minOccurs ?? 0)
        : el.minOccurs,
    maxOccurs:
      override && "maxOccurs" in override
        ? (override.maxOccurs ?? null)
        : el.maxOccurs,
  }
}

/** Validate one leaf value against the effective facets, returning all violations. */
function leafErrors(
  el: MessageElement,
  override: ElementOverride | undefined,
  value: string
): string[] {
  const errors: string[] = []

  // Length / pattern / digits via the shared validator.
  const facet = createValueValidator(el, override)(value)
  if (facet) errors.push(facet)

  // Allowed codes / values, tri-state as MIG_FORMAT.md §5 reads it: a **set**
  // list restricts the value to it; an explicit **`null`** drops the restriction
  // entirely — the removal is total, like every other field, so not even the ISO
  // code set survives it; **absent** falls through to the ISO code set.
  const declared =
    override !== undefined && "allowedValues" in override
      ? override.allowedValues
      : undefined
  const codes =
    declared !== undefined ? (declared ?? []) : el.codes.map((c) => c.codeName)
  // External code sets are open: the ISO snapshot isn't exhaustive, so a value
  // beyond it isn't a violation. A MIG that set its own list is still enforced,
  // so only waive the check against the ISO set.
  const openExternal = declared === undefined && isExternalCodeSet(el)
  if (codes.length > 0 && !openExternal && !codes.includes(value)) {
    errors.push(`"${value}" is not an allowed value.`)
  }

  // Inclusive range.
  const minIncl =
    override && "minInclusive" in override
      ? override.minInclusive
      : el.minInclusive
  const maxIncl =
    override && "maxInclusive" in override
      ? override.maxInclusive
      : el.maxInclusive
  if (minIncl != null || maxIncl != null) {
    const n = Number(value)
    if (Number.isFinite(n)) {
      if (minIncl != null && n < minIncl)
        errors.push(`${value} is below the minimum ${minIncl}.`)
      if (maxIncl != null && n > maxIncl)
        errors.push(`${value} is above the maximum ${maxIncl}.`)
    }
  }

  return errors
}

function walk(
  el: MessageElement,
  node: InstanceNode,
  ref: ElementPath,
  paths: PathIndex,
  overrides: ElementOverrides,
  out: InstanceDiagnostic[]
) {
  const path = ref.canonical
  // Leaf value (simple types carry a value; complex containers don't).
  if (el.baseType !== null) {
    for (const message of leafErrors(el, overrides[path], node.text.trim())) {
      out.push({ path, elementName: el.name, message })
    }
  }

  // Constraint expressions: a boolean predicate over this element, with paths
  // relative to it. Covers standard (ISO) and inherited rules carrying an
  // overlaid expression as well as MIG-added ones — `resolveConstraints` applies
  // any `constraintOverrides`. A syntax error (surfaced in the editor) or an
  // indeterminate result (unsupported function, bad regex) is skipped here.
  for (const { constraint, disabled } of resolveConstraints(
    el,
    overrides[path]
  )) {
    if (disabled || !constraint.expression) continue
    const parsed = parseExpression(constraint.expression)
    if (!parsed.ok) continue
    const result = evaluateExpression(parsed.ast, node)
    if (result.ok && !result.value) {
      const definition = constraint.definition.trim()
      out.push({
        kind: "constraint",
        // Point at the constraint node so navigation opens its detail panel.
        path: constraintPath(path, constraint.name),
        elementName: constraint.name,
        message: definition || "This constraint is not satisfied.",
      })
    }
  }

  const elementTags = new Set<string>()
  for (const child of el.elements) {
    const childRef = paths.child(ref, child)
    const childPath = childRef.canonical
    const override = overrides[childPath]
    const { minOccurs, maxOccurs } = effOccurs(override, child)

    if (child.isAttribute) {
      const present = child.xmlTag in node.attributes
      if (maxOccurs === 0 && present) {
        out.push({
          path: childPath,
          elementName: child.name,
          message: "Excluded by the MIG but present.",
        })
      } else if (!present && minOccurs >= 1) {
        out.push({
          path: childPath,
          elementName: child.name,
          message: "Required attribute is missing.",
        })
      } else if (present && child.baseType !== null) {
        for (const message of leafErrors(
          child,
          override,
          node.attributes[child.xmlTag]
        )) {
          out.push({ path: childPath, elementName: child.name, message })
        }
      }
      continue
    }

    elementTags.add(child.xmlTag)
    const instances = node.children.filter((c) => c.localName === child.xmlTag)
    const count = instances.length
    if (maxOccurs === 0) {
      if (count > 0) {
        out.push({
          path: childPath,
          elementName: child.name,
          message: `Excluded by the MIG but appears ${count} time(s).`,
        })
      }
    } else {
      // In a choice, exactly one branch is chosen, so the non-chosen branches
      // aren't "missing" — the choice rule below covers presence instead.
      if (!el.isChoice && count < minOccurs) {
        out.push({
          path: childPath,
          elementName: child.name,
          message: `Appears ${count} time(s); minimum is ${minOccurs}.`,
        })
      }
      if (maxOccurs !== null && count > maxOccurs) {
        out.push({
          path: childPath,
          elementName: child.name,
          message: `Appears ${count} time(s); maximum is ${maxOccurs}.`,
        })
      }
    }
    for (const inst of instances)
      walk(child, inst, childRef, paths, overrides, out)
  }

  // Choice (one-of): a present choice element must contain exactly one branch.
  if (el.isChoice) {
    const branches = el.elements.filter((c) => !c.isAttribute)
    const present = branches.filter((b) =>
      node.children.some((c) => c.localName === b.xmlTag)
    )
    if (present.length === 0) {
      out.push({
        path,
        elementName: el.name,
        message: `This choice requires one of: ${branches.map((b) => b.name).join(", ")}.`,
      })
    } else if (present.length > 1) {
      out.push({
        path,
        elementName: el.name,
        message: `Only one branch may be present, but found: ${present.map((b) => b.name).join(", ")}.`,
      })
    }
  }

  // Elements present in the instance that the message definition doesn't declare.
  for (const child of node.children) {
    if (!elementTags.has(child.localName)) {
      out.push({
        path,
        elementName: el.name,
        message: `Unexpected element <${child.localName}>.`,
      })
    }
  }
}

/**
 * Validate a parsed message instance against the ISO message and the effective
 * MIG overrides (own + inherited). Returns violations in document order, each
 * tagged with the schema xmlPath of the offending element/attribute.
 */
export function validateMessageInstance(
  root: InstanceNode,
  message: MessageDefinition,
  effectiveOverrides: ElementOverrides
): InstanceDiagnostic[] {
  const out: InstanceDiagnostic[] = []
  const rootEl = message.rootElement
  const paths = createPathIndex(rootEl)
  if (root.localName !== rootEl.xmlTag) {
    out.push({
      path: paths.root.canonical,
      elementName: rootEl.name,
      message: `Root <${root.localName}> does not match the message root <${rootEl.xmlTag}>.`,
    })
    return out
  }
  walk(rootEl, root, paths.root, paths, effectiveOverrides, out)
  return out
}
