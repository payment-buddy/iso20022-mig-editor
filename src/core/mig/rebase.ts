// Re-basing a MIG onto another message version (REFACTORING_PLAN Stage 6.1,
// spec §3.2). A MIG's overrides are keyed by xmlPath, so pointing one at a
// newer (or older) version of its message is mechanically a one-field edit —
// and semantically the moment every override has to be re-checked:
//
//   - the path may be **gone** (the override would become an orphan),
//   - the ISO **baseline underneath** an override may have moved (the override
//     may now be looser than the standard, or redundant against it),
//   - a rule the MIG **overlays** may no longer exist at that element.
//
// v1 only flagged orphans passively, screen by screen. `planRebase` answers all
// three up front by projecting the *same* chain over both versions and diffing
// their ISO readings (`diffProjections(…, { on: "iso" })` — the overrides sit
// identically on each side, so only the baseline can have shifted).
//
// The plan is advisory data, not an edit: `applyRebase` takes the user's
// per-path keep/drop resolutions and produces the moved MIG. Redundant *fields*
// aren't a resolution — `normalizeMig` prunes them exactly as the editor prunes
// an edit and an import prunes a file, so the plan only predicts that pruning
// (via the shared `isBaselineNoOp`) rather than offering to skip it.

import { FIELD_KEYS, type FieldKey } from "@/core/model/fields"
import { diffProjections, type FieldChange, type PathDiff } from "./diff"
import { resolveParentChain } from "./effectiveMig"
import { isBaselineNoOp, normalizeMig } from "./normalizeMig"
import { resolveParent } from "./parentMig"
import { flattenOverridesBelow, projectMig } from "./projectMig"
import type {
  ElementOverrides,
  ERepository,
  MessageDefinition,
  MessageImplementationGuide,
} from "@/core/types/types"

/** What the user decides for one affected path. */
export type RebaseAction = "keep" | "drop"

/** One declared override path the move affects, and everything about how. */
export interface RebaseFinding {
  path: string
  /** The element's name in the target version, else the source's, else the last path step. */
  name: string
  /** The path doesn't exist in the target version — keeping it makes it an orphan. */
  orphan: boolean
  /**
   * ISO baseline shifts under fields this MIG declares — `a` is the source
   * version's baseline, `b` the target's. Empty when nothing moved.
   */
  baseline: FieldChange[]
  /** Declared fields that would now restate the target's baseline (pruned on apply). */
  redundant: FieldKey[]
  /** Rules this MIG overlays that no longer exist at the element. */
  missingRules: string[]
  /** The default resolution: drop an orphan, keep everything else. */
  suggested: RebaseAction
}

export interface RebasePlan {
  /** Message identifier the MIG targets today. */
  from: string
  /** Message identifier it would move to. */
  to: string
  /** Affected declared paths, in the target's document order (orphans last). */
  findings: RebaseFinding[]
  /** Declared override paths the move leaves alone. */
  unaffected: number
  /** Elements the target version adds / drops, for a sense of the move's size. */
  addedElements: number
  removedElements: number
  /** Chain problems the move would create (parent or children left behind). */
  warnings: string[]
}

const lastStep = (path: string) => path.slice(path.lastIndexOf("/") + 1)

/** The default resolutions — what the screen starts with. */
export function suggestedActions(plan: RebasePlan): Map<string, RebaseAction> {
  return new Map(plan.findings.map((f) => [f.path, f.suggested]))
}

/** Whether a finding is worth a row at all (a plan only carries these). */
const isAffected = (f: Omit<RebaseFinding, "suggested">) =>
  f.orphan ||
  f.baseline.length > 0 ||
  f.redundant.length > 0 ||
  f.missingRules.length > 0

/**
 * Plan a move of `mig` from message version `from` to version `to`. Pure: reads
 * the stored MIGs to resolve the chain and to spot relatives the move would
 * leave behind, and returns findings only for paths `mig` itself declares —
 * an ancestor's overrides are that ancestor's to re-base.
 */
