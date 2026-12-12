import { useEffect, useMemo, useState, type ReactNode } from "react"
import {
  ArrowCounterClockwiseIcon,
  ClockCounterClockwiseIcon,
  WarningIcon,
} from "@phosphor-icons/react"
import { diffOverrides, renderSide, type PathDiff } from "@/core/mig/diff"
import { appendRevision, type Revision } from "@/core/mig/revisions"
import { resolveMessage } from "@/core/erepository/resolveMessage"
import { elementAtPath } from "@/core/erepository/elementPath"
import { buildPathOrder } from "@/core/mig/serializeMig"
import { loadMigByKey, updateMig } from "@/core/storage/migStore"
import { appendRevisions, loadRevisions } from "@/core/storage/revisionStore"
import type {
  ERepository,
  MessageImplementationGuide,
} from "@/core/types/types"
import { hashFor, navigate } from "@/app/routes"
import { PageBreadcrumb } from "@/components/page-breadcrumb"
import { Alert, AlertTitle } from "@/components/ui/alert"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { cn } from "@/lib/utils"
import { formatLocalDateTime } from "@/lib/datetime"

/**
 * Revision history for one MIG. Lists the MIG's
 * auto-saved revisions (newest first); selecting one shows the semantic diff of
 * that revision vs the current state (what reverting would undo) via
 * `compareMigs`. Revert restores the revision's document content under the
 * current identity, records a "Reverted" revision, and returns to the editor.
 */
