import type { ReactNode } from "react"
import {
  ArrowCounterClockwiseIcon,
  CheckIcon,
  ProhibitIcon,
  WarningIcon,
} from "@phosphor-icons/react"
import type { ConstraintOverride, MessageElement } from "@/core/types/types"
import { validateConstraintExpression } from "@/core/mig/expression"
import {
  projectedBelow,
  touchedAt,
  type Layer,
  type Projected,
  type ProjectedConstraint,
} from "@/core/mig/projectMig"
import { DotsMenu } from "@/components/ui/dots-menu"
import { InlineEdit } from "@/components/ui/inline-edit"
import { DetailSection } from "@/components/ui/detail-panel"
import { ProvenanceChip } from "./ProvenanceChip"

/**
 * How a rule's panel edits the overlay (`constraintOverrides` entry) this MIG
 * puts on a standard or inherited rule — the same pair the element panel has
 * for an element's fields. `onClear` drops the field, back to inherited.
 */
export interface OverlayEdit {
  onSet: <K extends keyof ConstraintOverride>(
    field: K,
    value: ConstraintOverride[K]
  ) => void
  onClear: (field: keyof ConstraintOverride) => void
}

/**
 * The kebab menu of a standard (ISO) or inherited constraint, shown in the
 * rule's header in the constraint list. One action — Disable / Enable — and no
 * Delete: a rule this MIG didn't add can't be removed. There's no separate
 * "reset to inherited" either: the toggle is tri-state and drops the override
 * when it returns to the inherited baseline.
 */
export function StandardConstraintActions({
  projected,
  leafDepth,
  onSet,
  onClear,
}: {
  projected: ProjectedConstraint
  leafDepth: number
} & OverlayEdit) {
  // The rule is off when the effective override says so.
  const disabledBaseline =
    projectedBelow(projected.disabled, leafDepth).value === true
  const disabledEffective = projected.disabled.effective === true
  const toggleDisabled = () => {
    const value = !disabledEffective
    if (value === disabledBaseline) onClear("disabled")
    else onSet("disabled", value)
  }
  return (
    <DotsMenu
      label="Constraint actions"
      items={[
        disabledEffective
          ? { label: "Enable", icon: CheckIcon, onSelect: toggleDisabled }
          : { label: "Disable", icon: ProhibitIcon, onSelect: toggleDisabled },
      ]}
    />
  )
}

/**
 * Body of a standard (ISO) or inherited constraint in the constraint list.
 * The name is read-only (the rule's identity, shown in its header along with
 * its state and `StandardConstraintActions`), but the MIG can overlay its
 * **definition** and a formal **expression** — tri-state like every other
 * override (absent = inherit, value = set), each with a "Reset to inherited"
 * affordance naming the MIG the baseline comes from, and the expression with
 * the same advisory syntax/path warnings as MIG-added constraints.
 */
