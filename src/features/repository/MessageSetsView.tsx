import { useMemo, useRef } from "react"
import { CaretRightIcon } from "@phosphor-icons/react"
import { CodeBadge } from "@/components/badges"
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { baseName } from "@/core/erepository/messageGroups"
import type { ERepository } from "@/core/types/types"
import { hashFor } from "@/app/routes"
import { useKeymap } from "@/app/keymap"
import { cn } from "@/lib/utils"
import { FilterInput, MigBadge } from "./BrowserParts"
import {
  matches,
  useExpansion,
  useScrollToOpened,
  type ViewState,
} from "./browserView"

/** The Message Sets tab: each set a disclosure over its member messages. */
export function MessageSetsView({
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
    {
      // `/` is a shifted key on some layouts; `f` is the same on all of them.
      combo: "f",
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