export function planRebase(
  mig: MessageImplementationGuide,
  allMigs: MessageImplementationGuide[],
  from: MessageDefinition,
  to: MessageDefinition
): RebasePlan {
  const { chain } = resolveParentChain(mig, allMigs)
  const before = projectMig(from, chain)
  const after = projectMig(to, chain)

  // Baseline shifts, keyed by path. The effective reading would show nothing
  // where an override pins the field — which is precisely the case that needs
  // review, so this reads the ISO side.
  const shifted = new Map<string, PathDiff>()
  let addedElements = 0
  let removedElements = 0
  for (const d of diffProjections(before, after, { on: "iso" })) {
    if (d.kind === "added") addedElements++
    else if (d.kind === "removed") removedElements++
    else shifted.set(d.path, d)
  }

  // The baseline a field would prune against after the move: the chain below
  // this MIG, resolved over the *target* message.
  const inherited = flattenOverridesBelow(after, after.leafDepth)

  const findings: RebaseFinding[] = []
  let unaffected = 0
  for (const [path, override] of Object.entries(mig.elementOverrides)) {
    const node = after.byPath.get(path)
    const declared = new Set(FIELD_KEYS.filter((k) => k in override))

    const baseline = node
      ? (shifted.get(path)?.fields ?? []).filter(
          (c) => c.ref.type === "field" && declared.has(c.ref.field)
        )
      : []

    const redundant = node
      ? [...declared].filter((field) =>
          isBaselineNoOp(field, override[field], node.element, inherited[path])
        )
      : []

    // An overlay on a rule the target element doesn't carry (and no chain layer
    // adds) has nothing left to overlay. The projection's constraint list is
    // exactly ISO ∪ chain-added, so absence from it is the test.
    const present = new Set(node?.constraints.map((c) => c.name) ?? [])
    const missingRules = node
      ? Object.keys(override.constraintOverrides ?? {}).filter(
          (name) => !present.has(name)
        )
      : []

    const finding = {
      path,
      name:
        node?.element.name ??
        before.byPath.get(path)?.element.name ??
        lastStep(path),
      orphan: !node,
      baseline,
      redundant,
      missingRules,
    }
    if (isAffected(finding))
      findings.push({ ...finding, suggested: finding.orphan ? "drop" : "keep" })
    else unaffected++
  }

  // Document order for the paths that survive; orphans have none, so they trail.
  const rank = (path: string) =>
    after.byPath.get(path)?.ordinal ?? Number.POSITIVE_INFINITY
  findings.sort(
    (a, b) => rank(a.path) - rank(b.path) || a.path.localeCompare(b.path)
  )

  return {
    from: from.identifier,
    to: to.identifier,
    findings,
    unaffected,
    addedElements,
    removedElements,
    warnings: chainWarnings(mig, allMigs, to.identifier),
  }
}

/**
 * Relatives the move would strand. A parent link is only *eligible* between
 * MIGs on the same message version, so re-basing one end of a link leaves a
 * pairing the picker would never have allowed — the chain still resolves (paths
 * are strings), but it is no longer a like-for-like overlay and the user should
 * know before, not after.
 */
function chainWarnings(
  mig: MessageImplementationGuide,
  allMigs: MessageImplementationGuide[],
  target: string
): string[] {
  const out: string[] = []
  const parent = resolveParent(mig, allMigs)
  if (parent && parent.messageIdentifier !== target) {
    out.push(
      `Its parent “${parent.name} ${parent.version}” still targets ${parent.messageIdentifier}.`
    )
  }
  const children = allMigs.filter(
    (m) =>
      m.id !== mig.id &&
      resolveParent(m, allMigs)?.id === mig.id &&
      m.messageIdentifier !== target
  )
  for (const child of children) {
    out.push(
      `Its child “${child.name} ${child.version}” still targets ${child.messageIdentifier}.`
    )
  }
  return out
}

/**
 * Apply a planned re-base: point `mig` at `to`, drop the overrides the user
 * resolved as `"drop"`, then prune what the new baselines make redundant (the
 * same pruning the editor and the import path apply). Paths the plan didn't
 * flag, and findings with no entry in `actions`, are kept.
 */
export function applyRebase(
  mig: MessageImplementationGuide,
  to: MessageDefinition,
  actions: Map<string, RebaseAction>,
  repo: ERepository,
  allMigs: MessageImplementationGuide[]
): MessageImplementationGuide {
  const elementOverrides: ElementOverrides = {}
  for (const [path, override] of Object.entries(mig.elementOverrides)) {
    if (actions.get(path) === "drop") continue
    elementOverrides[path] = override
  }
  const moved: MessageImplementationGuide = {
    ...mig,
    messageIdentifier: to.identifier,
    elementOverrides,
  }
  // Normalize against the *moved* MIG's own view of the world — its message is
  // now the target and its chain resolves from a pool where it has already
  // moved. Replace-or-prepend rather than map: a MIG that isn't in the pool yet
  // would otherwise be missing from it entirely.
  return normalizeMig(moved, repo, [
    moved,
    ...allMigs.filter((m) => m.id !== moved.id),
  ])
}
