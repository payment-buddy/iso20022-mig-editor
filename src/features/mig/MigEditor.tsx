import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react"
import {
  ArrowLeftIcon,
  ArrowUUpLeftIcon,
  ArrowUUpRightIcon,
  DownloadSimpleIcon,
  ListChecksIcon,
  WarningIcon,
} from "@phosphor-icons/react"
import { resolveMessage } from "@/core/erepository/resolveMessage"
import { elementAtPath } from "@/core/erepository/elementPath"
import { resolveParentChain } from "@/core/mig/effectiveMig"
import { projectMig } from "@/core/mig/projectMig"
import { getMigKey } from "@/core/mig/migKey"
import { constraintPath } from "@/core/model/path"
import { renameMig } from "@/core/mig/renameMig"
import { buildPathOrder } from "@/core/mig/serializeMig"
import { validateMigConsistency, type Diagnostic } from "@/core/mig/validateMig"
import {
  addConstraint,
  clearConstraintOverrideField,
  clearOverrideField,
  nextConstraintName,
  removeConstraint,
  removeConstraintOverride,
  removeOverridePath,
  setConstraintOverrideField,
  setOverrideField,
  updateConstraint,
} from "@/core/mig/overrides"
import { loadAllMigs, saveMig } from "@/core/storage/migStore"
import { STORE_MIG } from "@/core/storage/db"
import { subscribeStorage } from "@/core/storage/sync"
import type {
  ERepository,
  MessageImplementationGuide,
} from "@/core/types/types"
import { hashFor, navigate } from "@/app/routes"
import { PageBreadcrumb } from "@/components/page-breadcrumb"
import { useKeymap } from "@/app/keymap"
import { Alert, AlertAction, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { InlineEdit } from "@/components/ui/inline-edit"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { KeyCombo } from "@/components/key-combo"
import { TreeView, type TreeViewHandle } from "@/features/tree/TreeView"
import { changedPaths } from "@/features/tree/treeModel"
import { ChainBar } from "./ChainBar"
import { ChangesPanel } from "./ChangesPanel"
import { editorHistory, moveEditorHistory } from "./editorHistory"
import { MigMetadata } from "./MigMetadata"
import { MigElementDetail } from "./MigElementDetail"
import { ConstraintActions, MigConstraintDetail } from "./MigConstraintDetail"
import {
  MigStandardConstraintDetail,
  StandardConstraintActions,
} from "./MigStandardConstraintDetail"
import { useRevisionSnapshots } from "./useRevisionSnapshots"
import { MigDiagnostics } from "./MigDiagnostics"
import { SaveIndicator, type SaveState } from "./SaveIndicator"
import { EditorActionsMenu } from "./EditorActionsMenu"
import { ValidateInstanceDialog } from "./ValidateInstanceDialog"
import {
  downloadMigExcel,
  downloadMigMarkdown,
  downloadMigs,
} from "./downloadMigs"

type Status = "loading" | "missing" | "ready"

/**
 * How long "Saved" stays up before retracting itself. Long enough to catch out
 * of the corner of an eye, short enough not to read as a permanent claim about
 * a document that is being edited continuously.
 */
const SAVED_VISIBLE_MS = 2000

/** Cap the undo history so a long editing session can't grow it unbounded. */
const UNDO_LIMIT = 100

/**
 * Whether a keydown target is a text-editing control — there ⌘/Ctrl-Z must stay
 * the browser's native text-undo, not the MIG-level undo.
 */
function isTextEditing(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return (
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT" ||
    target.isContentEditable
  )
}

/**
 * MIG Editor. Loads the MIG by key, resolves its message in
 * the e-Repository, and shows the editable metadata block, the element tree
 * and the selected element's inline-edit detail panel.
 */
export function MigEditor({
  migKey,
  repo,
  selectPath,
}: {
  migKey: string
  repo: ERepository
  /** xmlPath (or constraint-node path) to select once loaded — a search deep link. */
  selectPath?: string | undefined
}) {
  const [status, setStatus] = useState<Status>("loading")
  const [mig, setMig] = useState<MessageImplementationGuide | null>(null)
  const [allMigs, setAllMigs] = useState<MessageImplementationGuide[]>([])
  const [validateOpen, setValidateOpen] = useState(false)
  // Error from renaming via the header title (duplicate/blank); cleared on success.
  const [renameError, setRenameError] = useState<string | null>(null)
  // Undo/redo stacks of prior MIG snapshots (most recent last), held in the
  // session store so they survive navigation and rename. Handlers mutate the
  // store and bump the reducer so React re-reads it; render only reads.
  // Edits push onto `past` and clear `future`; undo/redo move the current
  // state between them.
  const history = editorHistory(migKey)
  const [, bumpHistory] = useReducer((n: number) => n + 1, 0)
  // Whether a text field is focused — undo there belongs to the browser, so the
  // buttons are disabled (mirrors the keymap's input guard).
  const [editingText, setEditingText] = useState(false)
  // The chain depth a hovered chain-bar segment highlights in the tree.
  const [highlightDepth, setHighlightDepth] = useState<number | null>(null)
  // The Changes panel (spec §3.5) — toggled by the header button or `c`.
  const [changesOpen, setChangesOpen] = useState(false)
  const treeRef = useRef<TreeViewHandle>(null)
  // The tree's current selection — anchor for the n/p jump keys.
  const selectedPathRef = useRef<string | null>(null)
  // Round-robin position for the next-diagnostic key.
  const diagnosticIdx = useRef(0)
  // Another tab wrote this MIG while it was open here (spec §3.11). Saving is
  // last-writer-wins, so the only safe move is to say so and offer a reload.
  const [staleInOtherTab, setStaleInOtherTab] = useState(false)
  // What the autosave is doing, for the header indicator.
  const [saveState, setSaveState] = useState<SaveState>({ status: "idle" })

  // Follow a save for the indicator. Edits can overlap — a save is in flight
  // while the next keystroke starts another — and they can settle out of order,
  // so only the newest may report: an earlier one landing late must not paint
  // "Saved" over a newer failure. Returns the promise so callers that need to
  // sequence on the write still can; rejection handling here is separate, so it
  // neither swallows their error nor leaves one unhandled.
  //
  // "Saved" then clears itself: it confirms a write just happened, and a
  // confirmation that never leaves stops being one. A *failure* does not clear —
  // nothing else reports it, and it stays true until the next save succeeds.
  const saveSeq = useRef(0)
  const savedTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (savedTimer.current) clearTimeout(savedTimer.current)
    },
    []
  )
  const trackSave = useCallback(<T,>(write: Promise<T>): Promise<T> => {
    const mine = ++saveSeq.current
    if (savedTimer.current) clearTimeout(savedTimer.current)
    setSaveState({ status: "saving" })
    write.then(
      () => {
        if (mine !== saveSeq.current) return
        setSaveState({ status: "saved", at: Date.now() })
        savedTimer.current = setTimeout(() => {
          // Only retract the confirmation if it is still the thing on screen.
          setSaveState((s) => (s.status === "saved" ? { status: "idle" } : s))
        }, SAVED_VISIBLE_MS)
      },
      (err: unknown) => {
        console.error("Failed to save MIG:", err)
        if (mine === saveSeq.current) setSaveState({ status: "error" })
      }
    )
    return write
  }, [])

  // Read the MIG and the pool it resolves its chain against. `alive` guards a
  // load that lands after the editor moved on.
  const load = useCallback(
    (alive: () => boolean = () => true) =>
      loadAllMigs()
        .then((all) => {
          if (!alive()) return
          const found = all.find((m) => getMigKey(m) === migKey) ?? null
          setAllMigs(all)
          setMig(found)
          setStatus(found ? "ready" : "missing")
          setStaleInOtherTab(false)
        })
        .catch((err) => {
          console.error("Failed to load MIG:", err)
          if (alive()) setStatus("missing")
        }),
    [migKey]
  )

  useEffect(() => {
    let active = true
    void load(() => active)
    return () => {
      active = false
    }
  }, [load])

  // A write from another tab: to this MIG, flag it; to any other, just take the
  // new pool in (it feeds the parent picker and the chain).
  const migId = mig?.id
  useEffect(
    () =>
      subscribeStorage((change) => {
        if (change.store !== STORE_MIG) return
        if (change.id === migId) setStaleInOtherTab(true)
        else void loadAllMigs().then(setAllMigs)
      }),
    [migId]
  )

  // Auto-snapshot edits into the MIG's revision history (debounced; flushes on
  // unmount). History follows the MIG's stable id, so a rename doesn't move it;
  // `flushRevisions` still lets the rename flow commit before the route changes.
  const flushRevisions = useRevisionSnapshots(mig?.id ?? null, mig)

  // One memoized projection per edit — the single source every read-side
  // consumer folds over (tree, detail panels, diagnostics, instance
  // validation). Guarded because these run before the early returns below
  // (rules of hooks); tree interaction re-renders hit the memo and never
  // re-merge the chain.
  const messageIdentifier = mig?.messageIdentifier
  const resolved = useMemo(
    () => (messageIdentifier ? resolveMessage(repo, messageIdentifier) : null),
    [repo, messageIdentifier]
  )
  // Extracted from `resolved` so the memo below doesn't read `.current`
  // (which the React Compiler would treat as a ref access).
  const message = resolved ? resolved.current : null
  const projection = useMemo(() => {
    if (!mig || !message) return null
    const { chain, missingParent } = resolveParentChain(mig, allMigs)
    return projectMig(message, chain, missingParent)
  }, [mig, allMigs, message])
  // Internal-consistency and orphan issues across the whole MIG for the banner.
  // Loosening diagnostics are excluded — relaxing the message is often
  // intentional and is already flagged inline on the field being edited, so it
  // shouldn't inflate the "issues" count. Orphans are not: an override with
  // nothing to apply to is invisible everywhere else.
  const diagnostics = useMemo(
    () =>
      projection
        ? validateMigConsistency(projection).filter(
            (d) => d.kind !== "loosening"
          )
        : [],
    [projection]
  )
  // Select the deep-linked element/constraint once the tree exists (status
  // becomes "ready"), and whenever the target changes for the same MIG.
  useEffect(() => {
    if (selectPath && status === "ready") treeRef.current?.select(selectPath)
  }, [selectPath, status])

  // Apply a MIG state: reflect it locally and autosave (no history side effects).
  const applyMig = (next: MessageImplementationGuide) => {
    setMig(next)
    setAllMigs((prev) => prev.map((m) => (m.id === next.id ? next : m)))
    void trackSave(saveMig(next))
  }

  // Autosave an edit, recording the prior state for undo and dropping any
  // redo. Handlers look the stacks up from the store themselves (never the
  // render-scope binding) so render stays mutation-free.
  const persist = (next: MessageImplementationGuide) => {
    if (mig) {
      const h = editorHistory(migKey)
      h.past = [...h.past, mig].slice(-UNDO_LIMIT)
      h.future = []
      bumpHistory()
    }
    applyMig(next)
  }

  // Delete an orphaned declaration from the banner — the only place it can be
  // reached, since an orphan has no tree node to edit from. A rule orphan drops
  // just that overlay; a path orphan drops the whole entry, which is inert in
  // full. Goes through `persist`, so it undoes like any other edit.
  const removeOrphan = (d: Diagnostic) => {
    if (!mig) return
    persist(
      d.constraint
        ? removeConstraintOverride(mig, d.path, d.constraint)
        : removeOverridePath(mig, d.path)
    )
  }

  const undo = () => {
    const h = editorHistory(migKey)
    if (!mig || h.past.length === 0) return
    const prev = h.past[h.past.length - 1]
    h.past = h.past.slice(0, -1)
    h.future = [...h.future, mig]
    bumpHistory()
    applyMig(prev)
  }

  const redo = () => {
    const h = editorHistory(migKey)
    if (!mig || h.future.length === 0) return
    const next = h.future[h.future.length - 1]
    h.future = h.future.slice(0, -1)
    h.past = [...h.past, mig]
    bumpHistory()
    applyMig(next)
  }

  // The n/p jump ring: every changed element/constraint path, document order.
  const changed = useMemo(
    () => (projection ? changedPaths(projection) : []),
    [projection]
  )
  const jumpChanged = (dir: 1 | -1) => {
    if (changed.length === 0) return
    const idx = selectedPathRef.current
      ? changed.indexOf(selectedPathRef.current)
      : -1
    const next =
      idx === -1
        ? dir === 1
          ? changed[0]
          : changed[changed.length - 1]
        : changed[(idx + dir + changed.length) % changed.length]
    treeRef.current?.select(next)
  }
  const nextDiagnostic = () => {
    if (diagnostics.length === 0) return
    const d = diagnostics[diagnosticIdx.current % diagnostics.length]
    diagnosticIdx.current++
    treeRef.current?.select(d.path)
  }

  // Editor keys (spec §3.10). The keymap's input guard keeps ⌘Z the browser's
  // native text-undo while a field is focused, and the plain-letter jump keys
  // inert while typing.
  useKeymap([
    { combo: "mod+z", description: "Undo", group: "Editor", onTrigger: undo },
    {
      combo: "mod+shift+z",
      description: "Redo",
      group: "Editor",
      onTrigger: redo,
    },
    {
      combo: "mod+y",
      description: "Redo",
      group: "Editor",
      hidden: true,
      onTrigger: redo,
    },
    {
      combo: "n",
      description: "Next changed node",
      group: "Editor",
      onTrigger: () => jumpChanged(1),
    },
    {
      combo: "p",
      description: "Previous changed node",
      group: "Editor",
      onTrigger: () => jumpChanged(-1),
    },
    {
      combo: "d",
      description: "Next diagnostic",
      group: "Editor",
      onTrigger: nextDiagnostic,
    },
    {
      combo: "c",
      description: "Toggle the changes panel",
      group: "Editor",
      onTrigger: () => setChangesOpen((o) => !o),
    },
  ])

  // Track whether focus is in a text field, so the Undo/Redo buttons disable
  // there (consistent with the keyboard guard). `focusout.relatedTarget` is the
  // element about to receive focus — including `null` when focus leaves entirely.
  useEffect(() => {
    const onFocusIn = (e: FocusEvent) => setEditingText(isTextEditing(e.target))
    const onFocusOut = (e: FocusEvent) =>
      setEditingText(isTextEditing(e.relatedTarget))
    document.addEventListener("focusin", onFocusIn)
    document.addEventListener("focusout", onFocusOut)
    return () => {
      document.removeEventListener("focusin", onFocusIn)
      document.removeEventListener("focusout", onFocusOut)
    }
  }, [])

  // Rename (name and/or version) → a new human key. The MIG's identity is its
  // stable id, so this is one record update: children keep pointing at the same
  // id and the revision history stays put. Only the route (and the session's
  // undo stacks, which are keyed by route) follow. Returns an error message, or
  // `null` on success/no-op.
  const rename = async (
    name: string,
    version: string
  ): Promise<string | null> => {
    if (!mig) return null
    const result = renameMig(allMigs, mig.id, name, version)
    if (!result.ok) return result.error
    if (!result.changed) return null
    // Past validation, the storage writes are the only things left that can
    // fail. Both callers do `void rename(...).then(setRenameError)`, so a
    // rejection here would escape them and surface nowhere — report it through
    // the contract instead ("an error message, or `null`"), and leave the rename
    // undone: no save, no history move, no re-route. Retrying is safe.
    try {
      await flushRevisions() // commit any pending burst before the route moves
    } catch (err) {
      console.error("Failed to snapshot revisions before a rename:", err)
      return "The rename could not be saved. Nothing was changed."
    }
    try {
      await trackSave(saveMig(result.renamed))
    } catch {
      // `trackSave` already logged it and put the header indicator in its
      // failed state; this only turns it into the inline message.
      return "The rename could not be saved. Nothing was changed."
    }
    const newKey = getMigKey(result.renamed)
    moveEditorHistory(migKey, newKey)
    navigate({ name: "mig", key: newKey })
    return null
  }

  if (status === "loading") {
    return <Notice title="Loading MIG…" />
  }

  if (status === "missing" || !mig) {
    return (
      <Notice title="MIG not found">
        No MIG is stored under “{migKey}”. It may have been deleted. Return to{" "}
        <Home /> to see your MIGs.
      </Notice>
    )
  }

  if (!resolved) {
    return (
      <Notice title={mig.name}>
        This MIG targets message <code>{mig.messageIdentifier}</code>, which
        isn’t in the loaded e-Repository. Update the e-Repository from the{" "}
        <a
          href={hashFor({ name: "browse" })}
          className="text-primary underline-offset-4 hover:underline"
        >
          e-Repository browser
        </a>{" "}
        and try again.
      </Notice>
    )
  }

  const root = resolved.current.rootElement

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4 p-6 xl:max-w-6xl 2xl:max-w-7xl">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 flex-1 space-y-0.5">
          {/* Only the way back up: the crumb for this page would repeat the
              title on the next line. Alone, a bare "MIGs" reads as a stray
              label, so it says what it does. */}
          <PageBreadcrumb
            crumbs={[
              {
                label: (
                  <span className="inline-flex items-center gap-1">
                    <ArrowLeftIcon className="size-3" aria-hidden />
                    Back to MIGs
                  </span>
                ),
                href: hashFor({ name: "home" }),
              },
            ]}
          />
          {/* The title line is the MIG's human identity, `name` + `version`:
              two inline edits over the one rename flow. Each hugs its text;
              the one being edited grows so its input has room to type in.
              An inline edit insets its text by its padding and border (room
              for the hover frame); the negative margin takes that back, so
              the name starts on the same left edge as everything else on the
              page and only the frame hangs out into the page margin. */}
          <div className="-ml-[calc(0.5rem+1px)] flex flex-wrap items-baseline">
            <div className="min-w-0 has-[input]:flex-1">
              <InlineEdit
                value={mig.name}
                onCommit={(name) =>
                  void rename(name, mig.version).then(setRenameError)
                }
                ariaLabel="MIG name"
                placeholder="MIG name"
                textClassName="text-base font-semibold tracking-tight"
              />
            </div>
            <div className="min-w-0 has-[input]:w-40">
              <InlineEdit
                value={mig.version}
                onCommit={(version) =>
                  void rename(mig.name, version).then(setRenameError)
                }
                ariaLabel="Version"
                placeholder="Version"
                textClassName="text-muted-foreground"
              />
            </div>
          </div>
          {/* The message identifier and the link to its definition live in the
              chain bar's ISO segment below — that is the layer they name. */}
          <p className="text-xs text-muted-foreground">
            {resolved.current.name}
          </p>
          {renameError && (
            <p role="alert" className="text-xs text-destructive">
              {renameError}
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {/* The autosave's state, in its own reserved slot. The slot is always
              there and wide enough for the longest message so the buttons beside
              it never shift under the pointer as it comes and goes. */}
          <div className="flex min-w-20 justify-end text-xs">
            <SaveIndicator state={saveState} />
          </div>
          {/* Undo/redo are keyboard-first; hide the buttons on small screens. */}
          <div className="hidden items-center gap-1 sm:flex">
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant="outline"
                    size="icon"
                    aria-label="Undo"
                    disabled={history.past.length === 0 || editingText}
                    onClick={undo}
                  >
                    <ArrowUUpLeftIcon aria-hidden />
                  </Button>
                }
              />
              {/* The combo is rendered, not spelled out, so it names the keys
                  this platform actually has (see `comboKeys`). */}
              <TooltipContent>
                Undo <KeyCombo combo="mod+z" />
              </TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant="outline"
                    size="icon"
                    aria-label="Redo"
                    disabled={history.future.length === 0 || editingText}
                    onClick={redo}
                  >
                    <ArrowUUpRightIcon aria-hidden />
                  </Button>
                }
              />
              <TooltipContent>
                Redo <KeyCombo combo="mod+shift+z" />
              </TooltipContent>
            </Tooltip>
          </div>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="outline"
                  size="sm"
                  aria-pressed={changesOpen}
                  onClick={() => setChangesOpen((o) => !o)}
                >
                  <ListChecksIcon data-icon="inline-start" aria-hidden />
                  Changes
                </Button>
              }
            />
            <TooltipContent>
              Toggle the changes panel <KeyCombo combo="c" />
            </TooltipContent>
          </Tooltip>
          <Button
            size="sm"
            onClick={() =>
              void downloadMigs([mig], () => buildPathOrder(root), allMigs)
            }
          >
            <DownloadSimpleIcon data-icon="inline-start" aria-hidden />
            Download
          </Button>
          <EditorActionsMenu
            historyHref={hashFor({ name: "history", key: migKey })}
            onValidate={() => setValidateOpen(true)}
            onMarkdown={() =>
              void downloadMigMarkdown(mig, allMigs, resolved.current)
            }
            onExcel={() =>
              void downloadMigExcel(mig, allMigs, resolved.current)
            }
          />
        </div>
      </div>

      {staleInOtherTab && (
        // `role="status"` (not Alert's default `alert`): another tab's write is
        // worth knowing about but nothing is broken here, so it should wait its
        // turn rather than interrupt.
        <Alert variant="warning" role="status">
          <WarningIcon aria-hidden />
          <AlertTitle>
            This MIG changed in another tab. Saving here overwrites that
            version.
          </AlertTitle>
          <AlertAction>
            <Button variant="outline" size="sm" onClick={() => void load()}>
              Reload
            </Button>
          </AlertAction>
        </Alert>
      )}

      {/* The inheritance chain: ISO → ancestors → this MIG. Hovering a layer
          highlights its contributions in the tree; every segment opens the
          layer it names (ISO → the message definition, ancestors → that MIG). */}
      <ChainBar
        projection={projection!}
        messageIdentifier={mig.messageIdentifier}
        onHighlight={setHighlightDepth}
      />

      <ValidateInstanceDialog
        open={validateOpen}
        onOpenChange={setValidateOpen}
        message={resolved.current}
        projection={projection!}
        onNavigate={(path) => treeRef.current?.select(path)}
      />

      <MigMetadata mig={mig} allMigs={allMigs} onChange={persist} />

      <MigDiagnostics
        diagnostics={diagnostics}
        onSelect={(path) => treeRef.current?.select(path)}
        onRemove={removeOrphan}
      />

      <ChangesPanel
        projection={projection!}
        open={changesOpen}
        onOpenChange={setChangesOpen}
        onSelect={(path) => treeRef.current?.select(path)}
      />

      <TreeView
        ref={treeRef}
        key={mig.messageIdentifier}
        projection={projection!}
        ariaLabel={`${mig.name} structure`}
        highlightDepth={highlightDepth}
        onSelectionChange={(sel) => {
          selectedPathRef.current = sel?.path ?? null
        }}
        renderConstraintActions={(sel, actions) => {
          const elementPath = sel.parentPath
          const name = sel.constraint.name
          // Standard (ISO) and inherited rules can only be switched off — an
          // overlay; this MIG's own can also be deleted.
          if (sel.origin !== "own") {
            return (
              <StandardConstraintActions
                projected={projection!.byPath
                  .get(elementPath)!
                  .constraints.find((c) => c.name === name)!}
                leafDepth={projection!.leafDepth}
                onSetDisabled={(disabled) =>
                  persist(
                    setConstraintOverrideField(
                      mig,
                      elementPath,
                      name,
                      "disabled",
                      disabled
                    )
                  )
                }
                onClearDisabled={() =>
                  persist(
                    clearConstraintOverrideField(
                      mig,
                      elementPath,
                      name,
                      "disabled"
                    )
                  )
                }
              />
            )
          }
          return (
            <ConstraintActions
              name={name}
              disabled={
                mig.elementOverrides[elementPath]?.additionalConstraints?.[name]
                  ?.enabled === false
              }
              onToggleDisabled={(value) =>
                // The off switch lives on the added constraint itself; enabling
                // sets `enabled: true`, which `updateConstraint` prunes away.
                persist(
                  updateConstraint(mig, elementPath, name, { enabled: !value })
                )
              }
              onDelete={() => {
                persist(removeConstraint(mig, elementPath, name))
                // The constraint is gone; fall back to selecting its element.
                actions.select(elementPath)
              }}
            />
          )
        }}
        onAddConstraint={(sel, actions) => {
          // Unique within the element across standard + already-added.
          const existing = [
            ...sel.element.constraints.map((c) => c.name),
            ...Object.keys(
              mig.elementOverrides[sel.path]?.additionalConstraints ?? {}
            ),
          ]
          const name = nextConstraintName(existing)
          persist(addConstraint(mig, sel.path, name, { definition: "" }))
          // Open the new constraint in the element's rule list.
          actions.select(constraintPath(sel.path, name))
        }}
        renderDetail={(sel, actions, constraints) => {
          if (sel?.kind === "element") {
            return (
              // Keyed by path so navigating elements resets any in-progress edit.
              <MigElementDetail
                key={sel.path}
                node={projection!.byPath.get(sel.path)!}
                leafDepth={projection!.leafDepth}
                layers={projection!.layers}
                propertyNames={mig.elementAnnotationNames ?? []}
                onSet={(field, value) =>
                  persist(setOverrideField(mig, sel.path, field, value))
                }
                onClear={(field) =>
                  persist(clearOverrideField(mig, sel.path, field))
                }
                constraints={constraints}
              />
            )
          }
          if (sel?.kind === "constraint") {
            // Standard (ISO) and inherited (parent-MIG) constraints: name is
            // read-only, but the MIG can overlay definition/expression. This
            // MIG's own added constraints are fully editable below.
            if (sel.origin !== "own") {
              const elementPath = sel.parentPath
              const name = sel.constraint.name
              return (
                <MigStandardConstraintDetail
                  key={sel.path}
                  projected={projection!.byPath
                    .get(elementPath)!
                    .constraints.find((c) => c.name === name)!}
                  leafDepth={projection!.leafDepth}
                  layers={projection!.layers}
                  element={elementAtPath(root, elementPath)}
                  annotationNames={mig.constraintAnnotationNames ?? []}
                  onSetAnnotation={(annName, value) => {
                    const cur =
                      mig.elementOverrides[elementPath]?.constraintOverrides?.[
                        name
                      ]?.annotations ?? {}
                    const next = { ...cur }
                    if (value.trim() === "") delete next[annName]
                    else next[annName] = value
                    persist(
                      Object.keys(next).length === 0
                        ? clearConstraintOverrideField(
                            mig,
                            elementPath,
                            name,
                            "annotations"
                          )
                        : setConstraintOverrideField(
                            mig,
                            elementPath,
                            name,
                            "annotations",
                            next
                          )
                    )
                  }}
                  onSetDefinition={(definition) =>
                    persist(
                      setConstraintOverrideField(
                        mig,
                        elementPath,
                        name,
                        "definition",
                        definition
                      )
                    )
                  }
                  onClearDefinition={() =>
                    persist(
                      clearConstraintOverrideField(
                        mig,
                        elementPath,
                        name,
                        "definition"
                      )
                    )
                  }
                  onSetExpression={(expression) =>
                    persist(
                      setConstraintOverrideField(
                        mig,
                        elementPath,
                        name,
                        "expression",
                        expression
                      )
                    )
                  }
                  onClearExpression={() =>
                    persist(
                      clearConstraintOverrideField(
                        mig,
                        elementPath,
                        name,
                        "expression"
                      )
                    )
                  }
                />
              )
            }
            const elementPath = sel.parentPath
            const owner = elementAtPath(root, elementPath)
            const current = sel.constraint.name
            const takenNames = [
              ...(owner?.constraints ?? []).map((c) => c.name),
              ...Object.keys(
                mig.elementOverrides[elementPath]?.additionalConstraints ?? {}
              ),
            ].filter((n) => n !== current)
            return (
              // Keyed by path so a rename remounts cleanly and resets any edit.
              <MigConstraintDetail
                key={sel.path}
                constraint={sel.constraint}
                element={owner}
                takenNames={takenNames}
                annotationNames={mig.constraintAnnotationNames ?? []}
                onRename={(name) => {
                  persist(updateConstraint(mig, elementPath, current, { name }))
                  // The path changed; keep the renamed constraint selected.
                  actions.select(constraintPath(elementPath, name))
                }}
                onSetDefinition={(definition) =>
                  persist(
                    updateConstraint(mig, elementPath, current, { definition })
                  )
                }
                onSetExpression={(expression) =>
                  persist(
                    updateConstraint(mig, elementPath, current, { expression })
                  )
                }
                onSetAnnotations={(annotations) =>
                  persist(
                    updateConstraint(mig, elementPath, current, { annotations })
                  )
                }
              />
            )
          }
          return null
        }}
      />
    </div>
  )
}

function Notice({
  title,
  children,
}: {
  title: string
  children?: React.ReactNode
}) {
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
