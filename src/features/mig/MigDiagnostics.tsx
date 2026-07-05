import { useState } from "react"
import { CaretRightIcon, WarningIcon } from "@phosphor-icons/react"
import type { Diagnostic } from "@/core/mig/validateMig"
import { cn } from "@/lib/utils"

/**
 * Advisory consistency banner: "<subject> has N issues",
 * expanding to a drawer that lists each diagnostic (element, field, message,
 * path). Clicking one selects its element via `onSelect` — except for a row
 * flagged `orphan`, which has no node in the tree to select (an orphan path, or
 * a MIG-level finding with no path at all), so it renders as static text rather
 * than a button that would do nothing. Renders nothing
 * when the MIG is clean. `subject` defaults to "This MIG" (the editor); Compare
 * passes a MIG name so its two banners are distinct.
 *
 * `onRemove` adds a Remove button to each **orphan** row — the one kind of
 * finding whose fix is a deletion rather than an edit, and the one the tree
 * can't offer, since an orphan has no node to edit from. Read-only screens omit
 * it. Removal goes through the editor's normal undo stack, so it doesn't
 * confirm.
 */
export function MigDiagnostics({
  diagnostics,
  onSelect,
  onRemove,
  subject = "This MIG",
}: {
  diagnostics: Diagnostic[]
  onSelect: (path: string) => void
  onRemove?: (diagnostic: Diagnostic) => void
  subject?: string
}) {
  const [open, setOpen] = useState(false)
  if (diagnostics.length === 0) return null

  const n = diagnostics.length
  return (
    <section
      aria-label={
        subject === "This MIG"
          ? "Consistency diagnostics"
          : `${subject}: consistency diagnostics`
      }
      className="rounded-md border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-500"
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
      >
        <WarningIcon className="size-4 shrink-0" aria-hidden />
        {subject} has {n} {n === 1 ? "issue" : "issues"}
        <CaretRightIcon
          className={cn(
            "ml-auto size-3.5 transition-transform",
            open && "rotate-90"
          )}
          aria-hidden
        />
      </button>

      {open && (
        <ul
          aria-label="Diagnostics"
          className="flex flex-col border-t border-amber-500/30 py-1"
        >
          {diagnostics.map((d, i) => (
            <li
              key={`${d.path}-${d.field}-${d.constraint ?? ""}-${i}`}
              className="flex items-start gap-2 px-3"
            >
              {d.orphan ? (
                <div className="min-w-0 flex-1 py-1 text-xs">
                  <DiagnosticBody diagnostic={d} />
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => onSelect(d.path)}
                  title={`Go to ${d.path}`}
                  className="min-w-0 flex-1 rounded-sm py-1 text-left text-xs outline-none hover:bg-amber-500/15 focus-visible:ring-2 focus-visible:ring-ring/30"
                >
                  <DiagnosticBody diagnostic={d} />
                </button>
              )}
              {onRemove && d.kind === "orphan" && (
                <button
                  type="button"
                  onClick={() => onRemove(d)}
                  aria-label={
                    d.constraint
                      ? `Remove the orphaned "${d.constraint}" overlay at ${d.path}`
                      : `Remove the orphaned override at ${d.path}`
                  }
                  className="mt-1 shrink-0 rounded-sm border border-amber-500/40 px-1.5 py-0.5 text-[0.625rem] outline-none hover:bg-amber-500/20 focus-visible:ring-2 focus-visible:ring-ring/30"
                >
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** One row's content, identical whether or not the row is selectable. */
function DiagnosticBody({ diagnostic }: { diagnostic: Diagnostic }) {
  return (
    <>
      <span className="font-medium">{diagnostic.elementName}</span>
      <span className="text-amber-700/70 dark:text-amber-500/70">
        {" "}
        · {diagnostic.field}
      </span>
      <span className="block text-amber-700/90 dark:text-amber-500/90">
        {diagnostic.message}
      </span>
      {diagnostic.path && (
        <code className="text-[0.625rem] text-amber-700/60 dark:text-amber-500/60">
          {diagnostic.path}
        </code>
      )}
    </>
  )
}
