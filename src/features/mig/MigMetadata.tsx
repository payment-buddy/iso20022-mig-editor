import { useState, type ReactNode } from "react"
import { WarningIcon } from "@phosphor-icons/react"
import {
  addAnnotation,
  addConstraintAnnotation,
  removeAnnotation,
  removeConstraintAnnotation,
} from "@/core/mig/annotations"
import {
  eligibleParents,
  missingParentLabel,
  parentKeyOf,
  resolveParent,
} from "@/core/mig/parentMig"
import type { MessageImplementationGuide } from "@/core/types/types"
import { hashFor } from "@/app/routes"
import { Alert, AlertTitle } from "@/components/ui/alert"
import { EditableList } from "@/components/ui/editable-list"
import { InlineEdit } from "@/components/ui/inline-edit"
import { InlineSelect } from "@/components/ui/inline-select"

/**
 * Editable MIG metadata block: Description (inline
 * textarea), Parent MIG (eligible-parent dropdown with a link and a not-loaded
 * warning), and the shared element- and constraint-annotation names (values are
 * then filled per target in the detail panels). Version is inline-edit —
 * committing it (or renaming via the editor header) re-keys the MIG via
 * `onRename` (which re-routes on success and returns an error message on failure).
 */
/** Option value standing in for a parent link that can't be resolved to an id. */
const MISSING_PARENT = "\0missing"

export function MigMetadata({
  mig,
  allMigs,
  onChange,
  onRename,
}: {
  mig: MessageImplementationGuide
  allMigs: MessageImplementationGuide[]
  onChange: (next: MessageImplementationGuide) => void
  /** Rename to a new name/version (new identity key). Returns an error, or `null`. */
  onRename: (name: string, version: string) => Promise<string | null>
}) {
  const [renameError, setRenameError] = useState<string | null>(null)
  const rename = (name: string, version: string) => {
    void onRename(name, version).then(setRenameError)
  }
  const eligible = eligibleParents(allMigs, mig)
  // The picker's option values are parent *ids*; an unresolved link (a file
  // named a parent we don't have) has none, so it shows the key it named.
  const parent = resolveParent(mig, allMigs)
  const parentValue = parent?.id ?? ""
  const parentKey = parentKeyOf(mig.parent, allMigs)

  const options = [
    { value: "", label: "(none)" },
    ...eligible.map((m) => ({
      value: m.id,
      label: `${m.name} ${m.version}`,
    })),
  ]
  // Keep the current parent selectable even if it's missing/not loaded.
  if (mig.parent && !parent) {
    options.push({
      value: MISSING_PARENT,
      label: `${missingParentLabel(mig.parent)} (not loaded)`,
    })
  }

  const setParent = (id: string) => {
    // Selecting the placeholder for an unresolved link is a no-op.
    if (id === MISSING_PARENT) return
    const next = { ...mig }
    if (id) next.parent = { kind: "id", id }
    else delete next.parent
    onChange(next)
  }

  const setDescription = (text: string) => {
    const next = { ...mig }
    if (text.trim()) next.description = text
    else delete next.description
    onChange(next)
  }

  // Apply add/remove of element-annotation names; removals cascade into every
  // element override (handled by removeAnnotation).
  const setElementAnnotations = (next: string[]) => {
    const current = mig.elementAnnotationNames ?? []
    let result = mig
    for (const name of current.filter((n) => !next.includes(n))) {
      result = removeAnnotation(result, name)
    }
    for (const name of next.filter((n) => !current.includes(n))) {
      result = addAnnotation(result, name)
    }
    onChange(result)
  }

  // Same, for the independent constraint-annotation names; removals cascade into
  // every additional constraint (handled by removeConstraintAnnotation).
  const setConstraintAnnotations = (next: string[]) => {
    const current = mig.constraintAnnotationNames ?? []
    let result = mig
    for (const name of current.filter((n) => !next.includes(n))) {
      result = removeConstraintAnnotation(result, name)
    }
    for (const name of next.filter((n) => !current.includes(n))) {
      result = addConstraintAnnotation(result, name)
    }
    onChange(result)
  }

  return (
    <section aria-label="MIG metadata" className="flex flex-col gap-3">
      {/* The MIG name is edited inline in the editor header (same rename flow). */}
      <Row label="Version">
        <InlineEdit
          value={mig.version}
          onCommit={(v) => rename(mig.name, v)}
          ariaLabel="Version"
          placeholder="Version"
        />
      </Row>
      {renameError && (
        <p role="alert" className="text-xs text-destructive">
          {renameError}
        </p>
      )}
      <Row label="Parent MIG">
        <div className="flex flex-col gap-1">
          <InlineSelect
            value={mig.parent && !parent ? MISSING_PARENT : parentValue}
            options={options}
            onCommit={setParent}
            ariaLabel="Parent MIG"
            // The selected parent's name links to its own MIG page.
            renderValue={(label) =>
              parentKey ? (
                <a
                  href={hashFor({ name: "mig", key: parentKey })}
                  className="text-primary underline-offset-4 hover:underline"
                >
                  {label}
                </a>
              ) : (
                label
              )
            }
          />
          {mig.parent && !parent && (
            // `role={undefined}` drops Alert's default `role="alert"`: this is a
            // standing description of the MIG's parent field, not something that
            // just happened, and it is present from the moment the panel opens.
            // Announcing it as an alert would interrupt over a static fact.
            <Alert variant="warning" role={undefined}>
              <WarningIcon aria-hidden />
              <AlertTitle>
                References “{missingParentLabel(mig.parent)}”, which isn’t
                loaded.
              </AlertTitle>
            </Alert>
          )}
        </div>
      </Row>
      <Row label="Description">
        <InlineEdit
          value={mig.description ?? ""}
          onCommit={setDescription}
          ariaLabel="Description"
          placeholder="Add a description…"
          multiline
        />
      </Row>
      <Row label="Element annotations">
        <EditableList
          values={mig.elementAnnotationNames ?? []}
          onChange={setElementAnnotations}
          ariaLabel="Element annotations"
          placeholder="Add an annotation name…"
        />
      </Row>
      <Row label="Constraint annotations">
        <EditableList
          values={mig.constraintAnnotationNames ?? []}
          onChange={setConstraintAnnotations}
          ariaLabel="Constraint annotations"
          placeholder="Add an annotation name…"
        />
      </Row>
    </section>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 sm:flex-row sm:gap-3">
      <div className="pt-1 text-[0.625rem] tracking-wide text-muted-foreground uppercase sm:w-28 sm:shrink-0">
        {label}
      </div>
      <div className="min-w-0 flex-1 text-sm">{children}</div>
    </div>
  )
}
