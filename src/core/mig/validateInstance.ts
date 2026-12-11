// Message-instance validation. Walk a parsed
// message XML against the ISO message definition + the effective MIG, reporting
// cardinality / exclusion / code / length / pattern / inclusive-range / digit
// violations — plus MIG-added constraint expressions — with their schema xmlPath
// (for tree navigation). Pure — the DOM parsing lives in a separate adapter
// (features/mig/parseMessageXml).

import { createLeafValidator } from "./fieldValidation"
import { resolveConstraints } from "./constraints"
import {
  evaluateExpression,
  parseExpression,
  type ExprNode,
  type ParseResult,
} from "./expression"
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

/** A rule ready to evaluate: its parsed expression and the diagnostic it raises. */
interface CompiledRule {
  ast: ExprNode
  diagnostic: InstanceDiagnostic
}

/**
 * What one validation run has worked out about the *schema*, kept by schema
 * path. An instance repeats its schema — a payment file is one transaction
 * shape a thousand times over — so each path's leaf validator (facets, compiled
 * pattern, allowed values) and its rules (constraints resolved, expressions
 * parsed) are built on the first node that needs them and reused for the rest.
 *
 * Scoped to a single run: everything here depends on the overrides, and those
 * change with every edit.
 */
interface Compiled {
  leaf(el: MessageElement, path: string): (value: string) => string[]
  rules(el: MessageElement, path: string): CompiledRule[]
}

function createCompiled(overrides: ElementOverrides): Compiled {
  const leaves = new Map<string, (value: string) => string[]>()
  const rules = new Map<string, CompiledRule[]>()
  // By source text: a rule on a shared type recurs at every path using the type.
  const parsed = new Map<string, ParseResult>()

  const parse = (expression: string): ParseResult => {
    let result = parsed.get(expression)
    if (!result) {
      result = parseExpression(expression)
      parsed.set(expression, result)
    }
    return result
  }

  // Constraint expressions: a boolean predicate over the element, with paths
  // relative to it. Covers standard (ISO) and inherited rules carrying an
  // overlaid expression as well as MIG-added ones — `resolveConstraints` applies
  // any `constraintOverrides`. A disabled rule, one without an expression, or
  // one with a syntax error (surfaced in the editor) is left out here.
  const compileRules = (el: MessageElement, path: string): CompiledRule[] => {
    const out: CompiledRule[] = []
    for (const { constraint, disabled } of resolveConstraints(
      el,
      overrides[path]
    )) {
      if (disabled || !constraint.expression) continue
      const result = parse(constraint.expression)
      if (!result.ok) continue
      out.push({
        ast: result.ast,
        diagnostic: {
          kind: "constraint",
          // Point at the constraint node so navigation opens its detail panel.
          path: constraintPath(path, constraint.name),
          elementName: constraint.name,
          message:
            constraint.definition.trim() || "This constraint is not satisfied.",
        },
      })
    }
    return out
  }

  return {
    // Everything a leaf value answers to — facets, allowed values, inclusive
    // range — lives in `fieldValidation.ts`, which the editor holds `examples`
    // to as well.
    leaf(el, path) {
      let validate = leaves.get(path)
      if (!validate) {
        validate = createLeafValidator(el, overrides[path])
        leaves.set(path, validate)
      }
      return validate
    },
    rules(el, path) {
      let compiled = rules.get(path)
      if (!compiled) {
        compiled = compileRules(el, path)
        rules.set(path, compiled)
      }
      return compiled
    },
  }
}

/** What a walk carries unchanged from node to node. */
interface WalkContext {
  paths: PathIndex
  overrides: ElementOverrides
  compiled: Compiled
  out: InstanceDiagnostic[]
}

function walk(
  el: MessageElement,
  node: InstanceNode,
  ref: ElementPath,
  context: WalkContext
) {
  const { paths, overrides, compiled, out } = context
  const path = ref.canonical
  // Leaf value (simple types carry a value; complex containers don't).
  if (el.baseType !== null) {
    for (const message of compiled.leaf(el, path)(node.text.trim())) {
      out.push({ path, elementName: el.name, message })
    }
  }

  // An indeterminate result (unsupported function, bad regex) is skipped.
  for (const rule of compiled.rules(el, path)) {
    const result = evaluateExpression(rule.ast, node)
    if (result.ok && !result.value) out.push({ ...rule.diagnostic })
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
        for (const message of compiled.leaf(
          child,
          childPath
        )(node.attributes[child.xmlTag])) {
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
    for (const inst of instances) walk(child, inst, childRef, context)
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
  walk(rootEl, root, paths.root, {
    paths,
    overrides: effectiveOverrides,
    compiled: createCompiled(effectiveOverrides),
    out,
  })
  return out
}
