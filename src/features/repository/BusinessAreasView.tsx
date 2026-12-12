import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react"
import { CaretRightIcon } from "@phosphor-icons/react"
import { CodeBadge } from "@/components/badges"
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import {
  groupMessages,
  type MessageGroup,
} from "@/core/erepository/messageGroups"
import type { BusinessArea, ERepository } from "@/core/types/types"
import { hashFor } from "@/app/routes"
import { useKeymap } from "@/app/keymap"
import {
  isTreeKey,
  treeKeyAction,
  type KeyRow,
} from "@/features/tree/treeKeymap"
import { cn } from "@/lib/utils"
import { FilterInput, MigBadge } from "./BrowserParts"
import {
  matches,
  useExpansion,
  useScrollToOpened,
  type ViewState,
} from "./browserView"

interface ViewArea {
  area: BusinessArea
  groups: MessageGroup[]
  /** Effective expansion (forced open while filtering). */
  expanded: boolean
}

// Flattened, in-order list of currently navigable nodes — drives arrow keys.
type FlatNode =
  | {
      kind: "area"
      id: string
      areaCode: string
      hasChildren: boolean
      expanded: boolean
    }
  | { kind: "group"; id: string; areaCode: string; shortCode: string }

const areaId = (code: string) => `area:${code}`
const groupId = (areaCode: string, shortCode: string) =>
  `group:${areaCode}/${shortCode}`

