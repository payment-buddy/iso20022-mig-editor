import {
  type KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react"
import {
  CaretDownIcon,
  CaretUpIcon,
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
import {
  duplicateKeysOf,
  type DuplicateResolution,
  migsForResolution,
  rejectRepeatedKeys,
  type SourcedDocument,
} from "@/core/mig/importDuplicates"
import { adoptMigDocuments } from "@/core/mig/migDocument"
import { normalizeMig } from "@/core/mig/normalizeMig"
import { makePathOrderResolver } from "@/core/mig/pathOrderResolver"
import { loadAllMigs, saveMig } from "@/core/storage/migStore"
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
  MigDocument,
} from "@/core/types/types"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { hashFor, navigate } from "@/app/routes"
import { formatLocalDateTime } from "@/lib/datetime"
import { cn } from "@/lib/utils"
import { CreateMigDialog } from "./CreateMigDialog"
import { parseMigYaml } from "./parseMigYaml"
import { ImportDuplicateDialog } from "./ImportDuplicateDialog"
import { setPendingMerge } from "./pendingMerge"
import { downloadMigs, downloadMigsExcel } from "./downloadMigs"
import { undoToast } from "./undoToast"

type PendingImport = {
  incoming: MigDocument[]
  duplicateKeys: Set<string>
  errors: string[]
}

const clamp = (n: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, n))

/** Sortable columns and the direction each one starts in on first click. */
type SortCol = "name" | "version" | "message" | "modified"
const SORT_DEFAULT_DIR: Record<SortCol, 1 | -1> = {
  name: 1,
  version: 1,
  message: 1,
  modified: -1,
}

/**
 * The MIG an import should open in the editor, if any: uploading a single MIG
 * lands in it, whether it was new, overwrote a stored one, or came in
 * version-bumped as a new identity. `toSave` is what the resolution actually
 * persists, so a skipped duplicate (nothing saved) stays on the list.
 */
function openKeyForImport(
  incoming: MigDocument[],
  toSave: MigDocument[],
  problems: string[]
): string | undefined {
  if (incoming.length !== 1 || toSave.length !== 1 || problems.length > 0) {
    return undefined
  }
  return getMigKey(toSave[0])
}

function idsBetween(ids: string[], a: string, b: string): string[] {
  const i = ids.indexOf(a)
  const j = ids.indexOf(b)
  if (i < 0 || j < 0) return []
  return i <= j ? ids.slice(i, j + 1) : ids.slice(j, i + 1)
}

