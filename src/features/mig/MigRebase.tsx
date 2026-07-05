import { useEffect, useMemo, useState } from "react"
import {
  ArrowLeftIcon,
  ArrowsLeftRightIcon,
  CheckCircleIcon,
  WarningIcon,
} from "@phosphor-icons/react"
import { resolveMessage } from "@/core/erepository/resolveMessage"
import { renderSide, type FieldChange } from "@/core/mig/diff"
import { getMigKey } from "@/core/mig/migKey"
import {
  applyRebase,
  planRebase,
  suggestedActions,
  type RebaseAction,
  type RebaseFinding,
} from "@/core/mig/rebase"
import { FIELDS, type FieldKey } from "@/core/model/fields"
import { loadAllMigs, saveMig } from "@/core/storage/migStore"
import type {
  ElementOverride,
  ERepository,
  MessageImplementationGuide,
} from "@/core/types/types"
import { hashFor, navigate } from "@/app/routes"
import { Button } from "@/components/ui/button"
import { Home, Notice } from "./diffView"

/**
 * The re-base assistant (spec §3.2): point a MIG at another version of its
 * message and resolve, one path at a time, the overrides the move disturbs —
 * paths the target version doesn't have, and overrides whose ISO baseline
 * shifted under them. v1 only surfaced orphans passively, screen by screen.
 *
 * The plan is recomputed from scratch on every target change (it is a pure
 * function of the two message versions and the chain), so switching targets
 * can't leave a stale resolution behind: the keep/drop map resets with it.
 */
