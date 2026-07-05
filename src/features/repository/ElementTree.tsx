import {
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type Ref,
} from "react"
import {
  CaretRightIcon,
  CheckIcon,
  MagnifyingGlassIcon,
} from "@phosphor-icons/react"
import type { Constraint, MessageElement } from "@/core/types/types"
import type { MigNode, MigProjection, Projected } from "@/core/mig/projectMig"
import { cn } from "@/lib/utils"
import { ProvenanceMarker } from "@/components/ProvenanceMarker"
import { treeFilterMatch } from "@/features/tree/treeFilterMatch"

/** Number of rows ↕ a PageUp/PageDown jumps. */
const PAGE = 10

// Flattened, in-order list of the currently visible tree nodes — drives the
// roving tabindex and arrow-key navigation (collapsed subtrees are omitted).
type FlatNode = {
  path: string
  level: number
  parentPath: string | null
  hasChildren: boolean
  expanded: boolean
  /** Effective `maxOccurs:0` on this node or an ancestor — styled as excluded. */
  excluded: boolean
} & (
  | {
      kind: "element"
      element: MessageElement
      /** Effective cardinality (own + inherited override over the base). */
      minOccurs: number
      maxOccurs: number | null
      /** Whether this MIG (`own`) or a parent (`inherited`) overrides this path. */
      overrideOrigin: OverrideOrigin
    }
  | {
      kind: "constraint"
      constraint: Constraint
      origin: ConstraintOrigin
      disabled: boolean
      /** This MIG re-enabled a rule an ancestor disabled (own `disabled: false`). */
      reEnabled: boolean
      /** Provenance tint for the constraint node (independent of the element). */
      overrideOrigin: OverrideOrigin
    }
)

/** Where an element's override comes from, for tree colouring. */
type OverrideOrigin = "own" | "inherited" | null

/** The focused/selected node, handed to the detail-panel renderer (selection follows focus). */
export type SelectedNode =
  | { kind: "element"; element: MessageElement; path: string }
  | {
      kind: "constraint"
      constraint: Constraint
      path: string
      /** xmlPath of the owning element. */
      parentPath: string
      /** Standard (ISO), this MIG's own, or an inherited (parent-MIG) constraint. */
      origin: ConstraintOrigin
    }

/** Imperative tree actions handed to the detail-panel renderer. */
export type TreeActions = {
  /**
   * Focus and select the node at `path`. If it isn't rendered yet (e.g. a
   * constraint the detail panel just added to the MIG), focus lands on it once
   * it next appears.
   */
  select: (path: string) => void
}

/** Imperative handle for selecting a node from outside the tree (e.g. diagnostics). */
export type ElementTreeHandle = TreeActions

/** Whether the node is excluded in its own right — its effective `maxOccurs` is 0. */
function isOwnExcluded(node: MigNode): boolean {
  return node.fields.maxOccurs?.effective === 0
}

/** Effective cardinality at a node — the projected value in force. */
function effectiveOccurs(node: MigNode): {
  minOccurs: number
  maxOccurs: number | null
} {
  return {
    minOccurs: (node.fields.minOccurs?.effective as number | null) ?? 0,
    maxOccurs: (node.fields.maxOccurs?.effective as number | null) ?? null,
  }
}

/** Where a constraint shown in the tree comes from. */
export type ConstraintOrigin = "standard" | "own" | "inherited"

/** Whether any of the projected values was touched at (or, with 0, below) `depth`. */
function anyTouched(
  projecteds: Iterable<Projected<unknown> | undefined>,
  at: (depth: number) => boolean
): boolean {
  for (const p of projecteds) {
    if (p && p.stack.some((t) => at(t.layer.depth))) return true
  }
  return false
}

/**
 * Element colour provenance: `own` when the leaf MIG touches an element field
 * (definition/cardinality/facets/annotations — constraint-only writes don't
 * tint the element), `inherited` when only an ancestor does.
 */
function elementOverrideOrigin(node: MigNode, leafDepth: number): OverrideOrigin {
  const fields = [
    ...Object.values(node.fields),
    ...Object.values(node.annotations),
  ]
  if (anyTouched(fields, (d) => d === leafDepth)) return "own"
  if (anyTouched(fields, () => true)) return "inherited"
  return null
}