export function MigHome({ repo }: { repo: ERepository }) {
  const [migs, setMigs] = useState<MessageImplementationGuide[]>([])
  const [lastModified, setLastModified] = useState<Record<string, number>>({})
  const [sort, setSort] = useState<{ col: SortCol; dir: 1 | -1 }>({
    col: "name",
    dir: 1,
  })
  // Selection and focus track MIG **ids** — a rename in another tab must not
  // drop the row out of the selection.
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [focusedId, setFocusedId] = useState<string | null>(null)
  const [anchorId, setAnchorId] = useState<string | null>(null)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [trashCount, setTrashCount] = useState(0)
  const [importErrors, setImportErrors] = useState<string[]>([])
  const [pendingImport, setPendingImport] = useState<PendingImport | null>(null)

  const inputRef = useRef<HTMLInputElement>(null)
  const selectAllRef = useRef<HTMLInputElement>(null)
  const rowRefs = useRef(new Map<string, HTMLTableRowElement>())

  // Display order: sort by the active column, with a stable, direction-independent
  // key tiebreak so equal rows never jitter. Keyboard nav + range selection read
  // `keys` from this, so they follow the visible order.
  const sortedMigs = useMemo(() => {
    const primary = (
      a: MessageImplementationGuide,
      b: MessageImplementationGuide
    ): number => {
      switch (sort.col) {
        case "name":
          return a.name.localeCompare(b.name, undefined, { numeric: true })
        case "version":
          return a.version.localeCompare(b.version, undefined, {
            numeric: true,
          })
        case "message":
          return a.messageIdentifier.localeCompare(
            b.messageIdentifier,
            undefined,
            { numeric: true }
          )
        case "modified":
          return (lastModified[a.id] ?? 0) - (lastModified[b.id] ?? 0)
      }
    }
    return [...migs].sort((a, b) => {
      const r = primary(a, b) * sort.dir
      return r !== 0 ? r : getMigKey(a).localeCompare(getMigKey(b))
    })
  }, [migs, sort, lastModified])

  const ids = sortedMigs.map((m) => m.id)
  const activeId =
    focusedId && ids.includes(focusedId) ? focusedId : (ids[0] ?? null)
  const activeMig = sortedMigs.find((m) => m.id === activeId) ?? null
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

  // Keep the select-all checkbox's indeterminate state in sync.
  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate =
        selected.size > 0 && selected.size < migs.length
    }
  }, [selected, migs.length])

  const commitImport = useCallback(
    (toSave: MigDocument[], problems: string[], openKey?: string) => {
      // Adopt the documents first: each takes over the id of the MIG it
      // replaces (so history and children survive an overwrite) or gets a fresh
      // one, and every `parentMIG` key becomes a link.
      const adopted = adoptMigDocuments(toSave, migs)
      // Then slim them the way the editor slims edits: drop overrides equal to
      // their inherited/ISO baseline. Resolve baselines against the stored MIGs
      // plus this batch, so a parent uploaded alongside its child is found.
      // `repo` provides the ISO standard.
      const pool = [...migs, ...adopted]
      const normalized = adopted.map((m) => normalizeMig(m, repo, pool))
      Promise.all(normalized.map(saveMig))
        .then(() => {
          setImportErrors(problems)
          // A single clean import opens straight in its editor; otherwise stay
          // on the (refreshed) list.
          if (openKey) navigate({ name: "mig", key: openKey })
          else refresh()
        })
        .catch((err) => console.error("Failed to import MIGs:", err))
    },
    [migs, repo, refresh]
  )

  const handleFiles = useCallback(
    async (files: FileList) => {
      const parsedDocs: SourcedDocument[] = []
      const problems: string[] = []
      for (const file of Array.from(files)) {
        const { migs: parsed, errors } = parseMigYaml(await file.text())
        for (const doc of parsed) parsedDocs.push({ doc, source: file.name })
        for (const error of errors) problems.push(`${file.name}: ${error}`)
      }
      // A key repeated within the upload would be stored twice under one
      // name:version; refuse those before anything else looks at the batch.
      const { docs: incoming, errors: repeated } =
        rejectRepeatedKeys(parsedDocs)
      problems.push(...repeated)
      // Defer the import to the user when any incoming MIG collides with a stored
      // one; otherwise save straight away.
      const duplicateKeys = duplicateKeysOf(incoming, migs.map(getMigKey))
      if (duplicateKeys.size > 0) {
        setPendingImport({ incoming, duplicateKeys, errors: problems })
        return
      }
      commitImport(
        incoming,
        problems,
        openKeyForImport(incoming, incoming, problems)
      )
    },
    [migs, commitImport]
  )

  const resolvePendingImport = (resolution: DuplicateResolution) => {
    if (!pendingImport) return
    const { incoming, duplicateKeys, errors } = pendingImport
    setPendingImport(null)
    const toSave = migsForResolution(
      incoming,
      duplicateKeys,
      resolution,
      Date.now()
    )
    commitImport(toSave, errors, openKeyForImport(incoming, toSave, errors))
  }

  // Merge is offered only for a single colliding MIG whose message family matches
  // the stored one — it hands the parsed upload to the merge screen (Compare-like).
  const mergeCandidate = (() => {
    if (
      !pendingImport ||
      pendingImport.incoming.length !== 1 ||
      pendingImport.duplicateKeys.size !== 1
    ) {
      return null
    }
    const candidate = pendingImport.incoming[0]
    const existing = migs.find((m) => getMigKey(m) === getMigKey(candidate))
    if (
      !existing ||
      shortCodeForIdentifier(candidate.messageIdentifier) !==
        shortCodeForIdentifier(existing.messageIdentifier)
    ) {
      return null
    }
    return candidate
  })()

  const mergePendingImport = () => {
    if (!mergeCandidate) return
    const key = getMigKey(mergeCandidate)
    setPendingImport(null)
    setPendingMerge(key, mergeCandidate)
    navigate({ name: "merge", key })
  }

  const focusRow = (id: string) => {
    setFocusedId(id)
    rowRefs.current.get(id)?.focus()
  }

  const moveFocus = (toIdx: number, extend: boolean) => {
    if (ids.length === 0) return
    const newId = ids[clamp(toIdx, 0, ids.length - 1)]
    if (extend) {
      const anchor = anchorId ?? activeId ?? newId
      setAnchorId(anchor) // persist so successive Shift+Arrow extend from the same origin
      setSelected(new Set(idsBetween(ids, anchor, newId)))
    } else {
      setAnchorId(newId)
    }
    focusRow(newId)
  }

  const toggleOne = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const toggleAll = () =>
    setSelected((prev) =>
      prev.size === migs.length ? new Set() : new Set(ids)
    )

  // Click a header to sort by it; click the active one again to flip direction.
  const toggleSort = (col: SortCol) =>
    setSort((s) =>
      s.col === col
        ? { col, dir: (s.dir === 1 ? -1 : 1) as 1 | -1 }
        : { col, dir: SORT_DEFAULT_DIR[col] }
    )

  const sortHeader = (col: SortCol, label: string, widthClass?: string) => {
    const active = sort.col === col
    return (
      <th
        scope="col"
        aria-sort={
          active ? (sort.dir === 1 ? "ascending" : "descending") : "none"
        }
        className={cn(
          "border-b border-border px-2 py-1.5 font-medium",
          widthClass
        )}
      >
        <button
          type="button"
          onClick={() => toggleSort(col)}
          aria-label={`Sort by ${label}`}
          className="inline-flex items-center gap-1 rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/30"
        >
          {label}
          {active &&
            (sort.dir === 1 ? (
              <CaretUpIcon className="size-3" aria-hidden />
            ) : (
              <CaretDownIcon className="size-3" aria-hidden />
            ))}
        </button>
      </th>
    )
  }

  const onKeyDown = (e: ReactKeyboardEvent<HTMLTableSectionElement>) => {
    if (ids.length === 0) return
    const idx = activeId ? ids.indexOf(activeId) : -1

    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a") {
      e.preventDefault()
      setSelected(new Set(ids))
      return
    }

    switch (e.key) {
      case "ArrowDown":
        e.preventDefault()
        moveFocus(idx + 1, e.shiftKey)
        break
      case "ArrowUp":
        e.preventDefault()
        moveFocus(idx - 1, e.shiftKey)
        break
      case "Home":
        e.preventDefault()
        moveFocus(0, e.shiftKey)
        break
      case "End":
        e.preventDefault()
        moveFocus(ids.length - 1, e.shiftKey)
        break
      case " ":
        e.preventDefault()
        if (activeId) {
          toggleOne(activeId)
          setAnchorId(activeId)
        }
        break
      case "Enter":
        if (activeMig) {
          e.preventDefault()
          navigate({ name: "mig", key: getMigKey(activeMig) })
        }
        break
      case "Delete":
      case "Backspace":
        e.preventDefault()
        if (selected.size > 0 || activeId) setDeleteOpen(true)
        break
      case "Escape":
        setSelected(new Set())
        break
    }
  }

  // Targets for delete: the selection, or the focused row if nothing is selected —
  // resolved against the list, so only MIGs that are actually still there count.
  // A selection survives the refresh a cross-tab change triggers, so it can hold
  // a MIG another tab already deleted; `trashMig` no-ops on it, and counting it
  // would promise a deletion that won't happen (and, once undo exists, offer to
  // reverse a deletion this tab never made).
  const deleteTargets = (
    selected.size > 0 ? [...selected] : activeId ? [activeId] : []
  )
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
        if (e.target.files?.length) void handleFiles(e.target.files)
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
            <Button size="sm" onClick={() => setCreateOpen(true)}>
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

      {importErrors.length > 0 && (
        <Alert variant="destructive">
          <WarningIcon aria-hidden />
          <AlertTitle>Some entries couldn’t be imported:</AlertTitle>
          <AlertDescription>
            <ul className="list-disc pl-4">
              {importErrors.map((error, i) => (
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
              onClick={() => setImportErrors([])}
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
              onClick={() => setDeleteOpen(true)}
            >
              <TrashIcon data-icon="inline-start" aria-hidden />
              Delete
            </Button>
          </div>

          <table
            role="grid"
            aria-multiselectable="true"
            aria-label="Stored MIGs"
            className="w-full border-separate border-spacing-0 text-sm"
          >
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                <th
                  scope="col"
                  className="w-8 border-b border-border px-2 py-1.5"
                >
                  <input
                    ref={selectAllRef}
                    type="checkbox"
                    aria-label="Select all"
                    checked={migs.length > 0 && selected.size === migs.length}
                    onChange={toggleAll}
                  />
                </th>
                {sortHeader("name", "Name", "w-2/5")}
                {sortHeader("version", "Version", "w-1/5")}
                {sortHeader("message", "Message", "w-1/5")}
                {sortHeader("modified", "Last modified", "w-1/5")}
              </tr>
            </thead>
            <tbody onKeyDown={onKeyDown}>
              {sortedMigs.map((mig) => {
                const key = getMigKey(mig)
                const isSelected = selected.has(mig.id)
                return (
                  <tr
                    key={mig.id}
                    role="row"
                    aria-selected={isSelected}
                    tabIndex={activeId === mig.id ? 0 : -1}
                    ref={(el) => {
                      if (el) rowRefs.current.set(mig.id, el)
                      else rowRefs.current.delete(mig.id)
                    }}
                    onFocus={() => setFocusedId(mig.id)}
                    className="outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:ring-inset data-[selected=true]:bg-muted/60"
                    data-selected={isSelected}
                  >
                    <td className="border-b border-border px-2 py-1.5">
                      <input
                        type="checkbox"
                        tabIndex={-1}
                        aria-label={`Select ${mig.name} ${mig.version}`}
                        checked={isSelected}
                        onChange={() => toggleOne(mig.id)}
                      />
                    </td>
                    <td className="border-b border-border px-2 py-1.5">
                      <a
                        href={hashFor({ name: "mig", key })}
                        tabIndex={-1}
                        className="font-medium text-primary underline-offset-4 hover:underline"
                      >
                        {mig.name}
                      </a>
                    </td>
                    <td className="border-b border-border px-2 py-1.5">
                      {mig.version}
                    </td>
                    <td className="border-b border-border px-2 py-1.5 text-muted-foreground">
                      {mig.messageIdentifier}
                    </td>
                    <td className="border-b border-border px-2 py-1.5 whitespace-nowrap text-muted-foreground">
                      {lastModified[mig.id] !== undefined
                        ? formatLocalDateTime(lastModified[mig.id])
                        : "—"}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>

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
        open={pendingImport !== null}
        onOpenChange={(open) => {
          if (!open) setPendingImport(null)
        }}
        duplicates={
          pendingImport
            ? pendingImport.incoming
                .filter((m) => pendingImport.duplicateKeys.has(getMigKey(m)))
                .map((m) => `${m.name} ${m.version}`)
            : []
        }
        onResolve={resolvePendingImport}
        onMerge={mergeCandidate ? mergePendingImport : undefined}
      />
    </div>
  )
}
