import { useEffect, useRef, useState } from "react"
import {
  CaretDoubleLeftIcon,
  FloppyDiskIcon,
  GitMergeIcon,
  UploadSimpleIcon,
  WarningIcon,
} from "@phosphor-icons/react"
import { resolveMessage } from "@/core/erepository/resolveMessage"
import { elementAtPath } from "@/core/erepository/elementPath"
import { shortCodeForIdentifier } from "@/core/erepository/messageIdentifier"
import { buildPathOrder } from "@/core/mig/serializeMig"
import { diffOverrides, type FieldChange, type PathDiff } from "@/core/mig/diff"
import { applyFieldCopy } from "@/core/mig/copyChange"
import { appendRevision } from "@/core/mig/revisions"
import { loadMigByKey, updateMig } from "@/core/storage/migStore"
import { appendRevisions, loadRevisions } from "@/core/storage/revisionStore"
import type {
  ERepository,
  MessageImplementationGuide,
  MigDocument,
} from "@/core/types/types"
import { hashFor, navigate } from "@/app/routes"
import { PageBreadcrumb } from "@/components/page-breadcrumb"
import { Button } from "@/components/ui/button"
import { parseMigYaml } from "./parseMigYaml"
import { peekPendingMerge, takePendingMerge } from "./pendingMerge"
import { useDiffCardNav } from "./useDiffCardNav"
import { COLS, Cell, Home, Notice } from "./diffView"

/**
 * Merge an uploaded MIG into an existing one. Works
 * like Compare: it diffs the stored target (current) against the uploaded MIG
 * (incoming) side-by-side and lets you copy individual incoming changes into a
 * draft of the current MIG (resolved fields drop out of the diff). Save persists
 * the merged result under the target's key. Only the current side is written;
 * the incoming upload is throwaway. Reached from the import-duplicate "Merge"
 * action (which hands the parsed MIG over) or by uploading on this screen.
 */