export function MigRebase({
  migKey,
  repo,
}: {
  migKey: string
  repo: ERepository
}) {
  const [status, setStatus] = useState<"loading" | "ready">("loading")
  const [allMigs, setAllMigs] = useState<MessageImplementationGuide[]>([])
  const [target, setTarget] = useState<string | null>(null)
  // Per-path keep/drop, seeded from the plan's suggestions (see `planKey`).
  const [actions, setActions] = useState<Map<string, RebaseAction>>(new Map())
  const [applying, setApplying] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    loadAllMigs()
      .then((all) => {
        if (!active) return
        setAllMigs(all)
        setStatus("ready")
      })
      .catch((err) => {
        console.error("Failed to load MIGs for re-base:", err)
        if (active) setStatus("ready")
      })
    return () => {
      active = false
    }
  }, [])

  const mig = allMigs.find((m) => getMigKey(m) === migKey) ?? null
  const resolved = mig ? resolveMessage(repo, mig.messageIdentifier) : null
  // Destructured out of `resolved` so the memos below never read `.current`,
  // which the React Compiler would treat as a ref access.
  const current = resolved?.current ?? null
  const versions = resolved?.versions ?? null
  // Other versions of the same family, newest first — the move's candidates.
  const candidates = useMemo(
    () =>
      (versions ?? [])
        .filter((v) => v.identifier !== current?.identifier)
        .reverse(),
    [versions, current]
  )
  const targetMessage =
    candidates.find((v) => v.identifier === target) ?? candidates[0] ?? null

  const plan = useMemo(
    () =>
      mig && current && targetMessage
        ? planRebase(mig, allMigs, current, targetMessage)
        : null,
    [mig, allMigs, current, targetMessage]
  )

  // Seed (and re-seed) the resolutions whenever the plan's target changes.
  // Derived during render rather than in an effect so the first paint already
  // shows the suggestions.
  const planKey = plan ? `${plan.from}→${plan.to}` : ""
  const [seededFor, setSeededFor] = useState("")
  if (plan && seededFor !== planKey) {
    setSeededFor(planKey)
    setActions(suggestedActions(plan))
  }

  if (status === "loading") return <Notice title="Loading…" />

  if (!mig) {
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
        isn’t in the loaded e-Repository, so there is nothing to re-base
        against.
      </Notice>
    )
  }

  if (candidates.length === 0) {
    return (
      <Notice title={`Re-base ${mig.name}`}>
        The e-Repository holds only one version of{" "}
        <code>{resolved.current.shortCode}</code> (
        <code>{mig.messageIdentifier}</code>), so there is nowhere to move this
        MIG.
      </Notice>
    )
  }

  const apply = () => {
    if (!plan || !targetMessage) return
    setApplying(true)
    setError(null)
    const next = applyRebase(mig, targetMessage, actions, repo, allMigs)
    saveMig(next)
      .then(() => navigate({ name: "mig", key: getMigKey(next) }))
      .catch((err) => {
        console.error("Failed to re-base MIG:", err)
        setApplying(false)
        setError("Couldn’t save the re-based MIG. Nothing was changed.")
      })
  }

  const dropped = plan
    ? plan.findings.filter((f) => actions.get(f.path) === "drop").length
    : 0

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4 p-6 xl:max-w-6xl">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="flex items-center gap-2 text-base font-semibold tracking-tight">
          <ArrowsLeftRightIcon
            className="size-5 text-muted-foreground"
            aria-hidden
          />
          Re-base {mig.name} {mig.version}
        </h1>
        <div className="flex shrink-0 items-center gap-2">
          <Button size="sm" disabled={applying || !plan} onClick={apply}>
            Re-base
          </Button>
          <Button variant="outline" size="sm" asChild>
            <a href={hashFor({ name: "mig", key: migKey })}>
              <ArrowLeftIcon data-icon="inline-start" aria-hidden />
              Back
            </a>
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted-foreground">Move from</span>
        <code>{resolved.current.identifier}</code>
        <span className="text-muted-foreground">to</span>
        <select
          aria-label="Target message version"
          value={targetMessage?.identifier ?? ""}
          onChange={(e) => setTarget(e.target.value)}
          className="h-7 rounded-md border border-border bg-transparent px-1.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
        >
          {candidates.map((v) => (
            <option key={v.identifier} value={v.identifier}>
              {v.identifier}
            </option>
          ))}
        </select>
      </div>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      {plan && (
        <>
          {plan.warnings.length > 0 && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-500"
            >
              <WarningIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
              <div className="min-w-0">
                <p className="font-medium">
                  The move splits this MIG from its chain.
                </p>
                <ul className="mt-1 list-disc pl-4">
                  {plan.warnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          <p className="text-xs text-muted-foreground" aria-live="polite">
            {plan.findings.length === 0
              ? `All ${plan.unaffected} override${plan.unaffected === 1 ? "" : "s"} carry over unchanged.`
              : `${plan.findings.length} of ${plan.findings.length + plan.unaffected} overrides need a decision — ${dropped} set to drop.`}{" "}
            {plan.to} adds {plan.addedElements} and drops {plan.removedElements}{" "}
            element
            {plan.removedElements === 1 ? "" : "s"} against {plan.from}.
          </p>

          {plan.findings.length === 0 ? (
            <p className="flex items-center gap-1.5 text-sm text-emerald-600 dark:text-emerald-500">
              <CheckCircleIcon className="size-4 shrink-0" aria-hidden />
              Nothing to resolve — re-basing is safe.
            </p>
          ) : (
            <ul className="flex flex-col overflow-hidden rounded-md border">
              {plan.findings.map((f) => (
                <FindingRow
                  key={f.path}
                  finding={f}
                  override={mig.elementOverrides[f.path] ?? {}}
                  action={actions.get(f.path) ?? f.suggested}
                  onAction={(a) =>
                    setActions((prev) => new Map(prev).set(f.path, a))
                  }
                />
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  )
}

/** How this MIG's own declared value for a field reads. */
function declaredText(
  field: FieldKey,
  override: ElementOverride
): string | null {
  if (!(field in override)) return null
  const value = override[field] ?? null
  return value === null ? "cleared" : FIELDS[field].render(value)
}

function Badge({
  tone,
  children,
}: {
  tone: "warn" | "muted"
  children: React.ReactNode
}) {
  return (
    <span
      className={
        tone === "warn"
          ? "rounded-sm bg-amber-500/15 px-1 text-[0.625rem] text-amber-700 dark:text-amber-500"
          : "rounded-sm bg-muted px-1 text-[0.625rem] text-muted-foreground"
      }
    >
      {children}
    </span>
  )
}

/**
 * One affected path: what the move does to it, and the keep/drop choice. The
 * choice is a radio group so the two options are announced together and the
 * arrow keys move between them.
 */
function FindingRow({
  finding,
  override,
  action,
  onAction,
}: {
  finding: RebaseFinding
  override: ElementOverride
  action: RebaseAction
  onAction: (action: RebaseAction) => void
}) {
  const name = `rebase-${finding.path}`
  return (
    <li className="flex flex-wrap items-start gap-x-4 gap-y-2 border-b px-3 py-2 last:border-b-0">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-sm font-medium">{finding.name}</span>
          <code
            title={finding.path}
            className="truncate text-[0.625rem] text-muted-foreground"
          >
            {finding.path}
          </code>
          {finding.orphan && <Badge tone="warn">not in target</Badge>}
          {finding.baseline.length > 0 && (
            <Badge tone="warn">baseline moved</Badge>
          )}
          {finding.missingRules.length > 0 && (
            <Badge tone="warn">rule gone</Badge>
          )}
          {finding.redundant.length > 0 && (
            <Badge tone="muted">redundant</Badge>
          )}
        </div>

        {finding.orphan && (
          <p className="mt-1 text-xs text-muted-foreground">
            This path doesn’t exist in the target version. Keeping the override
            leaves it stored but inert (an orphan).
          </p>
        )}

        {finding.baseline.map((c) => (
          <BaselineLine key={c.label} change={c} override={override} />
        ))}

        {finding.missingRules.length > 0 && (
          <p className="mt-1 text-xs text-muted-foreground">
            Overlays rule{finding.missingRules.length === 1 ? "" : "s"}{" "}
            {finding.missingRules.map((r) => `“${r}”`).join(", ")}, which the
            target element doesn’t carry.
          </p>
        )}

        {finding.redundant.length > 0 && (
          <p className="mt-1 text-xs text-muted-foreground">
            {finding.redundant.map((f) => FIELDS[f].label).join(", ")} would
            restate the new baseline and{" "}
            {finding.redundant.length === 1 ? "is" : "are"} pruned on re-base.
          </p>
        )}
      </div>

      <fieldset className="flex shrink-0 items-center gap-3 text-xs">
        <legend className="sr-only">Resolution for {finding.path}</legend>
        {(["keep", "drop"] as const).map((value) => (
          <label key={value} className="flex items-center gap-1">
            <input
              type="radio"
              name={name}
              value={value}
              checked={action === value}
              onChange={() => onAction(value)}
            />
            {value === "keep" ? "Keep" : "Drop"}
          </label>
        ))}
      </fieldset>
    </li>
  )
}

/** "Max length: ISO 35 → 140 · this MIG sets 20" for one shifted baseline. */
function BaselineLine({
  change,
  override,
}: {
  change: FieldChange
  override: ElementOverride
}) {
  const mine =
    change.ref.type === "field"
      ? declaredText(change.ref.field, override)
      : null
  return (
    <p className="mt-1 flex flex-wrap items-baseline gap-x-2 text-xs">
      <span className="text-muted-foreground">{change.label}</span>
      <span>
        ISO {renderSide(change.ref, change.a)} →{" "}
        {renderSide(change.ref, change.b)}
      </span>
      {change.direction && (
        <span className="text-muted-foreground">({change.direction})</span>
      )}
      {mine !== null && (
        <span className="text-muted-foreground">· this MIG sets {mine}</span>
      )}
    </p>
  )
}
