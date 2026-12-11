import { useId, useRef, useState, type ReactNode } from "react"
import { CaretDownIcon, WarningIcon } from "@phosphor-icons/react"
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
 * then filled per target in the detail panels). The MIG's identity — name and
 * version — is not here: both are edited on the editor header's title line.
 *
 * The description is always shown. The rest is set once and rarely revisited,
 * so it sits in a "Properties" disclosure that starts closed: one row above
 * the tree instead of three. The closed row summarises what is inside, so
 * nothing is hidden blind; opened, the fields take that row's place and a
 * "Hide properties" link under them closes it again. Whether it is open is
 * remembered across MIGs and reloads (someone setting a MIG up can keep it
 * open).
 */
/** localStorage key remembering whether the Properties disclosure is open. */
const OPEN_KEY = "mig-properties-open"

// Storage can be unavailable (private mode, blocked) — the preference is a
// nicety, so failing to read or write it just means "closed, not remembered".
function readOpen(): boolean {
  try {
    return localStorage.getItem(OPEN_KEY) === "1"
  } catch {
    return false
  }
}

function writeOpen(open: boolean) {
  try {
    if (open) localStorage.setItem(OPEN_KEY, "1")
    else localStorage.removeItem(OPEN_KEY)
  } catch {
    // Not remembered; nothing else depends on it.
  }
}

const counted = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`

/** Option value standing in for a parent link that can't be resolved to an id. */
const MISSING_PARENT = "\0missing"

export function MigMetadata({
  mig,
  allMigs,
  onChange,
}: {
  mig: MessageImplementationGuide
  allMigs: MessageImplementationGuide[]
  onChange: (next: MessageImplementationGuide) => void
}) {
  const [open, setOpen] = useState(readOpen)
  const panelId = useId()
  // Toggling swaps one button for the other (the closed row, or the "Hide
  // properties" link), so the one that was clicked unmounts. Hand keyboard
  // focus to its replacement — but only after a toggle, never on first mount.
  const toggled = useRef(false)
  const toggle = () => {
    toggled.current = true
    writeOpen(!open)
    setOpen(!open)
  }
  const focusAfterToggle = (el: HTMLButtonElement | null) => {
    if (!el || !toggled.current) return
    toggled.current = false
    el.focus()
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

  // What the closed row says is inside.
  // The parent link that names a MIG we don't have, if that is the case.
  const missingParent = parent ? undefined : mig.parent
  const elementCount = mig.elementAnnotationNames?.length ?? 0
  const constraintCount = mig.constraintAnnotationNames?.length ?? 0
  const summary = [
    parent && `parent ${parent.name} ${parent.version}`,
    elementCount > 0 && counted(elementCount, "element annotation"),
    constraintCount > 0 && counted(constraintCount, "constraint annotation"),
  ].filter((part): part is string => Boolean(part))

  return (
    <section aria-label="MIG metadata" className="flex flex-col gap-3">
      {/* The description is what a reader wants on every visit, so it stays
          out here, above the disclosure. */}
      <Row label="Description">
        <InlineEdit
          value={mig.description ?? ""}
          onCommit={setDescription}
          ariaLabel="Description"
          placeholder="Add a description…"
          multiline
        />
      </Row>
      {!open && (
        <button
          ref={focusAfterToggle}
          type="button"
          aria-expanded={false}
          onClick={toggle}
          // Laid out as a `Row`, so its label and summary sit in the same two
          // columns as Description above; the caret takes the place of the
          // pencil at the value cell's right edge.
          className="group flex flex-col gap-1 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/30 sm:flex-row sm:gap-3"
        >
          <span className={LABEL_CLASS}>Properties</span>
          <span className="flex min-w-0 flex-1 items-start justify-between gap-2 rounded-md border border-transparent px-2 py-1 text-sm transition-colors group-hover:border-border">
            <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
              {/* An unresolved parent stays visible while closed: icon plus
                  words, never the colour alone. */}
              {missingParent && (
                <span className="flex shrink-0 items-center gap-1 text-amber-700 dark:text-amber-500">
                  <WarningIcon className="size-3.5" aria-hidden />
                  parent {missingParentLabel(missingParent)} (not loaded)
                  {summary.length > 0 && <span aria-hidden>·</span>}
                </span>
              )}
              <span className="truncate">
                {summary.length > 0
                  ? summary.join(" · ")
                  : // Empty reads as it does in every inline-edit field.
                    !missingParent && (
                      <span className="italic">{"<none>"}</span>
                    )}
              </span>
            </span>
            {/* Revealed like a field's pencil: on hover, or on keyboard focus. */}
            <span className="mt-0.5 shrink-0 p-0.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
              <CaretDownIcon className="size-3.5" aria-hidden />
            </span>
          </span>
        </button>
      )}
      {open && (
        <div id={panelId} className="group/props flex flex-col gap-3">
          {/* The MIG's name and version are edited inline in the editor header. */}
          <Row label="Parent MIG">
            <div className="flex flex-col gap-1">
              <InlineSelect
                value={missingParent ? MISSING_PARENT : parentValue}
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
              {missingParent && (
                // `role={undefined}` drops Alert's default `role="alert"`: this is a
                // standing description of the MIG's parent field, not something that
                // just happened, and it is present from the moment the panel opens.
                // Announcing it as an alert would interrupt over a static fact.
                <Alert variant="warning" role={undefined}>
                  <WarningIcon aria-hidden />
                  <AlertTitle>
                    References “{missingParentLabel(missingParent)}”, which
                    isn’t loaded.
                  </AlertTitle>
                </Alert>
              )}
            </div>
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
          {/* Closing is a text link in the value column, like the long
              description's "Show less" — the rows above have taken the
              Properties row's place, so there is no header left to click.
              Like a field's pencil it stays out of sight until the pointer or
              keyboard focus is somewhere in the panel. */}
          <button
            ref={focusAfterToggle}
            type="button"
            aria-expanded
            aria-controls={panelId}
            onClick={toggle}
            className="self-start rounded-sm px-2 text-xs text-primary opacity-0 transition-opacity outline-none group-focus-within/props:opacity-100 group-hover/props:opacity-100 hover:underline focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring/30 sm:ml-31"
          >
            Hide properties
          </button>
        </div>
      )}
    </section>
  )
}

/** The label column, shared by every `Row` and the Properties toggle. */
const LABEL_CLASS =
  "pt-1 text-[0.625rem] tracking-wide text-muted-foreground uppercase sm:w-28 sm:shrink-0"

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 sm:flex-row sm:gap-3">
      <div className={LABEL_CLASS}>{label}</div>
      <div className="min-w-0 flex-1 text-sm">{children}</div>
    </div>
  )
}
