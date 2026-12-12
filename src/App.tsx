import { useEffect, useState } from "react"
import { SpinnerGapIcon } from "@phosphor-icons/react"
import { AppShell } from "@/app/AppShell"
import { ConnectionScreen } from "@/app/ConnectionScreen"
import { ErrorBoundary } from "@/app/ErrorBoundary"
import { RecoveryScreen } from "@/app/RecoveryScreen"
import { ResetScreen } from "@/app/ResetScreen"
import { RouteView } from "@/app/RouteView"
import { useRoute } from "@/app/useRoute"
import { GlobalSearch } from "@/features/search/GlobalSearch"
import { RepositoryUpload } from "@/features/repository/RepositoryUpload"
import { subscribeConnection, type ConnectionEvent } from "@/core/storage/db"
import { loadERepository } from "@/core/storage/eRepositoryStore"
import type { ERepository } from "@/core/types/types"

type Gate =
  | { phase: "loading" }
  | { phase: "upload" }
  // re-uploading while a repo is already loaded; keep it so Cancel can restore it
  | { phase: "updating"; current: ERepository }
  | { phase: "ready"; repo: ERepository }
  // IndexedDB couldn't be opened — show the recovery screen, not the upload flow
  // (which would just fail to persist again).
  | { phase: "error"; error: unknown }

export function App() {
  const [gate, setGate] = useState<Gate>({ phase: "loading" })
  // What another tab has done to the database connection, if anything.
  const [connection, setConnection] = useState<ConnectionEvent | null>(null)
  const route = useRoute()

  useEffect(() => {
    let active = true
    // Before the first read, so the wait it may run into is announced.
    const unsubscribe = subscribeConnection(setConnection)
    loadERepository()
      .then((repo) => {
        if (!active) return
        setGate(repo ? { phase: "ready", repo } : { phase: "upload" })
      })
      .catch((err) => {
        console.error("Failed to read stored e-Repository:", err)
        if (active) setGate({ phase: "error", error: err })
      })
    return () => {
      active = false
      unsubscribe()
    }
  }, [])

  // "Secret" maintenance page — handled before the repo gate so it works even
  // while loading, or when the database can't be opened at all. Reachable only
  // by typing the `#reset` URL; never linked from the UI.
  if (route.name === "reset") {
    return <ResetScreen />
  }

  // A newer tab took the database: this one can't save any more, whatever it
  // was showing. Ahead of every other screen — none of them works now.
  if (connection === "upgraded" || connection === "deleted") {
    return <ConnectionScreen event={connection} />
  }

  if (gate.phase === "loading") {
    // The read is queued behind an older tab; it finishes when that tab goes.
    if (connection === "blocked") return <ConnectionScreen event="blocked" />
    return (
      <div className="flex min-h-svh items-center justify-center">
        <SpinnerGapIcon
          className="size-6 animate-spin text-muted-foreground"
          aria-hidden
        />
        <span className="sr-only">Loading…</span>
      </div>
    )
  }

  if (gate.phase === "error") {
    return <RecoveryScreen error={gate.error} />
  }

  if (gate.phase === "upload" || gate.phase === "updating") {
    return (
      <RepositoryUpload
        onLoaded={(repo) => setGate({ phase: "ready", repo })}
        onCancel={
          gate.phase === "updating"
            ? () => setGate({ phase: "ready", repo: gate.current })
            : undefined
        }
      />
    )
  }

  return (
    <AppShell route={route} headerExtra={<GlobalSearch repo={gate.repo} />}>
      {/* Inside the shell, so a screen that throws leaves the header — and the
          loaded repository — standing, and the nav still works. */}
      <ErrorBoundary>
        <RouteView
          route={route}
          repo={gate.repo}
          onUpdateRepository={() =>
            setGate({ phase: "updating", current: gate.repo })
          }
        />
      </ErrorBoundary>
    </AppShell>
  )
}

export default App
