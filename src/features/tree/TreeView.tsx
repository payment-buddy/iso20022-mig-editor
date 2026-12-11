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
import { MutedBadge, OwnBadge } from "@/components/badges"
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
  countExcluded,
  flattenTree,
  type ChangesScope,
  type ConstraintOrigin,
  type TreeRow,
} from "./treeModel"
import { treeKeyAction, isTreeKey } from "./treeKeymap"
import { identityAt, layerIdentities, type LayerIdentity } from "./layers"
import { Breadcrumb } from "./Breadcrumb"
import { LayerChip } from "./LayerChip"
import { TreeToolbar } from "./TreeToolbar"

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
export type TreeViewHandle = TreeActions

function toSelected(row: TreeRow): SelectedNode {
  return row.kind === "constraint"
    ? {
        kind: "constraint",
        constraint: row.constraint,
        path: row.path,
        parentPath: row.parentPath ?? "",
        origin: row.origin,
      }
    : { kind: "element", element: row.node.element, path: row.path }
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
 * Internal state (expansion, focus, filter) initializes from the projection's
 * root, so callers must remount (via `key`) when the message changes.
 */
export function TreeView({
  projection,
  ariaLabel,
  renderDetail,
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
    actions: TreeActions
  ) => ReactNode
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
  const hasOverrides = leafDepth > 0 && projection.fold.size > 0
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

  // Surface selection changes to the caller (jump keys, breadcrumbs).
  const selected = active ? toSelected(active) : null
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

  const focusNode = (path: string) => {
    setFocusedPath(path)
    nodeRefs.current.get(path)?.focus()
  }

  // Open every ancestor of `ref` so the target is reachable (its parent may be
  // collapsed). A constraint ref names its owning element, which must itself be
  // open for the rule row to exist. Element paths are absolute, so parts[0] is
  // "" and parts[1] is the root — the first real ancestor prefix is parts[0..2]
  // (e.g. "/Document").
  const expandAncestors = (ref: string) => {
    const node = parseNodeRef(ref)
    const parts = node.path.split("/")
    setExpanded((prev) => {
      const next = new Set(prev)
      for (let i = 2; i < parts.length; i++)
        next.add(parts.slice(0, i).join("/"))
      if (node.kind === "constraint") next.add(node.path)
      return next
    })
  }

  // A node requested by `select` that wasn't mounted yet (e.g. a constraint the
  // detail panel just added). The effect below focuses it once it renders.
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

  // Expose `select` so the diagnostics drawer can jump to an element.
  useImperativeHandle(ref, () => ({ select }))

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
    <>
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
      {/* eslint-disable-next-line react-hooks/refs */}
      {renderDetail(selected, { select })}
    </>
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
        style={split ? undefined : { height: "75svh" }}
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
          className={cn("flex flex-col gap-2", split ? "pl-2" : "pt-2")}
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

/**
 * A single visible tree row (`role="treeitem"`) — the whole row is the focus
 * target (roving tabindex). Selection follows focus, so `active` doubles as the
 * selected state. The caret is a mouse affordance; keyboard users expand via
 * Space / arrows on the focused row. Contribution chips sit at the row's end;
 * excluded elements / disabled rules keep the strikethrough + badge.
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
  const label =
    row.kind === "element"
      ? showXmlTags
        ? row.node.element.xmlTag
        : row.node.element.name
      : row.constraint.name

  // Excluded element / disabled constraint → muted strike-through (wins).
  const muted = row.excluded || (row.kind === "constraint" && row.disabled)
  const highlighted =
    highlightDepth !== null && row.layerDepths.includes(highlightDepth)

  return (
    <li role="none">
      <div
        role="treeitem"
        aria-level={row.level + 1}
        aria-expanded={row.hasChildren ? row.expanded : undefined}
        aria-selected={active}
        aria-label={row.kind === "constraint" ? `Constraint ${label}` : label}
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
        ) : row.kind === "constraint" ? (
          // A rule glyph, not a check: a ✓ reads as "passed".
          <GavelIcon
            className="size-3 shrink-0 text-muted-foreground"
            aria-hidden
          />
        ) : (
          <span className="inline-block size-4 shrink-0" aria-hidden />
        )}
        {/* The one elastic cell in the row: a long element or rule name
            truncates rather than pushing the provenance chips past the pane's
            edge, since *which layers touched this row* is the tree's whole
            point and a clipped name is still recoverable (title, detail
            panel). `min-w-0` is what lets a flex item shrink below its text. */}
        <span
          title={label}
          className={cn(
            "min-w-0 truncate",
            row.kind === "element" && "font-medium",
            muted && "text-muted-foreground line-through"
          )}
        >
          {label}
        </span>
        {row.kind === "element" && (
          <span className="shrink-0 text-xs text-muted-foreground">
            {cardinality(row.minOccurs, row.maxOccurs)}
          </span>
        )}
        {/* Says what the row is, so a rule named like its element (`IBAN`
            under `IBAN`) doesn't read as a duplicate element row. */}
        {row.kind === "constraint" && <MutedBadge>rule</MutedBadge>}
        {row.excluded && <MutedBadge>excluded</MutedBadge>}
        {row.kind === "element" && row.node.element.isChoice && (
          <MutedBadge>choice</MutedBadge>
        )}
        {row.kind === "constraint" && row.origin === "own" && (
          <OwnBadge>added</OwnBadge>
        )}
        {row.kind === "constraint" && row.origin === "inherited" && (
          <MutedBadge>inherited</MutedBadge>
        )}
        {row.kind === "constraint" && row.disabled && (
          <MutedBadge>disabled</MutedBadge>
        )}
        {row.kind === "constraint" && row.reEnabled && (
          <OwnBadge>enabled</OwnBadge>
        )}
        {row.layerDepths.length > 0 && (
          <span className="ml-auto flex shrink-0 items-center gap-0.5 pl-1.5">
            {row.layerDepths.map((depth) => (
              <LayerChip
                key={depth}
                identity={identityAt(identities, depth)}
                className="size-3.5"
              />
            ))}
          </span>
        )}
      </div>
    </li>
  )
}
