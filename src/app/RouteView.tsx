import { useEffect } from "react"
import { ERepositoryBrowser } from "@/features/repository/ERepositoryBrowser"
import { MessageExplorer } from "@/features/repository/MessageExplorer"
import { MigHome } from "@/features/mig/MigHome"
import { MigEditor } from "@/features/mig/MigEditor"
import { MigHistory } from "@/features/mig/MigHistory"
import { MigCompare } from "@/features/mig/MigCompare"
import { MigMerge } from "@/features/mig/MigMerge"
import { MigTrash } from "@/features/mig/MigTrash"
import type { ERepository } from "@/core/types/types"
import { NotFoundScreen } from "./NotFoundScreen"
import type { Route } from "./routes"
import { titleFor } from "./titleFor"

/** Maps the current route to its screen. */
export function RouteView({
  route,
  repo,
  onUpdateRepository,
}: {
  route: Route
  repo: ERepository
  onUpdateRepository: () => void
}) {
  // One title per route, so tabs, history entries and bookmarks say where they
  // lead instead of all reading the app's name.
  const title = titleFor(route, repo)
  useEffect(() => {
    document.title = title
  }, [title])

  switch (route.name) {
    case "home":
      return <MigHome repo={repo} />
    case "browse":
      return (
        <ERepositoryBrowser
          repo={repo}
          route={route}
          onUpdateRepository={onUpdateRepository}
        />
      )
    case "message":
      return (
        <MessageExplorer
          repo={repo}
          code={route.code}
          selectPath={route.path}
        />
      )
    case "mig":
      // Keyed so switching MIGs remounts with a fresh load state.
      return (
        <MigEditor
          key={route.key}
          migKey={route.key}
          repo={repo}
          selectPath={route.path}
        />
      )
    case "history":
      return <MigHistory key={route.key} migKey={route.key} repo={repo} />
    case "compare":
      return <MigCompare keyA={route.a} keyB={route.b} repo={repo} />
    case "merge":
      return <MigMerge key={route.key} targetKey={route.key} repo={repo} />
    case "trash":
      return <MigTrash />
    case "reset":
      // Intercepted in App before the repo gate; never rendered here.
      return null
    case "notFound":
      return <NotFoundScreen hash={route.hash} />
  }
}
