// Evaluate a parsed constraint expression against a message instance.
//
// The expression is a boolean predicate (see `ast.ts`) whose paths are relative
// to the element the constraint is attached to — the "context node". We adopt a
// small, predictable subset of XPath semantics:
//
//   • A path evaluates to a node-set (the matched elements/attributes).
//   • In boolean context a node-set is true iff non-empty (existence).
//   • A comparison `A op B` is true iff some value of A and some value of B
//     satisfy `op` (XPath "general comparison"); `=`/`!=` compare numerically
//     when both atoms look numeric and neither is a quoted literal, else as
//     strings; `< <= > >=` are numeric.
//   • not / matches / count behave as their XPath namesakes.
//
// Anything the evaluator can't compute (an unsupported function, a bad regex)
// yields an indeterminate result rather than a thrown error, so a caller doing
// validation can simply skip the constraint instead of asserting a violation.

import type { ExprNode } from "./ast"

/**
 * Structural view of a parsed XML element — satisfied by `InstanceNode` from
 * `validateInstance`, so callers pass that directly without a circular import.
 */
export interface EvalNode {
  localName: string
  attributes: Record<string, string>
  text: string
  children: EvalNode[]
}

export type EvalResult =
  { ok: true; value: boolean } | { ok: false; reason: string }

/** Thrown internally when a sub-expression can't be evaluated; never escapes. */
class EvalError extends Error {}

/** A member of a node-set: its string value, plus the element when it is one. */
interface NodeRef {
  value: string
  element?: EvalNode
}

type Value =
  | { kind: "bool"; value: boolean }
  | { kind: "num"; value: number }
  | { kind: "str"; value: string }
  | { kind: "nodes"; nodes: NodeRef[] }

const isNumeric = (s: string) => s.trim() !== "" && Number.isFinite(Number(s))

/** XPath-style boolean coercion. */
function toBool(v: Value): boolean {
  switch (v.kind) {
    case "bool":
      return v.value
    case "num":
      return v.value !== 0 && !Number.isNaN(v.value)
    case "str":
      return v.value.length > 0
    case "nodes":
      return v.nodes.length > 0
  }
}

/**
 * One value taking part in a comparison. `quoted` marks a string literal: it
 * is text however it looks, so `'01'` never equals `1` (codes keep their
 * leading zeros).
 */
interface Atom {
  text: string
  quoted: boolean
}

/** The atoms a value contributes to a comparison. */
function atoms(v: Value): Atom[] {
  switch (v.kind) {
    case "nodes":
      return v.nodes.map((n) => ({ text: n.value, quoted: false }))
    case "num":
      return [{ text: String(v.value), quoted: false }]
    case "str":
      return [{ text: v.value, quoted: true }]
    case "bool":
      return [{ text: v.value ? "true" : "false", quoted: false }]
  }
}

/** The string value of a value (first node for a node-set, "" when empty). */
function toStr(v: Value): string {
  if (v.kind === "str") return v.value
  if (v.kind === "num") return String(v.value)
  if (v.kind === "bool") return v.value ? "true" : "false"
  return v.nodes[0]?.value ?? ""
}

function compareAtom(op: string, left: Atom, right: Atom): boolean {
  const a = left.text
  const b = right.text
  if (op === "=" || op === "!=") {
    const numeric =
      !left.quoted && !right.quoted && isNumeric(a) && isNumeric(b)
    const eq = numeric ? Number(a) === Number(b) : a === b
    return op === "=" ? eq : !eq
  }
  // Ordering is numeric; non-numeric atoms never satisfy it.
  if (!isNumeric(a) || !isNumeric(b)) return false
  const na = Number(a)
  const nb = Number(b)
  switch (op) {
    case "<":
      return na < nb
    case "<=":
      return na <= nb
    case ">":
      return na > nb
    case ">=":
      return na >= nb
  }
  return false
}

/** General comparison: true iff any left atom and right atom satisfy `op`. */
function compareValues(op: string, left: Value, right: Value): boolean {
  const ls = atoms(left)
  const rs = atoms(right)
  for (const a of ls) for (const b of rs) if (compareAtom(op, a, b)) return true
  return false
}