export function MigMerge({
  targetKey,
  repo,
}: {
  targetKey: string
  repo: ERepository
}) {
  const [status, setStatus] = useState<"loading" | "ready">("loading")
  const [saved, setSaved] = useState<MessageImplementationGuide | null>(null)
  const [draft, setDraft] = useState<MessageImplementationGuide | null>(null)
  // Pick up an incoming MIG handed off from the import-duplicate "Merge" action,
  // so it isn't re-uploaded. `peek` (not `take`) keeps the initializer pure under
  // StrictMode's double-invoke; the effect below clears the one-shot afterwards.
  // The upload is a parsed document, never adopted: only the target side is
  // written, so the incoming MIG never needs an identity of its own.
  const [incoming, setIncoming] = useState<MigDocument | null>(() =>
    peekPendingMerge(targetKey)
  )
  const [uploadError, setUploadError] = useState<string | null>(null)
  // Save found the target gone from storage — deleted, trashed or displaced by
  // a trash restore in another tab — and wrote nothing.
  const [deletedElsewhere, setDeletedElsewhere] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  // Clear the one-shot handoff now that the initializer has captured it (a module
  // write, not a setState — safe to run in an effect).
  useEffect(() => {
    takePendingMerge(targetKey)
  }, [targetKey])

  useEffect(() => {
    let active = true
    loadMigByKey(targetKey)
      .then((mig) => {
        if (!active) return
        setSaved(mig)
        setDraft(mig)
        setStatus("ready")
      })
      .catch((err) => {
        console.error("Failed to load MIG for merge:", err)
        if (active) setStatus("ready")
      })
    return () => {
      active = false
    }
  }, [targetKey])

  if (status === "loading") return <Notice title="Loading…" />
  if (!saved || !draft) {
    return (
      <Notice title="MIG not found">
        No MIG is stored under “{targetKey}”. Return to <Home /> to pick one to
        merge into.
      </Notice>
    )
  }

  const handleFile = async (file: File) => {
    const { migs, errors } = parseMigYaml(await file.text())
    if (errors.length > 0) return setUpload(null, errors[0])
    if (migs.length === 0) return setUpload(null, "No MIG found in the file.")
    if (migs.length > 1)
      return setUpload(
        null,
        "The file holds several MIGs; upload a single MIG to merge."
      )
    setUpload(migs[0], null)
  }
  const setUpload = (mig: MigDocument | null, error: string | null) => {
    setIncoming(mig)
    setUploadError(error)
  }

  const message = resolveMessage(repo, draft.messageIdentifier)?.current
  const order = message ? buildPathOrder(message.rootElement) : undefined
  const nameFor = (path: string) =>
    message ? elementAtPath(message.rootElement, path)?.name : undefined

  const familyMismatch =
    incoming != null &&
    shortCodeForIdentifier(incoming.messageIdentifier) !==
      shortCodeForIdentifier(draft.messageIdentifier)

  const paths =
    incoming && !familyMismatch
      ? diffOverrides(draft.elementOverrides, incoming.elementOverrides, {
          order,
          nameFor,
        })
      : null
  const dirty = draft !== saved

  // Taking writes into the current draft, so the path must exist in the current
  // MIG's message version — otherwise the merge would create an orphan override.
  const canTake = (path: string) =>
    !message || elementAtPath(message.rootElement, path) !== null

  // Copy one incoming field into the current draft. The field then matches and
  // drops out of the recomputed diff; persistence waits for Save.
  const take = (path: string, field: FieldChange) => {
    if (!incoming) return
    setDraft(applyFieldCopy(incoming, draft, path, field.ref))
  }

  const save = async () => {
    try {
      // An update, never an insert: a target that is no longer stored must not
      // come back (with a history under its dead id) because this screen still
      // held a copy.
      if (!(await updateMig(draft))) {
        setDeletedElsewhere(true)
        return
      }
      // Record the merge in the target's history (when something was actually
      // taken). Seed the pre-merge state as a baseline if there's no history yet,
      // so the "Merged" revision diffs against it.
      if (draft !== saved) {
        const now = Date.now()
        const existing = await loadRevisions(draft.id)
        const seeded =
          existing.length === 0
            ? appendRevision(existing, saved, now)
            : existing
        const merged = appendRevision(seeded, draft, now, "Merged")
        await appendRevisions(draft.id, merged.slice(existing.length))
      }
      navigate({ name: "mig", key: targetKey })
    } catch (err) {
      console.error("Failed to save merged MIG:", err)
    }
  }
  const discard = () => setDraft(saved)

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4 p-6 xl:max-w-6xl 2xl:max-w-7xl">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0 space-y-0.5">
          <PageBreadcrumb
            crumbs={[
              { label: "MIGs", href: hashFor({ name: "home" }) },
              {
                label: `${draft.name} ${draft.version}`,
                href: hashFor({ name: "mig", key: targetKey }),
              },
              { label: "Merge" },
            ]}
          />
          <h1 className="flex min-w-0 items-center gap-2 text-base font-semibold tracking-tight">
            <GitMergeIcon
              className="size-5 shrink-0 text-muted-foreground"
              aria-hidden
            />
            <span className="truncate">
              Merge {draft.name}{" "}
              <span className="font-medium text-muted-foreground">
                {draft.version}
              </span>
            </span>
          </h1>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {dirty && (
            <span className="text-xs text-amber-700 dark:text-amber-500">
              Unsaved merge
            </span>
          )}
          {dirty && (
            <Button variant="outline" size="sm" onClick={discard}>
              Discard
            </Button>
          )}
          {incoming && !familyMismatch && (
            <Button size="sm" disabled={!dirty} onClick={() => void save()}>
              <FloppyDiskIcon data-icon="inline-start" aria-hidden />
              Save
            </Button>
          )}
        </div>
      </div>

      <input
        ref={inputRef}
        type="file"
        accept=".yaml,.yml"
        aria-label="MIG to merge"
        className="sr-only"
        onChange={(e) => {
          if (e.target.files?.[0]) void handleFile(e.target.files[0])
          e.target.value = ""
        }}
      />

      {deletedElsewhere && (
        <Alert>
          This MIG was deleted in another tab. The merge was not saved.
        </Alert>
      )}

      {uploadError && <Alert>{uploadError}</Alert>}

      {!incoming ? (
        <div className="flex flex-col items-start gap-2 rounded-md border border-dashed border-border p-6">
          <p className="text-sm text-muted-foreground">
            Upload a MIG of the same message family to merge into{" "}
            <span className="font-medium text-foreground">
              {draft.name} {draft.version}
            </span>
            . You’ll copy changes across field by field.
          </p>
          <Button size="sm" onClick={() => inputRef.current?.click()}>
            <UploadSimpleIcon data-icon="inline-start" aria-hidden />
            Upload MIG to merge
          </Button>
        </div>
      ) : familyMismatch ? (
        <Alert>
          That MIG targets {incoming.messageIdentifier}, a different message
          family than {draft.messageIdentifier}. Upload a MIG of the same family
          to merge.
        </Alert>
      ) : !paths || paths.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          The uploaded MIG ({incoming.name} {incoming.version}) has no
          differences from this one — nothing to merge.
        </p>
      ) : (
        <MergePanel paths={paths} canTake={canTake} onTake={take} />
      )}
    </div>
  )
}

