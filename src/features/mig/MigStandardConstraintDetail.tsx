import type { ReactNode } from "react"
import {
  ArrowCounterClockwiseIcon,
  CheckIcon,
  ProhibitIcon,
  WarningIcon,
} from "@phosphor-icons/react"
import type { MessageElement } from "@/core/types/types"
import { validateConstraintExpression } from "@/core/mig/expression"
import { parseNodeRef } from "@/core/model/path"
import {
  projectedBelow,
  touchedAt,
  type Layer,
  type Projected,
  type ProjectedConstraint,
} from "@/core/mig/projectMig"
import { DotsMenu, type DotsMenuItem } from "@/components/ui/dots-menu"
import { InlineEdit } from "@/components/ui/inline-edit"
import { DetailPanel, Field } from "@/components/ui/detail-panel"
import { ProvenanceChip } from "./ProvenanceChip"

/**
 * Detail panel for a standard (ISO) or inherited constraint.
 * The name is read-only (the rule's identity), but the MIG can overlay its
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
  path,
  annotationNames,
  onSetDefinition,
  onClearDefinition,
  onSetExpression,
  onClearExpression,
  onSetDisabled,
  onClearDisabled,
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
  /** Full xmlPath of the constraint (for display). */
  path: string
  /** Declared constraint-annotation names of the **current** MIG (own list). */
  annotationNames: string[]
  onSetDefinition: (value: string | null) => void
  onClearDefinition: () => void
  onSetExpression: (value: string | null) => void
  onClearExpression: () => void
  onSetDisabled: (value: boolean) => void
  onClearDisabled: () => void
  /** Set/clear (empty value clears) one annotation overlay for the constraint. */
  onSetAnnotation: (name: string, value: string) => void
}) {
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
    if (value === definition.baseline) onClearDefinition()
    else onSetDefinition(value)
  }

  const expression = field(projected.expression)
  const commitExpression = (text: string) => {
    const value = text === "" ? null : text
    if (value === expression.baseline) onClearExpression()
    else onSetExpression(value)
  }
  const expressionWarnings = validateConstraintExpression(
    expression.text,
    element
  )

  // Disable toggle (tri-state): the rule is off when the effective override says
  // so; toggling back to the inherited baseline drops the override.
  const disabledBelow = projectedBelow(projected.disabled, leafDepth)
  const disabledBaseline = disabledBelow.value === true
  const disabledEffective = projected.disabled.effective === true
  const toggleDisabled = () => {
    const value = !disabledEffective
    if (value === disabledBaseline) onClearDisabled()
    else onSetDisabled(value)
  }

  // Disabling/enabling lives in a kebab menu on the name row — like the
  // added-constraint panel, but with no Delete (a standard/inherited rule can't
  // be removed). There's no separate "reset to inherited": `toggleDisabled`
  // already drops the override when it returns to the inherited baseline.
  const actions: DotsMenuItem[] = [
    disabledEffective
      ? { label: "Enable", icon: CheckIcon, onSelect: toggleDisabled }
      : { label: "Disable", icon: ProhibitIcon, onSelect: toggleDisabled },
  ]

  // This MIG explicitly turned a rule back on that an ancestor disabled — the one
  // override with no visible field change, so it gets its own badge.
  const reEnabled = projected.disabled.stack.some(
    (t) => t.layer.depth === leafDepth && t.value === false
  )

  return (
    <DetailPanel label="Constraint details">
      <div className="flex items-center gap-1.5 font-medium">
        <CheckIcon
          className="size-3.5 shrink-0 text-muted-foreground"
          aria-hidden
        />
        <span className="min-w-0 flex-1 truncate">{projected.name}</span>
        {disabledEffective && (
          <span className="shrink-0 rounded-sm bg-muted px-1.5 py-0.5 text-[0.625rem] font-medium tracking-wide text-muted-foreground uppercase">
            disabled
          </span>
        )}
        {reEnabled && (
          <span className="shrink-0 rounded-sm bg-provenance-own/10 px-1.5 py-0.5 text-[0.625rem] font-medium tracking-wide text-provenance-own uppercase">
            enabled
          </span>
        )}
        <DotsMenu label="Constraint actions" items={actions} />
      </div>
      <Field label="XML path">
        <code className="text-xs">{parseNodeRef(path).path}</code>
      </Field>

      <OverrideField
        label="Definition"
        overridden={definition.overridden}
        provenance={chipFor(projected.definition, "Definition")}
        onReset={onClearDefinition}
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
        onReset={onClearExpression}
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
    </DetailPanel>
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
