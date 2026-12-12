// Message-instance validation. Walk a parsed message XML against a projection
// (the ISO message with a MIG chain applied), reporting cardinality /
// exclusion / code / length / pattern / inclusive-range / digit violations —
// plus constraint expressions — with their schema xmlPath (for tree
// navigation). Pure — the DOM parsing lives in a separate adapter
// (features/mig/parseMessageXml).
//
// It folds over `MigNode` like every other read-side consumer: the values in
// force and the constraints (ISO ∪ added, overlaid) are the projection's, not
// re-derived here. Validating against one layer of a chain means projecting
// the chain up to that layer and validating against that.

import { createLeafValidator } from "./fieldValidation"
import {
  evaluateExpression,
  parseExpression,
  type ExprNode,
  type ParseResult,
} from "./expression"
import { constraintPath } from "@/core/model/path"
import {
  effectiveOverrideAt,
  type MigNode,
  type MigProjection,
} from "./projectMig"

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

/**
 * The cardinality in force at a node. A removed minimum is 0; a removed
 * maximum is unbounded, which `null` already means.
 */
function occursOf(node: MigNode) {
  const { minOccurs, maxOccurs } = node.fields
  return {
    minOccurs: minOccurs
      ? ((minOccurs.effective as number | null) ?? 0)
      : node.element.minOccurs,
    maxOccurs: maxOccurs
      ? (maxOccurs.effective as number | null)
      : node.element.maxOccurs,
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
 * Scoped to a single run, and keyed by node: a projection's nodes are one per
 * schema path and are rebuilt with every edit.
 */
interface Compiled {
  leaf(node: MigNode): (value: string) => string[]
  rules(node: MigNode): CompiledRule[]
}

function createCompiled(): Compiled {
  const leaves = new Map<MigNode, (value: string) => string[]>()
  const rules = new Map<MigNode, CompiledRule[]>()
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
  // overlaid expression as well as MIG-added ones — the projection has already
  // applied any `constraintOverrides`. A disabled rule, one without an
  // expression, or one with a syntax error (surfaced in the editor) is left
  // out here.
  const compileRules = (node: MigNode): CompiledRule[] => {
    const out: CompiledRule[] = []
    for (const constraint of node.constraints) {
      const expression = constraint.expression.effective
      if (constraint.disabled.effective === true || !expression) continue
      const result = parse(expression)
      if (!result.ok) continue
      out.push({
        ast: result.ast,
        diagnostic: {
          kind: "constraint",
          // Point at the constraint node so navigation opens its detail panel.
          path: constraintPath(node.path, constraint.name),
          elementName: constraint.name,
          message:
            constraint.definition.effective?.trim() ||
            "This constraint is not satisfied.",
        },
      })
    }
    return out
  }

  return {
    // Everything a leaf value answers to — facets, allowed values, inclusive
    // range — lives in `fieldValidation.ts`, which the editor holds `examples`
    // to as well.
    leaf(node) {
      let validate = leaves.get(node)
      if (!validate) {
        validate = createLeafValidator(node.element, effectiveOverrideAt(node))
        leaves.set(node, validate)
      }
      return validate
    },
    rules(node) {
      let compiled = rules.get(node)
      if (!compiled) {
        compiled = compileRules(node)
        rules.set(node, compiled)
      }
      return compiled
    },
  }
}

/** What a walk carries unchanged from node to node. */
interface WalkContext {
  compiled: Compiled
  out: InstanceDiagnostic[]
}

/** Check the instance `node` against `schema`, the projected node it claims to be. */
function walk(schema: MigNode, node: InstanceNode, context: WalkContext) {
  const { compiled, out } = context
  const { element: el, path } = schema
  // Leaf value (simple types carry a value; complex containers don't).
  if (el.baseType !== null) {
    for (const message of compiled.leaf(schema)(node.text.trim())) {
      out.push({ path, elementName: el.name, message })
    }
  }

  // An indeterminate result (unsupported function, bad regex) is skipped.
  for (const rule of compiled.rules(schema)) {
    const result = evaluateExpression(rule.ast, node)
    if (result.ok && !result.value) out.push({ ...rule.diagnostic })
  }

  const elementTags = new Set<string>()
  for (const childSchema of schema.children) {
    const child = childSchema.element
    const childPath = childSchema.path
    const { minOccurs, maxOccurs } = occursOf(childSchema)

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
        for (const message of compiled.leaf(childSchema)(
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
      // That is all there is to say: the MIG has no opinion on the contents of
      // something it rules out, so they are not walked.
      continue
    }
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
    for (const inst of instances) walk(childSchema, inst, context)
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
 * Validate a parsed message instance against a projection: the ISO message
 * with every layer of the projection's chain applied (none, for plain standard
 * conformance). Returns violations in document order, each tagged with the
 * schema xmlPath of the offending element/attribute.
 */
export function validateMessageInstance(
  root: InstanceNode,
  projection: MigProjection
): InstanceDiagnostic[] {
  const out: InstanceDiagnostic[] = []
  const rootEl = projection.root.element
  if (root.localName !== rootEl.xmlTag) {
    out.push({
      path: projection.root.path,
      elementName: rootEl.name,
      message: `Root <${root.localName}> does not match the message root <${rootEl.xmlTag}>.`,
    })
    return out
  }
  walk(projection.root, root, { compiled: createCompiled(), out })
  return out
}
