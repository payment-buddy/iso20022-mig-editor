import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react"
import {
  ArrowClockwiseIcon,
  CaretRightIcon,
  MagnifyingGlassIcon,
} from "@phosphor-icons/react"
import { AccentBadge, CodeBadge } from "@/components/badges"
import { Button } from "@/components/ui/button"
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  baseName,
  groupMessages,
  type MessageGroup,
} from "@/core/erepository/messageGroups"
import { loadAllMigs } from "@/core/storage/migStore"
import type { BusinessArea, ERepository } from "@/core/types/types"
import {
  browseRoute,
  hashFor,
  replaceRoute,
  type BrowseRoute,
} from "@/app/routes"
import { useKeymap } from "@/app/keymap"
import { cn } from "@/lib/utils"

type Tab = "areas" | "sets"

const TABS: { id: Tab; label: string }[] = [
  { id: "areas", label: "Business Areas" },
  { id: "sets", label: "Message Sets" },
]

/**
 * A view's share of the browse route: the group last expanded and the filter.
 * Both are written back with `replaceRoute`, so the address always describes
 * what is on screen and Back from a message restores it.
 */
interface ViewState {
  open?: string | undefined
  q: string
  onChange: (open: string | undefined, q: string) => void
}

/**
 * Expansion for one view. Several groups can be open at once, but the URL has
 * room for one — the one last expanded, which is where the user was looking.
 * So the set lives here, seeded from the route, and reports which group the
 * route should name after each toggle.
 */
function useExpansion(open: string | undefined) {
  const [expanded, setExpanded] = useState<Set<string>>(
    () => new Set(open ? [open] : [])
  )
  // The route can name another group while this view stays mounted (a link to
  // `#browse?area=…` followed from the palette, say) — open that one too.
  const [seenOpen, setSeenOpen] = useState(open)
  if (open !== seenOpen) {
    setSeenOpen(open)
    if (open && !expanded.has(open)) setExpanded(new Set(expanded).add(open))
  }

  /** Flip `id`; returns the group the route should now name. */
  const toggle = (id: string): string | undefined => {
    const next = new Set(expanded)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setExpanded(next)
    // Closing falls back to the one opened before it, if any is still open.
    return next.has(id) ? id : [...next].at(-1)
  }

  return { expanded, toggle }
}

/** Bring the group a link (or Back) named into view, once, on arrival. */
function useScrollToOpened(
  open: string | undefined,
  elementFor: (id: string) => HTMLElement | undefined
) {
  const initial = useRef({ open, elementFor })
  useEffect(() => {
    const { open, elementFor } = initial.current
    // Optional call: jsdom has no layout, and so no `scrollIntoView`.
    if (open) elementFor(open)?.scrollIntoView?.({ block: "start" })
  }, [])
}

