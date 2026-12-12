import { useCallback, useEffect, useId, useRef, useState } from "react"
import {
  DownloadSimpleIcon,
  FilesIcon,
  GitDiffIcon,
  PlusIcon,
  TableIcon,
  TrashIcon,
  UploadSimpleIcon,
  WarningIcon,
  XIcon,
} from "@phosphor-icons/react"
import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from "@/components/ui/alert"
import { Button, buttonVariants } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { getMigKey } from "@/core/mig/migKey"
import { shortCodeForIdentifier } from "@/core/erepository/messageIdentifier"
import { makePathOrderResolver } from "@/core/mig/pathOrderResolver"
import { loadAllMigs } from "@/core/storage/migStore"
import { loadLatestRevisionTimes } from "@/core/storage/revisionStore"
import { subscribeStorage } from "@/core/storage/sync"
import {
  loadTrashCount,
  restoreFromTrash,
  trashMig,
} from "@/core/storage/trashStore"
import { resolveMessage } from "@/core/erepository/resolveMessage"
import type {
  ERepository,
  MessageImplementationGuide,
} from "@/core/types/types"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { hashFor, navigate } from "@/app/routes"
import { cn } from "@/lib/utils"
import { CreateMigDialog } from "./CreateMigDialog"
import { ImportDuplicateDialog } from "./ImportDuplicateDialog"
import { MigTable } from "./MigTable"
import { downloadMigs, downloadMigsExcel } from "./downloadMigs"
import { undoToast } from "./undoToast"
import { useMigImport } from "./useMigImport"