/**
 * An element's constraints as shown in the tree — the projected ISO ∪ added
 * list. `origin` drives the read-only vs editable detail panel; `colour` is the
 * provenance tint — `own` when this MIG adds or overlays the rule, `inherited`
 * when only a parent does, `null` for an untouched ISO rule.
 */
function constraintsAt(
  node: MigNode,
  leafDepth: number
): {
  constraint: Constraint
  origin: ConstraintOrigin
  disabled: boolean
  /** This MIG explicitly switched a rule back on (own `disabled: false`) that an
   * ancestor had disabled — otherwise invisible behind the "own" tint. */
  reEnabled: boolean
  colour: OverrideOrigin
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
    const facets = [
      pc.definition,
      pc.expression,
      pc.disabled,
      ...Object.values(pc.annotations),
    ]
    const colour: OverrideOrigin =
      origin === "own" || anyTouched(facets, (d) => d === leafDepth)
        ? "own"
        : origin === "inherited" || anyTouched(facets, () => true)
          ? "inherited"
          : null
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
      colour,
      annotations: pc.annotations,
    }
  })
}

/**
 * Count what "Hide excluded" removes tree-wide: elements excluded in their own
 * right (effective `maxOccurs:0`) plus disabled constraints (the projection's
 * effective disable state — a declaration's off switch or an overlay).
 */
function countExcluded(projection: MigProjection): number {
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
type TreeFilter = { keep: Set<string>; expand: Set<string> }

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
 * "changes only" (elements/constraints the MIG overrides — own or inherited). A
 * node "matches" when it satisfies every active filter; an element is kept when
 * it or any descendant matches, and ancestors of a match are kept and
 * auto-expanded so the match — and the structure leading to it — stays visible.
 * The text query matches an element's name/tag or any of its annotation values,
 * and a constraint's name or its *effective* annotation values (base overlaid by
 * the `constraintOverrides` entry, so a child sees what it actually shows).
 * `q` is the raw, trimmed filter text (empty = no text filter); `treeFilterMatch`
 * handles case folding and CamelHumps matching.
 */