export function ERepositoryBrowser({
  repo,
  route,
  onUpdateRepository,
  migMessageIds,
}: {
  repo: ERepository
  /** The browse route: which tab, which group is open, the filter. */
  route: BrowseRoute
  /** Re-upload a newer e-Repository file (page header action). */
  onUpdateRepository: () => void
  /**
   * Message identifiers that already have a MIG; used to flag messages. When
   * omitted, the browser loads them from storage.
   */
  migMessageIds?: Set<string>
}) {
  const tab: Tab = route.tab ?? "areas"
  const view: ViewState = {
    open: route.open,
    q: route.q ?? "",
    onChange: (open, q) => replaceRoute(browseRoute(tab, open, q)),
  }
  const [loadedMigIds, setLoadedMigIds] = useState<Set<string>>(() => new Set())

  // Load MIG'd message identifiers from storage unless the caller supplied them.
  const usingProvidedMigIds = migMessageIds !== undefined
  useEffect(() => {
    if (usingProvidedMigIds) return
    let active = true
    loadAllMigs()
      .then((migs) => {
        if (active)
          setLoadedMigIds(new Set(migs.map((m) => m.messageIdentifier)))
      })
      .catch((err) => console.error("Failed to load MIGs for badges:", err))
    return () => {
      active = false
    }
  }, [usingProvidedMigIds])

  const migIds = migMessageIds ?? loadedMigIds

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4 p-6 xl:max-w-4xl 2xl:max-w-5xl">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-base font-semibold tracking-tight">e-Repository</h1>
        <Button variant="outline" size="sm" onClick={onUpdateRepository}>
          <ArrowClockwiseIcon data-icon="inline-start" aria-hidden />
          Update e-Repository
        </Button>
      </div>

      <Tabs
        value={tab}
        // Each tab has its own groups and filter, so switching starts clean.
        onValueChange={(value) => replaceRoute(browseRoute(value as Tab))}
        className="gap-4"
      >
        <TabsList
          variant="line"
          aria-label="e-Repository views"
          // Both views are cheap to render, so follow-focus selection (what the
          // hand-rolled tab bar did) beats requiring a separate Enter/Space.
          activateOnFocus
          className="w-full justify-start rounded-none border-b border-border p-0"
        >
          {TABS.map(({ id, label }) => (
            <TabsTrigger
              key={id}
              value={id}
              className="h-full flex-none px-3 text-sm group-data-horizontal/tabs:after:bottom-0"
            >
              {label}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="areas" className="flex flex-col gap-4">
          <BusinessAreasView repo={repo} migIds={migIds} view={view} />
        </TabsContent>
        <TabsContent value="sets" className="flex flex-col gap-4">
          <MessageSetsView repo={repo} migIds={migIds} view={view} />
        </TabsContent>
      </Tabs>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Business Areas
// ---------------------------------------------------------------------------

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

function matches(text: string, q: string) {
  return text.toLowerCase().includes(q)
}

function BusinessAreasView({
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

  const onKeyDown = (e: ReactKeyboardEvent<HTMLUListElement>) => {
    if (!activeId) return
    const idx = flatNodes.findIndex((n) => n.id === activeId)
    if (idx < 0) return
    const node = flatNodes[idx]

    switch (e.key) {
      case "ArrowDown":
        e.preventDefault()
        if (idx < flatNodes.length - 1) focusNode(flatNodes[idx + 1].id)
        break
      case "ArrowUp":
        e.preventDefault()
        if (idx > 0) focusNode(flatNodes[idx - 1].id)
        break
      case "Home":
        e.preventDefault()
        focusNode(flatNodes[0].id)
        break
      case "End":
        e.preventDefault()
        focusNode(flatNodes[flatNodes.length - 1].id)
        break
      case "ArrowRight":
        e.preventDefault()
        if (node.kind === "area" && node.hasChildren) {
          if (!node.expanded) open(node.areaCode)
          else if (idx < flatNodes.length - 1) focusNode(flatNodes[idx + 1].id)
        }
        break
      case "ArrowLeft":
        e.preventDefault()
        if (node.kind === "area" && node.expanded) {
          toggle(node.areaCode)
        } else if (node.kind === "group") {
          focusNode(areaId(node.areaCode))
        }
        break
      case " ":
        e.preventDefault()
        if (node.kind === "area") toggle(node.areaCode)
        break
      case "Enter":
        if (node.kind === "area") {
          e.preventDefault()
          toggle(node.areaCode)
        }
        // groups are <a href> — let the browser follow the link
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

// ---------------------------------------------------------------------------
// Message Sets
// ---------------------------------------------------------------------------

function MessageSetsView({
  repo,
  migIds,
  view,
}: {
  repo: ERepository
  migIds: Set<string>
  view: ViewState
}) {
  const sets = useMemo(() => repo.messageSets ?? [], [repo.messageSets])

  // Resolve member identifiers to their message names for display/filtering.
  const messageNames = useMemo(() => {
    const names = new Map<string, string>()
    for (const area of repo.businessAreas)
      for (const msg of area.messages)
        names.set(msg.identifier, baseName(msg.name))
    return names
  }, [repo.businessAreas])

  const filter = view.q
  const setFilter = (q: string) => view.onChange(view.open, q)
  const { expanded, toggle: toggleExpanded } = useExpansion(view.open)
  const filterRef = useRef<HTMLInputElement>(null)
  const setRefs = useRef(new Map<string, HTMLElement>())

  useScrollToOpened(view.open, (name) => setRefs.current.get(name))

  const q = filter.trim().toLowerCase()
  const filtering = q !== ""

  // While filtering, show matching sets fully expanded; otherwise honor the
  // per-set toggle. A set matches on its name/definition or any member id.
  const shown = useMemo(() => {
    if (!filtering)
      return sets.map((set) => ({ set, open: expanded.has(set.name) }))
    return sets
      .filter(
        (s) =>
          matches(s.name, q) ||
          matches(s.definition, q) ||
          s.messageIdentifiers.some(
            (id) => matches(id, q) || matches(messageNames.get(id) ?? "", q)
          )
      )
      .map((set) => ({ set, open: true }))
  }, [sets, filtering, q, expanded, messageNames])

  const toggle = (name: string) => view.onChange(toggleExpanded(name), filter)

  useKeymap([
    {
      combo: "/",
      description: "Focus the message-set filter",
      group: "Browser",
      onTrigger: () => filterRef.current?.focus(),
    },
  ])

  if (sets.length === 0) {
    return (
      <Empty className="py-8">
        <EmptyHeader>
          <EmptyTitle>This e-Repository has no message sets</EmptyTitle>
        </EmptyHeader>
      </Empty>
    )
  }

  return (
    <>
      <FilterInput
        ref={filterRef}
        value={filter}
        onChange={setFilter}
        label="Filter message sets"
      />

      {shown.length === 0 ? (
        <Empty className="py-8">
          <EmptyHeader>
            <EmptyTitle>No message sets match “{filter}”</EmptyTitle>
          </EmptyHeader>
        </Empty>
      ) : (
        <ul className="flex flex-col">
          {shown.map(({ set, open }) => {
            const migCount = set.messageIdentifiers.filter((id) =>
              migIds.has(id)
            ).length
            return (
              <li key={set.name}>
                <button
                  type="button"
                  aria-expanded={open}
                  ref={(el) => {
                    if (el) setRefs.current.set(set.name, el)
                    else setRefs.current.delete(set.name)
                  }}
                  onClick={() => toggle(set.name)}
                  className="flex w-full scroll-mt-14 items-center gap-1.5 rounded-md px-1.5 py-1.5 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/30"
                >
                  <CaretRightIcon
                    className={cn(
                      "size-3.5 shrink-0 text-muted-foreground transition-transform",
                      open && "rotate-90"
                    )}
                    aria-hidden
                  />
                  <span className="min-w-0 text-sm font-medium">
                    {set.name}
                  </span>
                  {migCount > 0 && <MigBadge>{migCount} MIG</MigBadge>}
                  <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                    {set.messageIdentifiers.length} message
                    {set.messageIdentifiers.length === 1 ? "" : "s"}
                  </span>
                </button>

                {open && (
                  <div className="mb-1 ml-5">
                    {set.definition && (
                      <p className="px-1.5 py-1 text-xs text-muted-foreground">
                        {set.definition}
                      </p>
                    )}
                    <ul className="flex flex-col">
                      {set.messageIdentifiers.map((id) => (
                        <li key={id}>
                          <a
                            href={hashFor({ name: "message", code: id })}
                            className="flex items-center gap-1.5 rounded-md px-1.5 py-1 text-sm no-underline outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/30"
                          >
                            <span className="font-mono text-xs">
                              {messageNames.get(id) ?? id}
                            </span>
                            <CodeBadge>{id}</CodeBadge>
                            {migIds.has(id) && <MigBadge />}
                          </a>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </>
  )
}

// ---------------------------------------------------------------------------
// Shared bits
// ---------------------------------------------------------------------------

function FilterInput({
  ref,
  value,
  onChange,
  label,
}: {
  ref: React.Ref<HTMLInputElement>
  value: string
  onChange: (v: string) => void
  label: string
}) {
  return (
    <div className="relative">
      <MagnifyingGlassIcon
        className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden
      />
      <input
        ref={ref}
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={`${label}…  ( / )`}
        aria-label={label}
        className="h-8 w-full rounded-md border border-border bg-transparent pr-2 pl-8 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
      />
    </div>
  )
}

/** "A MIG exists for this" — the one accent-coloured marker in the browser. */
function MigBadge({ children = "MIG" }: { children?: ReactNode }) {
  return <AccentBadge>{children}</AccentBadge>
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