export function MigHome({ repo }: { repo: ERepository }) {
  const [migs, setMigs] = useState<MessageImplementationGuide[]>([])
  const [lastModified, setLastModified] = useState<Record<string, number>>({})
  // The selection is of MIG **ids** (see `MigTable`); the toolbar acts on it.
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  // What the open delete confirmation is about: the ids it was asked for, kept
  // apart from `deleteOpen` so the title doesn't change while the dialog closes.
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleteIds, setDeleteIds] = useState<string[]>([])
  const [createOpen, setCreateOpen] = useState(false)
  const [trashCount, setTrashCount] = useState(0)

  const inputRef = useRef<HTMLInputElement>(null)

  const selectedMigs = migs.filter((m) => selected.has(m.id))

  // Export the selection as one Excel workbook (a sheet per MIG), resolving each
  // MIG's ISO message from the repository.
  const exportExcel = () =>
    void downloadMigsExcel(
      selectedMigs,
      migs,
      (m) => resolveMessage(repo, m.messageIdentifier)?.current ?? null
    )

  // Reloads overlap: the mount effect, every cross-tab change, and each import,
  // delete or undo starts one, and nothing sequences them. They read in several
  // steps and IndexedDB promises no ordering between separate transactions, so a
  // reload started earlier can still land later — overwriting the list with a
  // snapshot taken before the write that prompted the newer one. Stamp each
  // reload and let only the newest commit; the losers just drop their result.
  const refreshSeq = useRef(0)
  const refresh = useCallback(() => {
    const seq = ++refreshSeq.current
    loadAllMigs()
      .then(async (loaded) => {
        loaded.sort((a, b) => getMigKey(a).localeCompare(getMigKey(b)))
        const [times, trashed] = await Promise.all([
          loadLatestRevisionTimes(loaded.map((m) => m.id)),
          loadTrashCount(),
        ])
        if (seq !== refreshSeq.current) return
        setMigs(loaded)
        setLastModified(times)
        setTrashCount(trashed)
      })
      .catch((err) => console.error("Failed to load MIGs:", err))
  }, [])

  useEffect(refresh, [refresh])

  // Another tab saved, deleted or trashed a MIG — reload the list rather than
  // keep showing (and acting on) a stale one.
  useEffect(() => subscribeStorage(refresh), [refresh])

  const upload = useMigImport(migs, repo, refresh)

  // Ask to delete: the toolbar passes the selection, the table's Delete key the
  // selection or else its focused row.
  const requestDelete = (ids: string[]) => {
    setDeleteIds(ids)
    setDeleteOpen(true)
  }

  // Targets for delete, resolved against the list, so only MIGs that are
  // actually still there count. A selection survives the refresh a cross-tab
  // change triggers, so it can hold a MIG another tab already deleted;
  // `trashMig` no-ops on it, and counting it would promise a deletion that
  // won't happen (and offer to reverse a deletion this tab never made).
  const deleteTargets = deleteIds
    .map((id) => migs.find((m) => m.id === id))
    .filter((m) => m !== undefined)

  // Undo: put every MIG the delete trashed back, then reload the list. Each
  // restore is its own atomic transaction, so one failing still leaves the rest
  // restored — and a restore of something already back is a no-op.
  const undoDelete = async (ids: string[]) => {
    try {
      await Promise.all(ids.map((id) => restoreFromTrash(id)))
    } catch (err) {
      console.error("Failed to restore MIGs from the Trash:", err)
    }
    refresh()
  }

  const confirmDelete = async () => {
    setDeleteOpen(false)
    if (deleteTargets.length === 0) return

    // Soft delete: move the targets (with their history) to the Trash, where they
    // can be restored or permanently deleted. Snapshot the ids and names now —
    // the refresh below reloads the list without them.
    const ids = deleteTargets.map((m) => m.id)
    const names = deleteTargets.map((m) => `${m.name} ${m.version}`)
    const now = Date.now()
    await Promise.all(ids.map((id) => trashMig(id, now)))
    setSelected(new Set())
    refresh()

    // The Trash link in the header is easy to miss, so say what went there and
    // offer the way back.
    const label = names.length === 1 ? names[0] : `${names.length} MIGs`
    undoToast({
      title: `Moved ${label} to the Trash`,
      description: names.length > 1 ? names.join(", ") : undefined,
      onUndo: () => void undoDelete(ids),
    })
  }

  // Compare needs exactly two MIGs of the same message family (same short code) —
  // a cross-message diff is meaningless. Same family covers different versions.
  const sameFamily =
    selectedMigs.length === 2 &&
    shortCodeForIdentifier(selectedMigs[0].messageIdentifier) ===
      shortCodeForIdentifier(selectedMigs[1].messageIdentifier)
  const compareDisabled = !sameFamily
  const compareHint =
    selectedMigs.length !== 2
      ? "Select exactly two MIGs to compare"
      : !sameFamily
        ? "Select two MIGs of the same message to compare"
        : undefined
  const compareHintId = useId()
  const onCompare = () => {
    if (selectedMigs.length !== 2) return
    navigate({
      name: "compare",
      a: getMigKey(selectedMigs[0]),
      b: getMigKey(selectedMigs[1]),
    })
  }

  const hiddenFileInput = (
    <input
      ref={inputRef}
      type="file"
      accept=".yaml,.yml"
      multiple
      aria-label="MIG YAML file"
      className="sr-only"
      onChange={(e) => {
        if (e.target.files?.length) void upload.importFiles(e.target.files)
        e.target.value = ""
      }}
    />
  )

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4 p-6 xl:max-w-6xl 2xl:max-w-7xl">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto text-base font-semibold tracking-tight">
          Message Implementation Guides
        </h1>
        <a
          href={hashFor({ name: "trash" })}
          className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
        >
          <TrashIcon data-icon="inline-start" aria-hidden />
          Trash{trashCount > 0 ? ` (${trashCount})` : ""}
        </a>
        {/* The e-Repository is a header destination now; what belongs here
            are the two ways a MIG comes to exist. With no MIGs the empty
            state below offers them instead, so they aren't shown twice. */}
        {migs.length > 0 && (
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={() => inputRef.current?.click()}
            >
              <UploadSimpleIcon data-icon="inline-start" aria-hidden />
              Upload MIG
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setCreateOpen(true)}
            >
              <PlusIcon data-icon="inline-start" aria-hidden />
              New MIG
            </Button>
          </>
        )}
        {hiddenFileInput}
      </div>

      <CreateMigDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        repo={repo}
      />

      {upload.errors.length > 0 && (
        <Alert variant="destructive">
          <WarningIcon aria-hidden />
          <AlertTitle>Some entries couldn’t be imported:</AlertTitle>
          <AlertDescription>
            <ul className="list-disc pl-4">
              {upload.errors.map((error, i) => (
                <li key={i} className="break-words">
                  {error}
                </li>
              ))}
            </ul>
          </AlertDescription>
          <AlertAction>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={upload.dismissErrors}
              aria-label="Dismiss import errors"
            >
              <XIcon aria-hidden />
            </Button>
          </AlertAction>
        </Alert>
      )}

      {migs.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FilesIcon aria-hidden />
            </EmptyMedia>
            <EmptyTitle>No MIGs yet</EmptyTitle>
            <EmptyDescription>
              Start a new MIG for a message, or upload a MIG YAML.
            </EmptyDescription>
          </EmptyHeader>
          {/* The header's actions moved to where the eye already is: this is
              the first screen after a repository loads, and the toolbar above
              is easy to miss. Same dialog and hidden file input as up there. */}
          <EmptyContent className="flex-row justify-center">
            <Button size="sm" onClick={() => setCreateOpen(true)}>
              <PlusIcon data-icon="inline-start" aria-hidden />
              New MIG
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => inputRef.current?.click()}
            >
              <UploadSimpleIcon data-icon="inline-start" aria-hidden />
              Upload MIG
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <>
          <div className="flex items-center gap-2">
            <span
              className="mr-auto text-xs text-muted-foreground"
              aria-live="polite"
            >
              {selected.size > 0
                ? `${selected.size} selected`
                : `${migs.length} MIGs`}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={selected.size === 0}
              onClick={() =>
                void downloadMigs(
                  selectedMigs,
                  makePathOrderResolver(repo),
                  migs
                )
              }
            >
              <DownloadSimpleIcon data-icon="inline-start" aria-hidden />
              Download
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={selected.size === 0}
              onClick={exportExcel}
            >
              <TableIcon data-icon="inline-start" aria-hidden />
              Excel
            </Button>
            {/* Wrapper is the trigger: a disabled button doesn't fire hover,
                so the hint has to hang off something around it. There is no
                hint once Compare is enabled — then the tooltip has nothing to
                say, and no popup is rendered. The hint is also the button's
                accessible description, because a disabled button can't be
                focused and the tooltip alone would never reach a keyboard. */}
            <Tooltip>
              <TooltipTrigger render={<span className="inline-flex" />}>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={compareDisabled}
                  aria-describedby={compareHint ? compareHintId : undefined}
                  onClick={onCompare}
                >
                  <GitDiffIcon data-icon="inline-start" aria-hidden />
                  Compare
                </Button>
                {compareHint && (
                  <span id={compareHintId} className="sr-only">
                    {compareHint}
                  </span>
                )}
              </TooltipTrigger>
              {compareHint && <TooltipContent>{compareHint}</TooltipContent>}
            </Tooltip>
            <Button
              variant="destructive"
              size="sm"
              disabled={selected.size === 0}
              onClick={() => requestDelete([...selected])}
            >
              <TrashIcon data-icon="inline-start" aria-hidden />
              Delete
            </Button>
          </div>

          <MigTable
            migs={migs}
            lastModified={lastModified}
            selected={selected}
            onSelectedChange={setSelected}
            onDelete={requestDelete}
          />

          <p className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
            <WarningIcon className="size-3.5 shrink-0" aria-hidden />
            MIGs are stored only in this browser.
            <button
              type="button"
              onClick={() =>
                void downloadMigs(migs, makePathOrderResolver(repo))
              }
              className="rounded-sm text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/30"
            >
              Back up all
            </button>
            regularly — clearing browser data deletes them.
          </p>
        </>
      )}

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={`Delete ${deleteTargets.length} MIG${deleteTargets.length === 1 ? "" : "s"}?`}
        description="They move to the Trash (with their revision history), where you can restore or permanently delete them."
        confirmLabel="Delete"
        destructive
        onConfirm={() => void confirmDelete()}
      />

      <ImportDuplicateDialog
        open={upload.isPending}
        onOpenChange={(open) => {
          if (!open) upload.cancel()
        }}
        duplicates={upload.duplicates}
        onResolve={upload.resolve}
        onMerge={upload.merge}
      />
    </div>
  )
}
