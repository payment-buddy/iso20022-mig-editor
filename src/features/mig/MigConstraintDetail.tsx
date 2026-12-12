import { useState } from "react"
import {
  CheckIcon,
  ProhibitIcon,
  TrashIcon,
  WarningIcon,
} from "@phosphor-icons/react"
import type { Constraint, MessageElement } from "@/core/types/types"
import { validateConstraintExpression } from "@/core/mig/expression"
import type { ConstraintChanges } from "@/core/mig/overrides"
import { isReservedName } from "@/core/mig/reservedName"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { DotsMenu } from "@/components/ui/dots-menu"
import { InlineEdit } from "@/components/ui/inline-edit"
import { DetailSection } from "@/components/ui/detail-panel"
import { LayerChip } from "@/features/tree/LayerChip"
import { ownIdentity } from "@/features/tree/layers"

/**
 * The kebab menu of a MIG-specific (additional) constraint, shown in the
 * rule's header in the constraint list: disable (kept in the MIG but not
 * enforced) / enable, and delete behind a confirmation.
 */
export function ConstraintActions({
  name,
  disabled,
  onToggleDisabled,
  onDelete,
}: {
  name: string
  /** Whether the rule is switched off (kept but not enforced). */
  disabled: boolean
  onToggleDisabled: (value: boolean) => void
  onDelete: () => void
}) {
  const [confirmOpen, setConfirmOpen] = useState(false)
  return (
    <>
      <DotsMenu
        label="Constraint actions"
        items={[
          disabled
            ? {
                label: "Enable",
                icon: CheckIcon,
                onSelect: () => onToggleDisabled(false),
              }
            : {
                label: "Disable",
                icon: ProhibitIcon,
                onSelect: () => onToggleDisabled(true),
              },
          {
            label: "Delete",
            icon: TrashIcon,
            destructive: true,
            onSelect: () => setConfirmOpen(true),
          },
        ]}
      />
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={`Delete “${name}”?`}
        description="This removes the constraint from this MIG. This cannot be undone."
        confirmLabel="Delete"
        destructive
        onConfirm={onDelete}
      />
    </>
  )
}

/**
 * Editable body of a MIG-specific (additional) constraint in the constraint
 * list: inline-edit name, definition, expression and custom properties. The
 * name stays unique within the element — a rename that is blank, unchanged,
 * already taken by a sibling constraint, or a name no map can hold
 * (`reservedName.ts`) is rejected (the field reverts).
 * Standard and inherited constraints use the overlay view instead.
 *
 * The rule's header (in the list) shows its name, state and actions
 * (`ConstraintActions`); the name is repeated here only as the field that
 * renames it.
 */
export function MigConstraintDetail({
  constraint,
  element,
  takenNames,
  annotationNames,
  onUpdate,
}: {
  constraint: Constraint
  /** The element this constraint is attached to — paths resolve against it. */
  element: MessageElement | null
  /** Sibling constraint names (standard + other additional), excluding this one. */
  takenNames: string[]
  /** Declared MIG-level constraint-annotation names (managed in the metadata block). */
  annotationNames: string[]
  /** Apply a change to the rule — any of its name, text or annotation values. */
  onUpdate: (changes: ConstraintChanges) => void
}) {
  const commitName = (text: string) => {
    const name = text.trim()
    if (
      name === "" ||
      name === constraint.name ||
      isReservedName(name) ||
      takenNames.includes(name)
    )
      return
    onUpdate({ name })
  }
  const commitDefinition = (text: string) => {
    if (text !== constraint.definition) onUpdate({ definition: text })
  }
  // Expression is optional; empty clears it (pruned upstream).
  const expression = constraint.expression ?? ""
  const commitExpression = (text: string) => {
    if (text !== expression) onUpdate({ expression: text })
  }
  // Advisory syntax + path checks (never block editing/export): paths
  // must resolve to nested elements/attributes of this constraint's element.
  const expressionWarnings = validateConstraintExpression(expression, element)

  // Per-constraint annotation values (names are declared MIG-level). Empty
  // clears the value; an emptied map prunes the override (handled upstream).
  const annotationValues = constraint.annotations ?? {}
  const setAnnotation = (name: string, value: string) => {
    const next = { ...annotationValues }
    if (value.trim() === "") delete next[name]
    else next[name] = value
    onUpdate({ annotations: next })
  }

  return (
    <DetailSection label="Constraint details">
      <div>
        <div className="text-[0.625rem] tracking-wide text-muted-foreground uppercase">
          Name
        </div>
        <InlineEdit
          value={constraint.name}
          onCommit={commitName}
          ariaLabel="Constraint name"
          placeholder="Constraint name"
        />
      </div>
      <div>
        <div className="text-[0.625rem] tracking-wide text-muted-foreground uppercase">
          Definition
        </div>
        <InlineEdit
          value={constraint.definition}
          onCommit={commitDefinition}
          ariaLabel="Constraint definition"
          placeholder="Add a definition…"
          multiline
        />
      </div>
      <div>
        <div className="text-[0.625rem] tracking-wide text-muted-foreground uppercase">
          Expression
        </div>
        <InlineEdit
          value={expression}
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
      </div>

      {annotationNames.length > 0 && (
        <div className="flex flex-col gap-2">
          <div className="text-[0.625rem] tracking-wide text-muted-foreground uppercase">
            Annotations
          </div>
          {annotationNames.map((name) => {
            const value = annotationValues[name] ?? ""
            return (
              <div key={name} className="flex items-start gap-2">
                <div className="flex w-28 shrink-0 items-center gap-1.5 pt-1.5 text-xs font-medium break-words">
                  {name}
                  {/* An added constraint is wholly this MIG's, so a set value is own. */}
                  {value !== "" && (
                    <LayerChip
                      identity={ownIdentity()}
                      title="Set by this MIG"
                      className="size-3.5"
                    />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <InlineEdit
                    value={value}
                    onCommit={(v) => setAnnotation(name, v)}
                    ariaLabel={`${name} value`}
                    placeholder="—"
                  />
                </div>
              </div>
            )
          })}
        </div>
      )}
    </DetailSection>
  )
}
