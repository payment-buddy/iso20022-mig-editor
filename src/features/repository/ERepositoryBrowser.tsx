import { useEffect, useState } from "react"
import { ArrowClockwiseIcon } from "@phosphor-icons/react"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { loadAllMigs } from "@/core/storage/migStore"
import type { ERepository } from "@/core/types/types"
import { browseRoute, replaceRoute, type BrowseRoute } from "@/app/routes"
import { BusinessAreasView } from "./BusinessAreasView"
import { MessageSetsView } from "./MessageSetsView"
import type { ViewState } from "./browserView"

type Tab = "areas" | "sets"

const TABS: { id: Tab; label: string }[] = [
  { id: "areas", label: "Business Areas" },
  { id: "sets", label: "Message Sets" },
]

/**
 * The e-Repository browser: the page shell and its two tabs. Each tab is a
 * view of its own (`BusinessAreasView`, `MessageSetsView`); what is on screen
 * — tab, open group, filter — lives in the browse route.
 */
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
