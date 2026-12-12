import {
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type Ref,
} from "react"
import { CaretRightIcon, GavelIcon } from "@phosphor-icons/react"
import { useDefaultLayout } from "react-resizable-panels"
import type { Constraint, MessageElement } from "@/core/types/types"
import type { FieldKey } from "@/core/model/fields"
import type { MigProjection } from "@/core/mig/projectMig"
import { parseNodeRef } from "@/core/model/path"
import { MutedBadge } from "@/components/badges"
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/resizable"
import { cn } from "@/lib/utils"
import { useKeymap } from "@/app/keymap"
import {
  buildFilter,
  cardinality,
  collectExpandable,
  constraintsAt,
  countExcluded,
  flattenTree,
  type ChangesScope,
  type ConstraintEntry,
  type ConstraintOrigin,
  type TreeRow,
} from "./treeModel"
import { treeKeyAction, isTreeKey } from "./treeKeymap"
import { identityAt, layerIdentities, type LayerIdentity } from "./layers"
import { Breadcrumb } from "./Breadcrumb"
import { ConstraintList } from "./ConstraintList"
import { LayerChip } from "./LayerChip"
import { TreeToolbar } from "./TreeToolbar"

/** The selected tree row's element. */
export type SelectedElement = {
  kind: "element"
  element: MessageElement
  path: string
}

/**
 * The selected node, handed to the detail-panel renderer. The tree selects
 * elements (selection follows focus); a rule is selected *within* its element,
 * by opening it in the constraint list at the bottom of the element's panel.
 */
export type SelectedNode = SelectedElement | SelectedConstraint

/** One of the selected element's rules. */
export type SelectedConstraint = {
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
   * Select the node at `path` — an element, or a rule (`<element>#<rule>`),
   * which selects its element and opens the rule in its panel. If it
   * isn't rendered yet (e.g. a constraint the detail panel just added to the
   * MIG), focus lands on it once it next appears.
   *
   * Focus follows the caller: from the detail panel it stays there (on the
   * rule's header, for a rule); from outside the tree (the handle) it goes to
   * the element's row, so the tree's keys keep working after a jump.
   */
  select: (path: string) => void
}

/** Imperative handle for selecting a node from outside the tree (e.g. diagnostics). */
export type TreeViewHandle = TreeActions

function toSelectedElement(row: TreeRow): SelectedElement {
  return { kind: "element", element: row.node.element, path: row.path }
}

function toSelectedConstraint(
  entry: ConstraintEntry,
  elementPath: string
): SelectedConstraint {
  return {
    kind: "constraint",
    constraint: entry.constraint,
    path: entry.path,
    parentPath: elementPath,
    origin: entry.origin,
  }
}

/**
 * Keyboard-first element tree over the provenance projection: roving-tabindex
 * ARIA `tree` with the toolbar (filter, toggles, layer scope) and a detail
 * pane wired to selection-follows-focus via `renderDetail`. Rows carry the
 * effective cardinality and the per-layer contribution chips (spec §3.5) —
 * *that* a row changed and by whom; *what* changed lives in the detail panel
 * and the Changes overview. Shared by the read-only Message Explorer (a
 * zero-layer projection) and the MIG Editor.
 *
 * The tree is elements only. An element's rules are listed at the bottom of
 * its detail panel: `renderDetail` is handed that list (`constraints`) to
 * place inside the element panel, and is called again, separately, for the
 * body of each rule that is open in it. Several can be open; the one opened
 * last is the *current* rule — the selection callers hear about.
 *
 * Internal state (expansion, focus, filter) initializes from the projection's
 * root, so callers must remount (via `key`) when the message changes.
 */