function MergePanel({
  paths,
  canTake,
  onTake,
}: {
  paths: PathDiff[]
  canTake: (path: string) => boolean
  onTake: (path: string, field: FieldChange) => void
}) {
  const { containerRef, cardRefs, onKeyDown } = useDiffCardNav()

  return (
    <div
      ref={containerRef}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className="flex flex-col gap-3 outline-none"
    >
      {/* Column headers: current (target, left) vs incoming (right) sit above the
          table like a label for each column. */}
      <div className={`${COLS} -mb-1 text-sm font-semibold tracking-tight`}>
        <div className="truncate pb-1.5">Current</div>
        <div />
        <div className="truncate pb-1.5">Incoming</div>
      </div>

      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>
          {paths.length === 1
            ? "1 element differs"
            : `${paths.length} elements differ`}
        </span>
        <span className="hidden sm:inline">
          <kbd className="rounded border px-1">j</kbd>/
          <kbd className="rounded border px-1">k</kbd> to step · hover a row to
          take the incoming value
        </span>
      </div>

      <div className="flex flex-col overflow-hidden rounded-md border">
        {paths.map((p, i) => (
          <ElementCard
            key={p.path}
            diff={p}
            disabled={!canTake(p.path)}
            onTake={onTake}
            ref={(el) => {
              cardRefs.current[i] = el
            }}
          />
        ))}
      </div>
    </div>
  )
}

function ElementCard({
  diff,
  disabled,
  onTake,
  ref,
}: {
  diff: PathDiff
  disabled: boolean
  onTake: (path: string, field: FieldChange) => void
  ref: (el: HTMLElement | null) => void
}) {
  return (
    <section
      ref={ref}
      tabIndex={0}
      aria-label={diff.name}
      className="group/card border-b outline-none last:border-b-0 focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:ring-inset"
    >
      <header className="flex items-center gap-2 border-b bg-muted/40 px-3 py-1.5">
        <span className="text-sm font-medium">{diff.name}</span>
        <code
          title={diff.path}
          className="truncate text-[0.625rem] text-muted-foreground"
        >
          {diff.path}
        </code>
        {disabled && (
          <span className="ml-auto shrink-0 text-xs font-medium text-amber-700 dark:text-amber-500">
            not in current version
          </span>
        )}
      </header>
      <div className="flex flex-col divide-y">
        {diff.fields.map((f) => (
          <div key={f.label} className={`group ${COLS}`}>
            <Cell change={f} side="a" />
            <div className="flex items-center justify-center border-x bg-muted/10 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible/card:opacity-100 focus-within:opacity-100">
              <button
                type="button"
                onClick={() => onTake(diff.path, f)}
                disabled={disabled}
                aria-label={
                  disabled
                    ? `Can’t take ${f.label}: this version has no element at this path`
                    : `Take incoming ${f.label}`
                }
                title={
                  disabled
                    ? "This version has no element at this path"
                    : "Take incoming value"
                }
                className="rounded p-0.5 text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring/40 disabled:pointer-events-none disabled:opacity-30"
              >
                <CaretDoubleLeftIcon className="size-3.5" aria-hidden />
              </button>
            </div>
            <Cell change={f} side="b" />
          </div>
        ))}
      </div>
    </section>
  )
}

function Alert({ children }: { children: React.ReactNode }) {
  return (
    <div
      role="alert"
      className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
    >
      <WarningIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <p>{children}</p>
    </div>
  )
}