/** The Business Areas tab: areas as a tree, each holding its message families. */
export function BusinessAreasView({
  repo,
  migIds,
  view,
}: {
  repo: ERepository
  migIds: Set<string>
  view: ViewState
}) {
  const filter = view.q
  const setFilter = (q: string) => view.onChange(view.open, q)
  const { expanded, toggle: toggleExpanded } = useExpansion(view.open)
  // Arriving with a group named puts the tree's one tab stop on it.
  const [focusedId, setFocusedId] = useState<string | null>(
    view.open ? areaId(view.open) : null
  )

  const filterRef = useRef<HTMLInputElement>(null)
  const nodeRefs = useRef(new Map<string, HTMLElement>())

  // Group each area's messages once per repo.
  const areaGroups = useMemo(
    () =>
      repo.businessAreas.map((area) => ({
        area,
        groups: groupMessages(area.messages),
      })),
    [repo]
  )

  const filtering = filter.trim() !== ""
  const q = filter.trim().toLowerCase()

  const viewAreas = useMemo<ViewArea[]>(() => {
    if (!filtering) {
      return areaGroups.map(({ area, groups }) => ({
        area,
        groups,
        expanded: expanded.has(area.code),
      }))
    }
    const result: ViewArea[] = []
    for (const { area, groups } of areaGroups) {
      const areaMatches =
        matches(area.name, q) ||
        matches(area.code, q) ||
        matches(area.definition, q)
      const shownGroups = areaMatches
        ? groups
        : groups.filter(
            (g) =>
              matches(g.label, q) ||
              matches(g.shortCode, q) ||
              g.versions.some((v) => matches(v.identifier, q))
          )
      if (areaMatches || shownGroups.length > 0) {
        result.push({ area, groups: shownGroups, expanded: true })
      }
    }
    return result
  }, [areaGroups, expanded, filtering, q])

  const flatNodes = useMemo<FlatNode[]>(() => {
    const nodes: FlatNode[] = []
    for (const { area, groups, expanded: open } of viewAreas) {
      nodes.push({
        kind: "area",
        id: areaId(area.code),
        areaCode: area.code,
        hasChildren: groups.length > 0,
        expanded: open,
      })
      if (open) {
        for (const g of groups) {
          nodes.push({
            kind: "group",
            id: groupId(area.code, g.shortCode),
            areaCode: area.code,
            shortCode: g.shortCode,
          })
        }
      }
    }
    return nodes
  }, [viewAreas])

  // The single tab-stop. Falls back to the first node if the focused one vanished.
  const activeId =
    focusedId && flatNodes.some((n) => n.id === focusedId)
      ? focusedId
      : (flatNodes[0]?.id ?? null)

  const toggle = (code: string) => view.onChange(toggleExpanded(code), filter)

  const open = (code: string) => {
    if (!expanded.has(code)) toggle(code)
  }

  const focusNode = (id: string) => {
    setFocusedId(id)
    nodeRefs.current.get(id)?.focus()
  }

  // Arrow, Home/End, paging and +/-/* mean here what they mean in the element
  // tree: both go through `treeKeyAction`. An area is a parent row, a message
  // family a leaf under it.
  const keyRows = useMemo<KeyRow[]>(
    () =>
      flatNodes.map((n) =>
        n.kind === "area"
          ? {
              path: n.id,
              parentPath: null,
              hasChildren: n.hasChildren,
              expanded: n.expanded,
            }
          : {
              path: n.id,
              parentPath: areaId(n.areaCode),
              hasChildren: false,
              expanded: false,
            }
      ),
    [flatNodes]
  )

  const onKeyDown = (e: ReactKeyboardEvent<HTMLUListElement>) => {
    if (!activeId) return
    const idx = flatNodes.findIndex((n) => n.id === activeId)
    if (idx < 0) return
    const node = flatNodes[idx]

    // Enter is not a tree key: it toggles an area, and on a message family it
    // is the link's own activation — let the browser follow it.
    if (e.key === "Enter") {
      if (node.kind === "area") {
        e.preventDefault()
        toggle(node.areaCode)
      }
      return
    }

    if (!isTreeKey(e.key)) return
    e.preventDefault()
    const action = treeKeyAction(e.key, keyRows, idx)
    if (!action) return
    switch (action.type) {
      case "focus":
        focusNode(action.path)
        break
      // Only an area has children, so these all act on the active area. There
      // is one level below it, so expanding the subtree is just opening it.
      case "open":
      case "expandSubtree":
        open(node.areaCode)
        break
      case "collapse":
      case "toggle":
        toggle(node.areaCode)
        break
    }
  }

  // Focus the filter on "/" (Ctrl/Cmd+F is intentionally left to native find).
  useKeymap([
    {
      combo: "/",
      description: "Focus the browser filter",
      group: "Browser",
      onTrigger: () => filterRef.current?.focus(),
    },
    {
      // `/` is a shifted key on some layouts; `f` is the same on all of them.
      combo: "f",
      description: "Focus the browser filter",
      group: "Browser",
      onTrigger: () => filterRef.current?.focus(),
    },
  ])

  const setRef = (id: string) => (el: HTMLElement | null) => {
    if (el) nodeRefs.current.set(id, el)
    else nodeRefs.current.delete(id)
  }

  useScrollToOpened(view.open, (code) => nodeRefs.current.get(areaId(code)))

  return (
    <>
      <FilterInput
        ref={filterRef}
        value={filter}
        onChange={setFilter}
        label="Filter business areas and messages"
      />

      {flatNodes.length === 0 ? (
        <Empty className="py-8">
          <EmptyHeader>
            <EmptyTitle>
              No business areas or messages match “{filter}”
            </EmptyTitle>
          </EmptyHeader>
        </Empty>
      ) : (
        <ul
          role="tree"
          aria-label="e-Repository"
          className="flex flex-col"
          onKeyDown={onKeyDown}
        >
          {viewAreas.map(({ area, groups, expanded: areaOpen }) => (
            <li role="none" key={area.code}>
              <div
                role="treeitem"
                aria-level={1}
                aria-expanded={groups.length > 0 ? areaOpen : undefined}
                aria-selected={activeId === areaId(area.code)}
                tabIndex={activeId === areaId(area.code) ? 0 : -1}
                ref={setRef(areaId(area.code))}
                onClick={() => toggle(area.code)}
                onFocus={() => setFocusedId(areaId(area.code))}
                className="flex cursor-pointer scroll-mt-14 items-center gap-1.5 rounded-md px-1.5 py-1.5 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/30"
              >
                <CaretRightIcon
                  className={cn(
                    "size-3.5 shrink-0 text-muted-foreground transition-transform",
                    areaOpen && "rotate-90",
                    groups.length === 0 && "invisible"
                  )}
                  aria-hidden
                />
                <span className="text-sm font-medium">{area.name}</span>
                <CodeBadge>{area.code}</CodeBadge>
                <span className="ml-auto text-xs text-muted-foreground">
                  {groups.length} message{groups.length === 1 ? "" : "s"}
                </span>
              </div>

              <Disclosure
                collapsed={!areaOpen && !filtering}
                onReveal={() => open(area.code)}
              >
                {area.definition && (
                  <li role="none">
                    <p className="ml-5 px-1.5 py-1 text-xs text-muted-foreground">
                      {area.definition}
                    </p>
                  </li>
                )}
                {groups.map((g) => {
                  const hasMig = g.versions.some((v) =>
                    migIds.has(v.identifier)
                  )
                  const id = groupId(area.code, g.shortCode)
                  return (
                    <li role="none" key={g.shortCode}>
                      <a
                        role="treeitem"
                        aria-level={2}
                        aria-selected={activeId === id}
                        tabIndex={activeId === id ? 0 : -1}
                        ref={setRef(id)}
                        href={hashFor({ name: "message", code: g.shortCode })}
                        onFocus={() => setFocusedId(id)}
                        className="ml-5 flex items-center gap-1.5 rounded-md px-1.5 py-1 text-sm no-underline outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/30"
                      >
                        <span className="font-mono text-xs">{g.label}</span>
                        <CodeBadge>{g.shortCode}</CodeBadge>
                        {hasMig && <MigBadge />}
                        <span className="ml-auto text-xs text-muted-foreground">
                          {g.versions.length} version
                          {g.versions.length === 1 ? "" : "s"}
                        </span>
                      </a>
                    </li>
                  )
                })}
              </Disclosure>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

/**
 * Group container that keeps children in the DOM when collapsed, hidden via
 * `hidden="until-found"` so the browser's native Ctrl-F can locate and reveal
 * them. Reveal fires `beforematch`, which we forward to sync expansion state.
 */
function Disclosure({
  collapsed,
  onReveal,
  children,
}: {
  collapsed: boolean
  onReveal: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLUListElement>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (collapsed) el.setAttribute("hidden", "until-found")
    else el.removeAttribute("hidden")
  }, [collapsed])

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const handler = () => onReveal()
    el.addEventListener("beforematch", handler)
    return () => el.removeEventListener("beforematch", handler)
  }, [onReveal])

  return (
    <ul ref={ref} role="group" className="flex flex-col">
      {children}
    </ul>
  )
}