export function TreeView({
  projection,
  ariaLabel,
  renderDetail,
  renderConstraintActions,
  onAddConstraint,
  onSelectionChange,
  highlightDepth = null,
  ref,
}: {
  /**
   * The provenance projection to render — `projectMig(message, chain)`; the
   * read-only Message Explorer passes a zero-layer projection
   * (`projectMig(message, [])`).
   */
  projection: MigProjection
  ariaLabel: string
  renderDetail: (
    selected: SelectedNode | null,
    actions: TreeActions,
    /**
     * The element's rule list — passed with an element selection only, for the
     * caller to render at the bottom of its element panel.
     */
    constraints?: ReactNode
  ) => ReactNode
  /**
   * A rule's actions (its kebab menu), shown in the rule's header whether it
   * is open or not. Omit for a read-only tree.
   */
  renderConstraintActions?: (
    constraint: SelectedConstraint,
    actions: TreeActions
  ) => ReactNode
  /**
   * Add a rule to the selected element — the constraint list's "Add
   * constraint" button. Omit for a read-only tree (no button).
   */
  onAddConstraint?: (element: SelectedElement, actions: TreeActions) => void
  /** Fires when the selected node changes (e.g. for the editor's jump keys). */
  onSelectionChange?: (selected: SelectedNode | null) => void
  /** Chain depth to highlight (chain-bar hover): rows it touched get a wash. */
  highlightDepth?: number | null
  /** Imperative handle to select a node from outside (e.g. the diagnostics drawer). */
  ref?: Ref<TreeViewHandle>
}) {
  const root = projection.root
  const { leafDepth } = projection
  const identities = useMemo(
    () => layerIdentities(projection.layers),
    [projection.layers]
  )
  const [showXmlTags, setShowXmlTags] = useState(false)
  // Root is expanded by default; expansion is keyed by xmlPath so the keyboard
  // handler can drive it centrally (each node no longer owns its open state).
  const [expanded, setExpanded] = useState<Set<string>>(
    () => new Set([root.path])
  )
  const [focusedPath, setFocusedPath] = useState<string | null>(null)
  // The rules open in the detail panel, and which of them is current (the
  // one opened last). Keyed by their element's path, so it lapses by itself
  // when the selection moves on (however it moves — a click, a key, a filter
  // dropping the row) and every newly selected element starts with its rules
  // collapsed.
  const [ruleView, setRuleView] = useState<{
    path: string
    open: string[]
    current: string | null
  } | null>(null)
  const [filter, setFilter] = useState("")
  const [hideExcluded, setHideExcluded] = useState(false)
  const [changesOnly, setChangesOnly] = useState(false)
  const [changesScope, setChangesScope] = useState<ChangesScope>("all")
  // Override-state query (spec §3.9): `null` = any overridable field.
  const [changesField, setChangesField] = useState<FieldKey | null>(null)

  const nodeRefs = useRef(new Map<string, HTMLElement>())
  const filterRef = useRef<HTMLInputElement>(null)

  // The tree/detail split: side by side above `md`, stacked below it, with the
  // divider position persisted (localStorage) so it survives reloads and is
  // shared by every screen that renders a tree.
  const split = useSplitLayout()
  const { defaultLayout, onLayoutChanged } = useDefaultLayout({
    id: "tree-detail",
    onlySaveAfterUserInteractions: true,
  })

  const excludedCount = useMemo(() => countExcluded(projection), [projection])
  // Whether to show the changes controls (only in a MIG with overrides).
  const hasOverrides =
    leafDepth > 0 &&
    projection.chain.some((m) => Object.keys(m.elementOverrides).length > 0)
  // Ignore a lingering "changes only" toggle once there's nothing to filter on.
  const changesActive = changesOnly && hasOverrides
  // Raw (trimmed, original-case) — an uppercase letter opts into CamelHumps
  // matching, so the query can't be pre-lowercased here.
  const q = filter.trim()
  const treeFilter = useMemo(
    () =>
      q || changesActive
        ? buildFilter(
            root,
            q,
            changesActive ? { scope: changesScope, field: changesField } : null,
            leafDepth
          )
        : null,
    [root, q, changesActive, changesScope, changesField, leafDepth]
  )
  const rows = useMemo(
    () => flattenTree(root, expanded, treeFilter, hideExcluded, leafDepth),
    [root, expanded, treeFilter, hideExcluded, leafDepth]
  )
  const noMatches = treeFilter !== null && rows.length === 0

  // The single tab-stop; falls back to the root if the focused node vanished
  // (e.g. its parent was collapsed). Selection follows focus, so this also
  // drives the detail panel.
  const activeId =
    focusedPath && rows.some((n) => n.path === focusedPath)
      ? focusedPath
      : (rows[0]?.path ?? null)
  const active = rows.find((n) => n.path === activeId) ?? rows[0]

  // The selected element's rules, and what the detail pane shows of them.
  const constraints = useMemo(
    () => (active ? constraintsAt(active.node, leafDepth) : []),
    [active, leafDepth]
  )
  // Guarded against rules that have since gone (deleted, renamed, undone).
  const view = ruleView?.path === activeId ? ruleView : null
  const openRules = constraints
    .map((c) => c.constraint.name)
    .filter((name) => view?.open.includes(name))
  const currentConstraint =
    (view?.current != null &&
      openRules.includes(view.current) &&
      constraints.find((c) => c.constraint.name === view.current)) ||
    null

  // Surface selection changes to the caller (jump keys, breadcrumbs): the
  // current rule if there is one, else the element.
  const selectedElement = active ? toSelectedElement(active) : null
  const selected: SelectedNode | null =
    active && currentConstraint
      ? toSelectedConstraint(currentConstraint, active.path)
      : selectedElement
  const selectedPath = selected?.path ?? null
  useEffect(() => {
    onSelectionChange?.(selected)
    // Re-notify only when the selected *path* changes — `selected` is a fresh
    // object every render and the callback needn't be stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedPath])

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

  // Picking a row in the tree (click or key) selects the *element*: it drops
  // no rule is current any more, even when the row was already the selected
  // one. Its open rules stay open — that is the user's reading layout.
  const selectElement = (path: string) =>
    setRuleView((prev) =>
      prev?.path === path ? { ...prev, current: null } : null
    )
  const focusNode = (path: string) => {
    setFocusedPath(path)
    selectElement(path)
    nodeRefs.current.get(path)?.focus()
  }

  // Open every ancestor of `ref`'s element so its row is reachable (its parent
  // may be collapsed). Element paths are absolute, so parts[0] is "" and
  // parts[1] is the root — the first real ancestor prefix is parts[0..2]
  // (e.g. "/Document").
  const expandAncestors = (ref: string) => {
    const parts = parseNodeRef(ref).path.split("/")
    setExpanded((prev) => {
      const next = new Set(prev)
      for (let i = 2; i < parts.length; i++)
        next.add(parts.slice(0, i).join("/"))
      return next
    })
  }

  // A node requested by `select` that wasn't mounted yet (e.g. a constraint the
  // detail panel just added). The effect below focuses it once it renders.
  const pendingFocus = useRef<string | null>(null)
  const pendingReveal = useRef<string | null>(null)
  // `focus` says where focus lands for a rule: its element's tree row, or the
  // rule's own header in the detail pane. An element always takes its row.
  const select = (ref: string, focus: "tree" | "detail" = "tree") => {
    const node = parseNodeRef(ref)
    expandAncestors(ref)
    setFocusedPath(node.path)
    if (node.kind === "constraint") {
      const { path, name } = node
      setRuleView((prev) => ({
        path,
        open: [
          ...(prev?.path === path ? prev.open.filter((n) => n !== name) : []),
          name,
        ],
        current: name,
      }))
    } else selectElement(node.path)
    const target = focus === "detail" ? ref : node.path
    const el = nodeRefs.current.get(target)
    if (el) el.focus()
    else pendingFocus.current = target
    // The rule sits at the bottom of a long panel; when focus stays in the
    // tree, bring it into view once it has rendered.
    pendingReveal.current =
      node.kind === "constraint" && focus === "tree" ? ref : null
  }
  // The detail panel's own `select`: the user is working in the pane, so a
  // rule it selects (just added, just renamed) keeps focus there.
  const detailActions: TreeActions = {
    select: (ref) => select(ref, "detail"),
  }
  useEffect(() => {
    const path = pendingFocus.current
    if (path && nodeRefs.current.has(path)) {
      pendingFocus.current = null
      nodeRefs.current.get(path)?.focus()
    }
    const reveal = pendingReveal.current
    const header = reveal ? nodeRefs.current.get(reveal) : undefined
    if (header) {
      pendingReveal.current = null
      // Absent in layout-free environments (jsdom).
      if (typeof header.scrollIntoView === "function")
        header.scrollIntoView({ block: "nearest" })
    }
  })

  // Expose `select` so the diagnostics drawer can jump to an element.
  useImperativeHandle(ref, () => ({ select: (path) => select(path) }))

  const onKeyDown = (e: ReactKeyboardEvent<HTMLUListElement>) => {
    if (!active) return
    const idx = rows.findIndex((n) => n.path === active.path)
    if (idx < 0) return
    if (isTreeKey(e.key)) e.preventDefault()
    const action = treeKeyAction(e.key, rows, idx)
    if (!action) return
    switch (action.type) {
      case "focus":
        focusNode(action.path)
        break
      case "open":
        open(action.path)
        break
      case "collapse":
        collapse(action.path)
        break
      case "toggle":
        toggle(action.path)
        break
      case "expandSubtree": {
        const migNode = projection.byPath.get(action.path)
        if (migNode) {
          setExpanded((prev) => {
            const next = new Set(prev)
            collectExpandable(migNode, next)
            return next
          })
        }
        break
      }
    }
  }

  const setRef = (path: string) => (el: HTMLElement | null) => {
    if (el) nodeRefs.current.set(path, el)
    else nodeRefs.current.delete(path)
  }

  // Focus the filter on "/" or Ctrl/Cmd+F. Unlike the e-Repository browser this
  // tree drops collapsed subtrees from the DOM, so native find can't reach them
  // — we bind Ctrl/Cmd+F too (editor-tree behavior).
  const focusFilter = () => {
    filterRef.current?.focus()
    filterRef.current?.select()
  }
  useKeymap([
    {
      combo: "/",
      description: "Focus the tree filter",
      group: "Tree",
      onTrigger: focusFilter,
    },
    {
      combo: "mod+f",
      description: "Focus the tree filter",
      group: "Tree",
      allowInInput: true,
      hidden: true,
      onTrigger: focusFilter,
    },
  ])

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

  const treePane = noMatches ? (
    <Empty className="py-8">
      <EmptyHeader>
        <EmptyTitle>
          {q
            ? `No elements or constraints match “${q}”`
            : "No changed elements or constraints"}
        </EmptyTitle>
      </EmptyHeader>
    </Empty>
  ) : (
    <ul
      role="tree"
      aria-label={ariaLabel}
      className="flex flex-col text-sm"
      onKeyDown={onKeyDown}
    >
      {rows.map((row) => (
        <TreeRowItem
          key={row.path}
          row={row}
          active={row.path === activeId}
          showXmlTags={showXmlTags}
          identities={identities}
          highlightDepth={highlightDepth}
          onFocus={() => setFocusedPath(row.path)}
          onSelect={() => focusNode(row.path)}
          onToggle={() => toggle(row.path)}
          setRef={setRef(row.path)}
        />
      ))}
    </ul>
  )

  const detailPane = (
    // Side by side, the breadcrumb and the details follow the page as one
    // block while a long tree scrolls past (clear of the app header). That
    // needs every ancestor up to the page to leave `overflow` visible — see
    // the group and the detail panel below.
    <div className={cn("flex flex-col gap-2", split && "sticky top-24")}>
      {selected && (
        <Breadcrumb
          projection={projection}
          path={selected.path}
          onSelect={select}
        />
      )}
      {/* `select` reads refs but is only invoked from the breadcrumb's and the
          detail panel's event handlers (never during render), so the
          refs-in-render rule is moot. */}
      {/* eslint-disable react-hooks/refs */}
      {active && selectedElement
        ? renderDetail(
            selectedElement,
            detailActions,
            <ConstraintList
              constraints={constraints}
              open={openRules}
              onOpenChange={(open) =>
                setRuleView({
                  path: active.path,
                  open,
                  // A rule just opened becomes current; otherwise the current
                  // one stays so while it is still open.
                  current:
                    open.find((name) => !openRules.includes(name)) ??
                    (view?.current != null && open.includes(view.current)
                      ? view.current
                      : null),
                })
              }
              identities={identities}
              elementExcluded={active.excluded}
              setRef={setRef}
              renderDetail={(entry) =>
                renderDetail(
                  toSelectedConstraint(entry, active.path),
                  detailActions
                )
              }
              renderActions={
                renderConstraintActions &&
                ((entry) =>
                  renderConstraintActions(
                    toSelectedConstraint(entry, active.path),
                    detailActions
                  ))
              }
              onAdd={
                onAddConstraint &&
                (() => onAddConstraint(selectedElement, detailActions))
              }
            />
          )
        : renderDetail(null, detailActions)}
      {/* eslint-enable react-hooks/refs */}
    </div>
  )

  return (
    <div className="flex flex-col gap-4">
      <TreeToolbar
        filter={filter}
        onFilterChange={setFilter}
        onFilterKeyDown={onFilterKeyDown}
        filterRef={filterRef}
        showXmlTags={showXmlTags}
        onShowXmlTags={setShowXmlTags}
        hideExcluded={hideExcluded}
        onHideExcluded={setHideExcluded}
        excludedCount={excludedCount}
        hasOverrides={hasOverrides}
        changesOnly={changesOnly}
        onChangesOnly={(checked) => {
          // The changes-only view force-expands ancestors via the filter,
          // not the `expanded` set. Fold the selected node's ancestors in
          // first so it stays visible — and thus selected — once the
          // filter's force-expansion goes away.
          if (focusedPath) expandAncestors(focusedPath)
          setChangesOnly(checked)
        }}
        changesScope={changesScope}
        onChangesScope={setChangesScope}
        changesField={changesField}
        onChangesField={setChangesField}
        identities={identities}
      />

      {/* One group in both layouts — only its orientation turns. Swapping in a
          different element tree below `md` would unmount the detail pane, and
          a viewport change (resize, zoom, rotate) would then throw away an
          edit in progress: `InlineEdit` holds the typed text until it commits
          on blur, and unmounting never blurs. */}
      <ResizablePanelGroup
        orientation={split ? "horizontal" : "vertical"}
        // Stacked, the group is a flex column, and a column divides a height
        // its panels can't supply (their flex-basis is 0) — so give it one.
        // Side by side it grows with the taller pane, as the grid used to.
        // Via `style`, not a class: the group sets `height: 100%` inline, and
        // an inline style beats any class.
        // Side by side it also drops the library's `overflow: hidden`, which
        // would make the group the detail pane's sticky scrollport — one that
        // never scrolls — instead of the page.
        style={split ? { overflow: "visible" } : { height: "75svh" }}
        defaultLayout={defaultLayout}
        onLayoutChanged={onLayoutChanged}
      >
        <ResizablePanel
          id={TREE_PANEL}
          defaultSize="42"
          minSize="20"
          className={split ? "pr-2" : "pb-2"}
        >
          {treePane}
        </ResizablePanel>
        <ResizableHandle withHandle aria-label="Resize the tree pane" />
        <ResizablePanel
          id={DETAIL_PANEL}
          defaultSize="58"
          minSize="25"
          className={split ? "pl-2" : "pt-2"}
          // The panel's own `overflow: auto` would capture the sticky block
          // the same way; stacked, it stays so the pane scrolls.
          style={split ? { overflow: "visible" } : undefined}
        >
          {detailPane}
        </ResizablePanel>
      </ResizablePanelGroup>
    </div>
  )
}

/** Panel ids — stable, because the persisted layout is keyed by them. */
const TREE_PANEL = "tree"
const DETAIL_PANEL = "detail"

/**
 * Tailwind's `md`: the width at which the tree and the detail panel stop
 * stacking and sit side by side.
 */
const SPLIT_QUERY = "(min-width: 48rem)"

/**
 * Whether the tree and the detail panel sit side by side; below `md` they
 * stack and the divider turns with them. Environments without `matchMedia`
 * (jsdom) report stacked.
 */
function useSplitLayout() {
  return useSyncExternalStore(
    (onChange) => {
      if (typeof window.matchMedia !== "function") return () => {}
      const query = window.matchMedia(SPLIT_QUERY)
      query.addEventListener("change", onChange)
      return () => query.removeEventListener("change", onChange)
    },
    () =>
      typeof window.matchMedia === "function" &&
      window.matchMedia(SPLIT_QUERY).matches
  )
}

const constraintCountLabel = (n: number) =>
  n === 1 ? "1 constraint" : `${n} constraints`

/**
 * A single visible tree row (`role="treeitem"`) — the whole row is the focus
 * target (roving tabindex). Selection follows focus, so `active` doubles as the
 * selected state. The caret is a mouse affordance; keyboard users expand via
 * Space / arrows on the focused row. Contribution chips sit at the row's end;
 * excluded elements keep the strikethrough + badge.
 */
function TreeRowItem({
  row,
  active,
  showXmlTags,
  identities,
  highlightDepth,
  onFocus,
  onSelect,
  onToggle,
  setRef,
}: {
  row: TreeRow
  active: boolean
  showXmlTags: boolean
  identities: LayerIdentity[]
  highlightDepth: number | null
  onFocus: () => void
  onSelect: () => void
  onToggle: () => void
  setRef: (el: HTMLElement | null) => void
}) {
  const label = showXmlTags ? row.node.element.xmlTag : row.node.element.name

  // Excluded element → muted strike-through.
  const muted = row.excluded
  const highlighted =
    highlightDepth !== null && row.layerDepths.includes(highlightDepth)

  return (
    <li role="none">
      <div
        role="treeitem"
        aria-level={row.level + 1}
        aria-expanded={row.hasChildren ? row.expanded : undefined}
        aria-selected={active}
        aria-label={label}
        tabIndex={active ? 0 : -1}
        ref={setRef}
        onFocus={onFocus}
        onClick={onSelect}
        style={{ paddingLeft: row.level === 0 ? 4 : row.level * 16 + 4 }}
        className={cn(
          "flex cursor-pointer items-center gap-1.5 rounded-md py-1 pr-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring/30",
          // Selected: a stronger, still-neutral fill with a ring; hover (only
          // when not selected): a faint fill. Chain-bar hover: the layer wash.
          active
            ? "bg-muted-foreground/20 ring-1 ring-border ring-inset"
            : cn(
                "hover:bg-muted",
                highlighted &&
                  identityAt(identities, highlightDepth!).highlightClass
              )
        )}
      >
        {row.hasChildren ? (
          <span
            role="presentation"
            onClick={(e) => {
              e.stopPropagation()
              onToggle()
            }}
            className="shrink-0 rounded-sm p-0.5 text-muted-foreground hover:bg-muted-foreground/10"
          >
            <CaretRightIcon
              className={cn("size-3.5", row.expanded && "rotate-90")}
              aria-hidden
            />
          </span>
        ) : (
          <span className="inline-block size-4 shrink-0" aria-hidden />
        )}
        {/* The one elastic cell in the row: a long element name
            truncates rather than pushing the provenance chips past the pane's
            edge, since *which layers touched this row* is the tree's whole
            point and a clipped name is still recoverable (title, detail
            panel). `min-w-0` is what lets a flex item shrink below its text. */}
        <span
          title={label}
          className={cn(
            "min-w-0 truncate font-medium",
            muted && "text-muted-foreground line-through"
          )}
        >
          {label}
        </span>
        {row.excluded && <MutedBadge>excluded</MutedBadge>}
        {row.node.element.isChoice && <MutedBadge>choice</MutedBadge>}
        {/* The element's rules live in the detail pane; the row only says
            there are some, so they can be found from the tree. */}
        {row.constraintCount > 0 && (
          // A badge like its neighbours, not bare text: unenclosed, the count
          // ran into the cardinality beside it as one string of digits.
          <span
            title={constraintCountLabel(row.constraintCount)}
            className="flex shrink-0"
          >
            <MutedBadge className="gap-0.5 tabular-nums">
              <GavelIcon aria-hidden />
              {row.constraintCount}
            </MutedBadge>
          </span>
        )}
        {/* The row's trailing edge: the layer chips, then the cardinality in
            a fixed-width cell so it reads down the tree as one column. */}
        <span className="ml-auto flex shrink-0 items-center gap-1.5 pl-1.5">
          {row.layerDepths.length > 0 && (
            <span className="flex items-center gap-0.5">
              {row.layerDepths.map((depth) => (
                <LayerChip
                  key={depth}
                  identity={identityAt(identities, depth)}
                  className="size-3.5"
                />
              ))}
            </span>
          )}
          <span className="min-w-9 text-right text-xs text-muted-foreground tabular-nums">
            {cardinality(row.minOccurs, row.maxOccurs)}
          </span>
        </span>
      </div>
    </li>
  )
}