export function MigHistory({
  migKey,
  repo,
}: {
  migKey: string
  repo: ERepository
}) {
  const [status, setStatus] = useState<"loading" | "ready">("loading")
  const [mig, setMig] = useState<MessageImplementationGuide | null>(null)
  const [revisions, setRevisions] = useState<Revision[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [revertTarget, setRevertTarget] = useState<Revision | null>(null)
  // A revert found the MIG gone from storage — deleted, trashed or displaced by
  // a trash restore in another tab — and wrote nothing.
  const [deletedElsewhere, setDeletedElsewhere] = useState(false)

  useEffect(() => {
    let active = true
    // The route carries the human key; history is keyed by the MIG's stable id.
    loadMigByKey(migKey)
      .then(async (m) => {
        const revs = m ? await loadRevisions(m.id) : []
        if (!active) return
        setMig(m)
        setRevisions(revs)
        setSelectedId(revs.length > 0 ? revs[revs.length - 1].id : null)
        setStatus("ready")
      })
      .catch((err) => {
        console.error("Failed to load history:", err)
        if (active) setStatus("ready")
      })
    return () => {
      active = false
    }
  }, [migKey])

  // Schema (document) order + element-name lookup for the diff — resolve the
  // MIG's message once.
  const { order, nameFor } = useMemo(() => {
    const root = mig
      ? resolveMessage(repo, mig.messageIdentifier)?.current?.rootElement
      : undefined
    return {
      order: root ? buildPathOrder(root) : undefined,
      nameFor: root
        ? (path: string) => elementAtPath(root, path)?.name
        : undefined,
    }
  }, [repo, mig])

  if (status === "loading") return <Notice title="Loading…" />
  if (!mig) {
    return (
      <Notice title="MIG not found">
        No MIG is stored under “{migKey}”. Return to <Home /> to see your MIGs.
      </Notice>
    )
  }

  const ordered = [...revisions].reverse() // newest first
  // Diff a revision against its predecessor — i.e. what *changed at* that
  // revision (a merge, an edit burst, a revert). The oldest revision has no
  // predecessor, so it's the initial snapshot.
  const selectedIndex = revisions.findIndex((r) => r.id === selectedId)
  const selected = selectedIndex >= 0 ? revisions[selectedIndex] : null
  const previous = selectedIndex > 0 ? revisions[selectedIndex - 1] : null
  const paths =
    selected && previous
      ? diffOverrides(
          previous.mig.elementOverrides,
          selected.mig.elementOverrides,
          { order, nameFor }
        )
      : null

  const revert = async (rev: Revision) => {
    // Restore the revision's content but keep the current identity — the stable
    // id above all, so the record, its history and its children stay attached.
    const restored: MessageImplementationGuide = {
      ...rev.mig,
      id: mig.id,
      name: mig.name,
      version: mig.version,
    }
    // An update, never an insert: a MIG that is no longer stored must not come
    // back because its history was still open here.
    if (!(await updateMig(restored))) {
      setDeletedElsewhere(true)
      return
    }
    await appendRevisions(mig.id, [
      appendRevision(revisions, restored, Date.now(), "Reverted").at(-1)!,
    ])
    navigate({ name: "mig", key: migKey })
  }

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4 p-6 xl:max-w-6xl 2xl:max-w-7xl">
      <div className="space-y-0.5">
        <PageBreadcrumb
          crumbs={[
            { label: "MIGs", href: hashFor({ name: "home" }) },
            {
              label: `${mig.name} ${mig.version}`,
              href: hashFor({ name: "mig", key: migKey }),
            },
            { label: "History" },
          ]}
        />
        <h1 className="flex items-center gap-2 text-base font-semibold tracking-tight">
          <ClockCounterClockwiseIcon
            className="size-5 text-muted-foreground"
            aria-hidden
          />
          Revision history
        </h1>
      </div>

      {deletedElsewhere && (
        <Alert variant="warning">
          <WarningIcon aria-hidden />
          <AlertTitle>
            This MIG was deleted in another tab. It was not reverted.
          </AlertTitle>
        </Alert>
      )}

      {revisions.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ClockCounterClockwiseIcon aria-hidden />
            </EmptyMedia>
            <EmptyTitle>No revisions yet</EmptyTitle>
            <EmptyDescription>
              Edits you make in the editor are snapshotted here automatically.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="grid gap-4 md:grid-cols-[minmax(0,18rem)_1fr]">
          <ul aria-label="Revisions" className="flex flex-col gap-1">
            {ordered.map((rev) => (
              <li key={rev.id}>
                <RevisionRow
                  rev={rev}
                  selected={rev.id === selectedId}
                  onSelect={() => setSelectedId(rev.id)}
                  onRevert={() => setRevertTarget(rev)}
                />
              </li>
            ))}
          </ul>
          <div className="min-w-0">
            {paths ? (
              <DiffView paths={paths} />
            ) : selected && !previous ? (
              <p className="text-sm text-muted-foreground">
                Initial snapshot — there's no earlier revision to compare
                against.
              </p>
            ) : null}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={revertTarget !== null}
        onOpenChange={(open) => !open && setRevertTarget(null)}
        title="Revert to this revision?"
        description="This replaces the current MIG content with the selected revision. It's recorded as a new revision, so you can revert again."
        confirmLabel="Revert"
        onConfirm={() => {
          if (revertTarget) void revert(revertTarget)
        }}
      />
    </div>
  )
}

function RevisionRow({
  rev,
  selected,
  onSelect,
  onRevert,
}: {
  rev: Revision
  selected: boolean
  onSelect: () => void
  onRevert: () => void
}) {
  return (
    <div
      className={cn(
        "flex items-start gap-2 rounded-md border px-3 py-2",
        selected
          ? "border-border bg-muted/60"
          : "border-transparent hover:bg-muted/40"
      )}
    >
      <button
        type="button"
        onClick={onSelect}
        className="min-w-0 flex-1 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
      >
        <div className="text-xs font-medium">{formatLocalDateTime(rev.at)}</div>
        <div className="truncate text-xs text-muted-foreground">
          {rev.summary}
        </div>
      </button>
      <button
        type="button"
        onClick={onRevert}
        className="flex shrink-0 items-center gap-1 rounded-sm text-[0.625rem] text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/30"
      >
        <ArrowCounterClockwiseIcon className="size-3" aria-hidden />
        Revert
      </button>
    </div>
  )
}

/** Read-only diff of a revision vs its predecessor — the before (left) / after
 *  (right) of what changed at that revision. */
function DiffView({ paths }: { paths: PathDiff[] }) {
  if (paths.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No changes in this revision.
      </p>
    )
  }
  const value = (v: string | null) =>
    v === null ? (
      <span className="text-muted-foreground/70 italic">inherits</span>
    ) : (
      v
    )
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-3 px-3 text-[0.625rem] tracking-wide text-muted-foreground uppercase">
        <span>Before</span>
        <span>This revision</span>
      </div>
      {paths.map((p) => (
        <section key={p.path} className="rounded-md border border-border">
          <header className="flex items-center gap-2 border-b border-border bg-muted/40 px-3 py-1.5">
            <span className="text-sm font-medium">{p.name}</span>
            <code
              title={p.path}
              className="truncate text-[0.625rem] text-muted-foreground"
            >
              {p.path}
            </code>
          </header>
          <div className="flex flex-col divide-y divide-border">
            {p.fields.map((f) => (
              <div key={f.label} className="px-3 py-1.5">
                <div className="text-xs text-muted-foreground">{f.label}</div>
                <div className="grid grid-cols-2 gap-3 text-sm break-words">
                  <div>{value(renderSide(f.ref, f.a))}</div>
                  <div>{value(renderSide(f.ref, f.b))}</div>
                </div>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}

function Notice({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-2 p-6 xl:max-w-4xl">
      <h1 className="text-base font-semibold tracking-tight">{title}</h1>
      {children && <p className="text-sm text-muted-foreground">{children}</p>}
    </div>
  )
}

function Home() {
  return (
    <a
      href={hashFor({ name: "home" })}
      className="text-primary underline-offset-4 hover:underline"
    >
      Home
    </a>
  )
}