function buildFilter(
  root: MigNode,
  q: string,
  changesOnly: boolean,
  leafDepth: number
): TreeFilter {
  const keep = new Set<string>()
  const expand = new Set<string>()
  const visit = (node: MigNode): boolean => {
    const el = node.element
    const textMatch =
      q === "" ||
      treeFilterMatch(el.name, q) ||
      treeFilterMatch(el.xmlTag, q) ||
      annotationMatch(node.annotations, q)
    const changeMatch =
      !changesOnly || elementOverrideOrigin(node, leafDepth) !== null
    const selfMatch = textMatch && changeMatch
    let descMatch = false
    for (const child of node.children) {
      if (visit(child)) descMatch = true
    }
    for (const { constraint, annotations, colour } of constraintsAt(
      node,
      leafDepth
    )) {
      const conMatch =
        (q === "" ||
          treeFilterMatch(constraint.name, q) ||
          annotationMatch(annotations, q)) &&
        (!changesOnly || colour !== null)
      if (conMatch) {
        keep.add(`${node.path}/${constraint.name}`)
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
 * the projection's effective values; provenance tints from its touch stacks.
 */
function flattenTree(
  root: MigNode,
  expanded: Set<string>,
  filter: TreeFilter | null,
  hideExcluded: boolean,
  leafDepth: number
): FlatNode[] {
  const out: FlatNode[] = []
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
      if (filter && !filter.keep.has(`${path}/${c.constraint.name}`))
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
      element: node.element,
      ...effectiveOccurs(node),
      path,
      level,
      parentPath,
      hasChildren,
      expanded: isOpen,
      excluded,
      // Coloured only for element-field overrides (constraint-only entries don't
      // tint the element); own override wins over an inherited one.
      overrideOrigin: elementOverrideOrigin(node, leafDepth),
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
      colour,
    } of childCons) {
      out.push({
        kind: "constraint",
        constraint,
        origin,
        disabled,
        reEnabled,
        overrideOrigin: colour,
        path: `${path}/${constraint.name}`,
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
function collectExpandable(node: MigNode, into: Set<string>): void {
  if (node.children.length > 0 || node.constraints.length > 0)
    into.add(node.path)
  for (const child of node.children) {
    collectExpandable(child, into)
  }
}

function toSelected(node: FlatNode): SelectedNode {
  return node.kind === "constraint"
    ? {
        kind: "constraint",
        constraint: node.constraint,
        path: node.path,
        parentPath: node.parentPath ?? "",
        origin: node.origin,
      }
    : { kind: "element", element: node.element, path: node.path }
}

/**
 * Keyboard-first element tree: roving-tabindex ARIA
 * `tree` with a filter box, Show-XML-tags and Hide-excluded toggles, and a
 * detail pane wired to selection-follows-focus via `renderDetail`. Shared by the
 * read-only Message Explorer (a zero-layer projection) and the MIG Editor.
 *
 * Internal state (expansion, focus, filter) initializes from the projection's
 * root, so callers must remount (via `key`) when the message changes.
 */
export function ElementTree({
  projection,
  ariaLabel,
  renderDetail,
  ref,
}: {
  /**
   * The provenance projection to render — `projectMig(message, chain)`; the
   * read-only Message Explorer passes a zero-layer projection
   * (`projectMig(message, [])`). Drives structure, cardinality, exclusion,
   * constraint rows, and the own/inherited provenance tints.
   */
  projection: MigProjection
  ariaLabel: string
  renderDetail: (
    selected: SelectedNode | null,
    actions: TreeActions
  ) => ReactNode
  /** Imperative handle to select a node from outside (e.g. the diagnostics drawer). */
  ref?: Ref<ElementTreeHandle>
}) {
  const root = projection.root
  const { leafDepth } = projection
  const [showXmlTags, setShowXmlTags] = useState(false)
  // Root is expanded by default; expansion is keyed by xmlPath so the keyboard
  // handler can drive it centrally (each node no longer owns its open state).
  const [expanded, setExpanded] = useState<Set<string>>(
    () => new Set([root.path])
  )
  const [focusedPath, setFocusedPath] = useState<string | null>(null)
  const [filter, setFilter] = useState("")
  const [hideExcluded, setHideExcluded] = useState(false)
  const [changesOnly, setChangesOnly] = useState(false)

  const nodeRefs = useRef(new Map<string, HTMLElement>())
  const filterRef = useRef<HTMLInputElement>(null)

  const excludedCount = useMemo(() => countExcluded(projection), [projection])
  // Whether to show the override-colour legend + "changes only" toggle (only in a
  // MIG with overrides).
  const hasOverrides = leafDepth > 0 && projection.fold.size > 0
  // Ignore a lingering "changes only" toggle once there's nothing to filter on.
  const changesActive = changesOnly && hasOverrides
  // Raw (trimmed, original-case) — an uppercase letter opts into CamelHumps
  // matching, so the query can't be pre-lowercased here.
  const q = filter.trim()
  const treeFilter = useMemo(
    () =>
      q || changesActive ? buildFilter(root, q, changesActive, leafDepth) : null,
    [root, q, changesActive, leafDepth]
  )
  const flatNodes = useMemo(
    () => flattenTree(root, expanded, treeFilter, hideExcluded, leafDepth),
    [root, expanded, treeFilter, hideExcluded, leafDepth]
  )
  const noMatches = treeFilter !== null && flatNodes.length === 0

  // The single tab-stop; falls back to the root if the focused node vanished
  // (e.g. its parent was collapsed). Selection follows focus, so this also
  // drives the detail panel.
  const activeId =
    focusedPath && flatNodes.some((n) => n.path === focusedPath)
      ? focusedPath
      : (flatNodes[0]?.path ?? null)
  const active = flatNodes.find((n) => n.path === activeId) ?? flatNodes[0]

  const open = (path: string) => setExpanded((prev) => new Set(prev).add(path))
  const collapse = (path: string) =>
    setExpanded((prev) => {
      const next = new Set(prev)
      next.delete(path)
      return next
    })
  const toggle = (path: string) =>
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })

  const focusNode = (path: string) => {
    setFocusedPath(path)
    nodeRefs.current.get(path)?.focus()
  }

  // A node requested by `select` that wasn't mounted yet (e.g. a constraint the
  // detail panel just added). The effect below focuses it once it renders.
  // Open every ancestor of `path` so the target is reachable (its parent may be
  // collapsed). Paths are absolute, so parts[0] is "" and parts[1] is the root —
  // the first real ancestor prefix is parts[0..2] (e.g. "/Document").
  const expandAncestors = (path: string) => {
    const parts = path.split("/")
    if (parts.length <= 2) return
    setExpanded((prev) => {
      const next = new Set(prev)
      for (let i = 2; i < parts.length; i++)
        next.add(parts.slice(0, i).join("/"))
      return next
    })
  }

  const pendingFocus = useRef<string | null>(null)
  const select = (path: string) => {
    expandAncestors(path)
    setFocusedPath(path)
    const node = nodeRefs.current.get(path)
    if (node) node.focus()
    else pendingFocus.current = path
  }
  useEffect(() => {
    const path = pendingFocus.current
    if (path && nodeRefs.current.has(path)) {
      pendingFocus.current = null
      nodeRefs.current.get(path)?.focus()
    }
  })

  // Expose `select` so the diagnostics drawer can jump to an element. `select` is
  // behaviorally stable (only touches state setters and refs).
  useImperativeHandle(ref, () => ({ select }), [])

  const onKeyDown = (e: ReactKeyboardEvent<HTMLUListElement>) => {
    if (!active) return
    const idx = flatNodes.findIndex((n) => n.path === active.path)
    if (idx < 0) return
    const node = flatNodes[idx]

    switch (e.key) {
      case "ArrowDown":
        e.preventDefault()
        if (idx < flatNodes.length - 1) focusNode(flatNodes[idx + 1].path)
        break
      case "ArrowUp":
        e.preventDefault()
        if (idx > 0) focusNode(flatNodes[idx - 1].path)
        break
      case "Home":
        e.preventDefault()
        focusNode(flatNodes[0].path)
        break
      case "End":
        e.preventDefault()
        focusNode(flatNodes[flatNodes.length - 1].path)
        break
      case "PageDown":
        e.preventDefault()
        focusNode(flatNodes[Math.min(idx + PAGE, flatNodes.length - 1)].path)
        break
      case "PageUp":
        e.preventDefault()
        focusNode(flatNodes[Math.max(idx - PAGE, 0)].path)
        break
      case "ArrowRight":
        e.preventDefault()
        if (node.hasChildren && !node.expanded) open(node.path)
        else if (node.hasChildren && idx < flatNodes.length - 1)
          focusNode(flatNodes[idx + 1].path)
        break
      case "ArrowLeft":
        e.preventDefault()
        if (node.hasChildren && node.expanded) collapse(node.path)
        else if (node.parentPath) focusNode(node.parentPath)
        break
      case " ":
        e.preventDefault()
        if (node.hasChildren) toggle(node.path)
        break
      case "+":
        e.preventDefault()
        if (node.hasChildren) open(node.path)
        break
      case "-":
        e.preventDefault()
        if (node.hasChildren) collapse(node.path)
        break
      case "*":
        e.preventDefault()
        if (node.kind === "element" && node.hasChildren) {
          const migNode = projection.byPath.get(node.path)
          if (migNode) {
            setExpanded((prev) => {
              const next = new Set(prev)
              collectExpandable(migNode, next)
              return next
            })
          }
        }
        break
    }
  }

  const setRef = (path: string) => (el: HTMLElement | null) => {
    if (el) nodeRefs.current.set(path, el)
    else nodeRefs.current.delete(path)
  }

  // Focus the filter on "/" or Ctrl/Cmd+F. Unlike the e-Repository browser this
  // tree drops collapsed subtrees from the DOM, so native find can't reach them
  // — we bind Ctrl/Cmd+F too (editor-tree behavior).
  useEffect(() => {
    const handler = (e: globalThis.KeyboardEvent) => {
      const cmdF = (e.metaKey || e.ctrlKey) && e.key === "f"
      const slash = e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey
      if (!cmdF && !slash) return
      const target = e.target as HTMLElement | null
      if (slash && target?.closest("input, textarea, [contenteditable='true']"))
        return
      e.preventDefault()
      filterRef.current?.focus()
      filterRef.current?.select()
    }
    window.addEventListener("keydown", handler)
    return () => window.removeEventListener("keydown", handler)
  }, [])

  // Keyboard flow between the filter box and the tree.
  const onFilterKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault()
      if (activeId) focusNode(activeId)
    } else if (e.key === "Escape" && filter) {
      e.preventDefault()
      setFilter("")
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="grid items-center gap-x-4 gap-y-2 md:grid-cols-[3fr_4fr]">
        <div className="relative">
          <MagnifyingGlassIcon
            className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <input
            ref={filterRef}
            type="search"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={onFilterKeyDown}
            placeholder="Filter elements and constraints…  ( / )"
            aria-label="Filter elements and constraints"
            className="h-8 w-full rounded-md border border-border bg-transparent pr-2 pl-8 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
          />
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <label className="flex w-fit items-center gap-1.5 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={showXmlTags}
              onChange={(e) => setShowXmlTags(e.target.checked)}
            />
            Show XML tags
          </label>
          <label
            className={cn(
              "flex w-fit items-center gap-1.5 text-xs text-muted-foreground",
              excludedCount === 0 && "opacity-50"
            )}
          >
            <input
              type="checkbox"
              checked={hideExcluded}
              disabled={excludedCount === 0}
              onChange={(e) => setHideExcluded(e.target.checked)}
            />
            Hide excluded ({excludedCount})
          </label>
          {hasOverrides && (
            <label className="flex w-fit items-center gap-1.5 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={changesOnly}
                onChange={(e) => {
                  // The changes-only view force-expands ancestors via the filter,
                  // not the `expanded` set. Fold the selected node's ancestors in
                  // first so it stays visible — and thus selected — once the
                  // filter's force-expansion goes away.
                  if (focusedPath) expandAncestors(focusedPath)
                  setChangesOnly(e.target.checked)
                }}
              />
              Only changes
            </label>
          )}
          {hasOverrides && (
            <div className="flex w-fit items-center gap-3 text-xs text-muted-foreground sm:ml-auto sm:border-l sm:border-border sm:pl-4">
              <span className="flex items-center gap-1">
                <ProvenanceMarker provenance="own" className="size-2" />
                Overridden here
              </span>
              <span className="flex items-center gap-1">
                <ProvenanceMarker provenance="inherited" className="size-2" />
                Inherited
              </span>
            </div>
          )}
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-[3fr_4fr]">
        {noMatches ? (
          <p className="px-1 py-8 text-center text-sm text-muted-foreground">
            {q
              ? `No elements or constraints match “${filter.trim()}”.`
              : "No changed elements or constraints."}
          </p>
        ) : (
          <ul
            role="tree"
            aria-label={ariaLabel}
            className="flex flex-col text-sm"
            onKeyDown={onKeyDown}
          >
            {flatNodes.map((node) => (
              <TreeNode
                key={node.path}
                node={node}
                active={node.path === activeId}
                showXmlTags={showXmlTags}
                onFocus={() => setFocusedPath(node.path)}
                onSelect={() => focusNode(node.path)}
                onToggle={() => toggle(node.path)}
                setRef={setRef(node.path)}
              />
            ))}
          </ul>
        )}
        {/* `select` reads refs but is only invoked from the detail panel's event
            handlers (never during render), so the refs-in-render rule is moot. */}
        {/* eslint-disable-next-line react-hooks/refs */}
        {renderDetail(active ? toSelected(active) : null, { select })}
      </div>
    </div>
  )
}

function cardinality(minOccurs: number, maxOccurs: number | null): string {
  return `[${minOccurs}..${maxOccurs ?? "*"}]`
}

/**
 * A single visible tree row (`role="treeitem"`) — the whole row is the focus
 * target (roving tabindex). Selection follows focus, so `active` doubles as the
 * selected state. The caret is a mouse affordance; keyboard users expand via
 * Space / arrows on the focused row.
 */
function TreeNode({
  node,
  active,
  showXmlTags,
  onFocus,
  onSelect,
  onToggle,
  setRef,
}: {
  node: FlatNode
  active: boolean
  showXmlTags: boolean
  onFocus: () => void
  onSelect: () => void
  onToggle: () => void
  setRef: (el: HTMLElement | null) => void
}) {
  const label =
    node.kind === "element"
      ? showXmlTags
        ? node.element.xmlTag
        : node.element.name
      : node.constraint.name

  return (
    <li role="none">
      <div
        role="treeitem"
        aria-level={node.level + 1}
        aria-expanded={node.hasChildren ? node.expanded : undefined}
        aria-selected={active}
        aria-label={node.kind === "constraint" ? `Constraint ${label}` : label}
        tabIndex={active ? 0 : -1}
        ref={setRef}
        onFocus={onFocus}
        onClick={onSelect}
        style={{ paddingLeft: node.level === 0 ? 4 : node.level * 16 + 4 }}
        className={cn(
          "flex cursor-pointer items-center gap-1.5 rounded-md py-1 pr-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring/30",
          // Selected: a stronger, still-neutral fill (keeps the override-tint text
          // readable) with a ring; hover (only when not selected): a faint fill.
          active
            ? "bg-muted-foreground/20 ring-1 ring-border ring-inset"
            : "hover:bg-muted"
        )}
      >
        {node.hasChildren ? (
          <span
            role="presentation"
            onClick={(e) => {
              e.stopPropagation()
              onToggle()
            }}
            className="rounded-sm p-0.5 text-muted-foreground hover:bg-muted-foreground/10"
          >
            <CaretRightIcon
              className={cn("size-3.5", node.expanded && "rotate-90")}
              aria-hidden
            />
          </span>
        ) : node.kind === "constraint" ? (
          <CheckIcon
            className="size-3 shrink-0 text-muted-foreground"
            aria-hidden
          />
        ) : (
          <span className="inline-block size-4 shrink-0" aria-hidden />
        )}
        {(() => {
          // Excluded element / disabled constraint → muted strike-through (wins).
          const muted =
            node.excluded || (node.kind === "constraint" && node.disabled)
          // Override provenance tint (elements: element-field overrides only;
          // constraints: their own provenance), suppressed under the muted style.
          const tint = muted ? null : node.overrideOrigin
          return (
            <span
              className={cn(
                node.kind === "element" && "font-medium",
                muted && "text-muted-foreground line-through",
                tint === "own" && "text-provenance-own",
                tint === "inherited" && "text-provenance-inherited"
              )}
            >
              {label}
            </span>
          )
        })()}
        {node.kind === "element" && (
          <span className="text-xs text-muted-foreground">
            {cardinality(node.minOccurs, node.maxOccurs)}
          </span>
        )}
        {node.excluded && (
          <span className="rounded-sm bg-muted px-1 text-[0.625rem] text-muted-foreground">
            excluded
          </span>
        )}
        {node.kind === "element" && node.element.isChoice && (
          <span className="rounded-sm bg-muted px-1 text-[0.625rem] text-muted-foreground">
            choice
          </span>
        )}
        {node.kind === "constraint" && node.origin === "own" && (
          <span className="rounded-sm bg-provenance-own/10 px-1 text-[0.625rem] text-provenance-own">
            added
          </span>
        )}
        {node.kind === "constraint" && node.origin === "inherited" && (
          <span className="rounded-sm bg-muted px-1 text-[0.625rem] text-muted-foreground">
            inherited
          </span>
        )}
        {node.kind === "constraint" && node.disabled && (
          <span className="rounded-sm bg-muted px-1 text-[0.625rem] text-muted-foreground">
            disabled
          </span>
        )}
        {node.kind === "constraint" && node.reEnabled && (
          <span className="rounded-sm bg-provenance-own/10 px-1 text-[0.625rem] text-provenance-own">
            enabled
          </span>
        )}
      </div>
    </li>
  )
}

/** A labelled field row for the detail panel. */
export function Field({
  label,
  children,
}: {
  label: string
  children: ReactNode
}) {
  return (
    <div>
      <div className="text-[0.625rem] tracking-wide text-muted-foreground uppercase">
        {label}
      </div>
      <div className="text-sm break-words">{children}</div>
    </div>
  )
}

/** The sticky, bordered right-pane region that holds a node's details. */
export function DetailPanel({
  label,
  children,
}: {
  label: string
  children: ReactNode
}) {
  return (
    <div
      role="region"
      aria-label={label}
      className="flex h-fit flex-col gap-3 rounded-lg border border-border p-3 md:sticky md:top-24"
    >
      {children}
    </div>
  )
}