export function MigStandardConstraintDetail({
  projected,
  leafDepth,
  layers,
  element,
  annotationNames,
  onSet,
  onClear,
  onSetAnnotation,
}: {
  /** The projected constraint — ISO/declared base plus every layer's touches. */
  projected: ProjectedConstraint
  /** The edited MIG's chain depth; its touches read as "overridden here". */
  leafDepth: number
  /** The projection's chain layers — chip identities for the blame popovers. */
  layers: Layer[]
  /** The element this constraint is attached to — paths resolve against it. */
  element: MessageElement | null
  /** Declared constraint-annotation names of the **current** MIG (own list). */
  annotationNames: string[]
  /** Set/clear (empty value clears) one annotation overlay for the constraint. */
  onSetAnnotation: (name: string, value: string) => void
} & OverlayEdit) {
  // Effective + inherited-baseline for one overlay facet, from the projection:
  // the baseline is the value in force below this MIG (an ancestor's overlay or
  // declaration, else the ISO base); the leaf's own overlay wins when present.
  // Commit drops the override when the value returns to that baseline.
  const field = (p: Projected<string>) => {
    const b = projectedBelow(p, leafDepth)
    const overridden = touchedAt(p, leafDepth)
    return {
      baseline: b.value,
      overridden,
      text: (overridden ? (p.effective ?? null) : b.value) ?? "",
    }
  }
  /** The facet's layer chip + blame popover (nothing for an untouched base). */
  const chipFor = (p: Projected<string>, label: string) => (
    <ProvenanceChip
      projected={p}
      layers={layers}
      leafDepth={leafDepth}
      render={(v) => v || "—"}
      label={label}
    />
  )

  const definition = field(projected.definition)
  const commitDefinition = (text: string) => {
    const value = text === "" ? null : text
    if (value === definition.baseline) onClear("definition")
    else onSet("definition", value)
  }

  const expression = field(projected.expression)
  const commitExpression = (text: string) => {
    const value = text === "" ? null : text
    if (value === expression.baseline) onClear("expression")
    else onSet("expression", value)
  }
  const expressionWarnings = validateConstraintExpression(
    expression.text,
    element
  )

  const disabledEffective = projected.disabled.effective === true

  return (
    <DetailSection label="Constraint details">
      <OverrideField
        label="Definition"
        overridden={definition.overridden}
        provenance={chipFor(projected.definition, "Definition")}
        onReset={() => onClear("definition")}
      >
        <InlineEdit
          value={definition.text}
          onCommit={commitDefinition}
          ariaLabel="Constraint definition"
          placeholder="Add a definition…"
          multiline
        />
      </OverrideField>

      <OverrideField
        label="Expression"
        overridden={expression.overridden}
        provenance={chipFor(projected.expression, "Expression")}
        onReset={() => onClear("expression")}
      >
        <InlineEdit
          value={expression.text}
          onCommit={commitExpression}
          ariaLabel="Constraint expression"
          placeholder="Add an expression…"
          multiline
        />
        {expressionWarnings.map((warning) => (
          <p
            key={warning}
            role="alert"
            className="mt-1 flex items-center gap-1 text-xs text-amber-600 dark:text-amber-500"
          >
            <WarningIcon className="size-3 shrink-0" aria-hidden />
            {warning}
          </p>
        ))}
      </OverrideField>

      {annotationNames.length > 0 && (
        <div className="flex flex-col gap-2">
          <div className="text-[0.625rem] tracking-wide text-muted-foreground uppercase">
            Annotations
          </div>
          {annotationNames.map((name) => {
            // Annotations have no ISO baseline: a value is set by this MIG (own)
            // or inherited from the base constraint / an ancestor's overlay;
            // show the effective value + provenance, mirroring the element
            // detail panel. A cleared value (null/empty in force) reads unset.
            const p = projected.annotations[name]
            const ownTouch = p?.stack.find((t) => t.layer.depth === leafDepth)
            const ownVal = ownTouch?.value ?? undefined
            const inheritedBelow = p ? projectedBelow(p, leafDepth) : null
            const inhVal = inheritedBelow?.value ?? undefined
            const overridden = ownVal != null && ownVal !== ""
            const inheritedHere = !overridden && inhVal != null && inhVal !== ""
            const value =
              (overridden ? ownVal : inheritedHere ? inhVal : "") ?? ""
            return (
              <div key={name} className="flex items-start gap-2">
                <div className="flex w-28 shrink-0 items-center gap-1.5 pt-1.5 text-xs font-medium break-words">
                  {name}
                  {p && chipFor(p, name)}
                </div>
                <div className="min-w-0 flex-1">
                  <InlineEdit
                    value={value}
                    onCommit={(v) => onSetAnnotation(name, v)}
                    ariaLabel={`${name} value`}
                    placeholder="—"
                  />
                </div>
              </div>
            )
          })}
        </div>
      )}

      {disabledEffective && (
        <p
          role="alert"
          className="flex items-center gap-1 border-t border-border pt-3 text-xs text-amber-600 dark:text-amber-500"
        >
          <WarningIcon className="size-3 shrink-0" aria-hidden />
          Disabling this rule is looser than the original.
        </p>
      )}
    </DetailSection>
  )
}

/**
 * A labelled override field: the facet's layer chip + blame popover (matching
 * the element detail panel), plus a reset affordance when overridden here.
 */
function OverrideField({
  label,
  overridden,
  provenance = null,
  onReset,
  children,
}: {
  label: string
  overridden: boolean
  /** The facet's layer chip + blame popover. */
  provenance?: ReactNode
  onReset: () => void
  children: ReactNode
}) {
  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <span className="text-[0.625rem] tracking-wide text-muted-foreground uppercase">
            {label}
          </span>
          {provenance}
        </div>
        {overridden && (
          <button
            type="button"
            onClick={onReset}
            className="flex items-center gap-1 rounded-sm text-[0.625rem] text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/30"
          >
            <ArrowCounterClockwiseIcon className="size-3" aria-hidden />
            Reset to inherited
          </button>
        )}
      </div>
      {children}
    </div>
  )
}