/** Resolve a location path to a node-set, relative to `context`. */
function evalPath(
  context: EvalNode,
  steps: { name: string; isAttribute: boolean }[]
): NodeRef[] {
  let current: EvalNode[] = [context]
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]
    if (step.isAttribute) {
      // Attributes are leaves; a step after one resolves to nothing.
      if (i < steps.length - 1) return []
      return current
        .filter((n) => step.name in n.attributes)
        .map((n) => ({ value: n.attributes[step.name] }))
    }
    current = current.flatMap((n) =>
      n.children.filter((c) => c.localName === step.name)
    )
  }
  return current.map((n) => ({ value: n.text.trim(), element: n }))
}

function evalNode(node: ExprNode, context: EvalNode): Value {
  switch (node.kind) {
    case "str":
      return { kind: "str", value: node.value }
    case "num":
      return { kind: "num", value: node.value }
    case "path":
      return { kind: "nodes", nodes: evalPath(context, node.steps) }
    case "binary": {
      const l = toBool(evalNode(node.left, context))
      // Short-circuit where it matches the operator's semantics.
      if (node.op === "or")
        return {
          kind: "bool",
          value: l || toBool(evalNode(node.right, context)),
        }
      return { kind: "bool", value: l && toBool(evalNode(node.right, context)) } // and
    }
    case "compare":
      return {
        kind: "bool",
        value: compareValues(
          node.op,
          evalNode(node.left, context),
          evalNode(node.right, context)
        ),
      }
    case "call":
      return evalCall(node.name, node.args, context)
  }
}

/**
 * `matches()` patterns written as a string literal — nearly all of them —
 * compiled once per AST node rather than once per evaluation. `null` records a
 * pattern that isn't a valid regular expression. Keyed weakly, so a discarded
 * AST takes its entry with it.
 */
const literalPatterns = new WeakMap<ExprNode, RegExp | null>()

function compilePattern(pattern: string): RegExp | null {
  try {
    return new RegExp(pattern)
  } catch {
    return null
  }
}

function patternOf(arg: ExprNode, context: EvalNode): RegExp | null {
  if (arg.kind !== "str") return compilePattern(toStr(evalNode(arg, context)))
  let re = literalPatterns.get(arg)
  if (re === undefined) {
    re = compilePattern(arg.value)
    literalPatterns.set(arg, re)
  }
  return re
}

function evalCall(name: string, args: ExprNode[], context: EvalNode): Value {
  switch (name) {
    case "not":
      return { kind: "bool", value: !toBool(evalNode(args[0], context)) }
    case "count": {
      const v = evalNode(args[0], context)
      if (v.kind !== "nodes") throw new EvalError("count() expects a node-set")
      return { kind: "num", value: v.nodes.length }
    }
    case "matches": {
      const input = toStr(evalNode(args[0], context))
      const re = patternOf(args[1], context)
      if (!re)
        throw new EvalError(
          "matches() pattern is not a valid regular expression"
        )
      return { kind: "bool", value: re.test(input) }
    }
    case "all-equal": {
      const v = evalNode(args[0], context)
      if (v.kind !== "nodes")
        throw new EvalError("all-equal() expects a node-set")
      const vals = v.nodes.map((n) => n.value)
      // Vacuously true for 0 or 1 nodes — "all occurrences are equal".
      return { kind: "bool", value: vals.every((x) => x === vals[0]) }
    }
    case "at-least-one":
    case "at-most-one":
    case "exactly-one": {
      // Count how many arguments hold (a path counts once when present, however
      // many times it occurs), then bound that tally.
      const held = args.reduce(
        (n, a) => n + (toBool(evalNode(a, context)) ? 1 : 0),
        0
      )
      const value =
        name === "at-least-one"
          ? held >= 1
          : name === "at-most-one"
            ? held <= 1
            : held === 1
      return { kind: "bool", value }
    }
    default:
      throw new EvalError(`Unsupported function "${name}"`)
  }
}

/**
 * Evaluate a constraint expression against a context node, returning its boolean
 * truth. `{ ok: false }` means the result is indeterminate (an unsupported
 * function or a bad regex) — the caller should skip rather than treat it as a
 * violation.
 */
export function evaluateExpression(
  ast: ExprNode,
  context: EvalNode
): EvalResult {
  try {
    return { ok: true, value: toBool(evalNode(ast, context)) }
  } catch (e) {
    if (e instanceof EvalError) return { ok: false, reason: e.message }
    throw e
  }
}
