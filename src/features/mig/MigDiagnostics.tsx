import { useState } from "react"
import { CaretRightIcon, WarningIcon } from "@phosphor-icons/react"
import { Alert } from "@/components/ui/alert"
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
 *
 * `onRename` adds a Rename button to each **clash** row — an added rule under
 * a standard rule's name. The tree can't offer that fix either: the name
 * opens the standard rule, never the added one.
 *
 * Built on `components/ui/alert` for its container — border, radius, surface,
 * warning tint and text scale — but not its inner layout. Alert only switches to
 * `grid-cols-[auto_1fr]` when it has a *direct* `>svg` child; the icon here lives
 * inside the toggle button (so clicking it expands the list), which leaves Alert
 * a plain one-column grid and lets the header and body stack full width. The
 * padding and row gap are then dropped so the body's divider and each row's
 * hover fill reach both edges.
 */
export function MigDiagnostics({
  diagnostics,
  onSelect,
  onRemove,
  onRename,
  subject = "This MIG",
}: {
  diagnostics: Diagnostic[]
  onSelect: (path: string) => void
  onRemove?: (diagnostic: Diagnostic) => void
  onRename?: (diagnostic: Diagnostic) => void
  subject?: string
}) {
  const [open, setOpen] = useState(false)
  if (diagnostics.length === 0) return null

  const n = diagnostics.length
  return (
    <Alert
      variant="warning"
      // A region, not an alert: it is on screen from the moment the MIG loads
      // and is navigated to deliberately, so it must not interrupt.
      role="region"
      aria-label={
        subject === "This MIG"
          ? "Consistency diagnostics"
          : `${subject}: consistency diagnostics`
      }
      // Alert's own padding and row gap are dropped: the header is a
      // full-width toggle and the body's divider has to reach both edges, so
      // this row owns its spacing. Everything else — border, radius, surface,
      // tier colour, text scale — still comes from the component.
      className="gap-0 p-0"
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
          className="flex flex-col border-t border-warning/30 py-1"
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
                  className="min-w-0 flex-1 rounded-sm py-1 text-left text-xs outline-none hover:bg-warning/15 focus-visible:ring-2 focus-visible:ring-ring/30"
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
                  className="mt-1 shrink-0 rounded-sm border border-warning/40 px-1.5 py-0.5 text-[0.625rem] outline-none hover:bg-warning/20 focus-visible:ring-2 focus-visible:ring-ring/30"
                >
                  Remove
                </button>
              )}
              {onRename && d.kind === "clash" && (
                <button
                  type="button"
                  onClick={() => onRename(d)}
                  aria-label={`Rename the added "${d.constraint}" rule at ${d.path}`}
                  className="mt-1 shrink-0 rounded-sm border border-warning/40 px-1.5 py-0.5 text-[0.625rem] outline-none hover:bg-warning/20 focus-visible:ring-2 focus-visible:ring-ring/30"
                >
                  Rename
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Alert>
  )
}

/** One row's content, identical whether or not the row is selectable. */
function DiagnosticBody({ diagnostic }: { diagnostic: Diagnostic }) {
  return (
    <>
      <span className="font-medium">{diagnostic.elementName}</span>
      <span className="text-warning/70"> · {diagnostic.field}</span>
      <span className="block text-warning/90">{diagnostic.message}</span>
      {diagnostic.path && (
        <code className="text-[0.625rem] text-warning/60">
          {diagnostic.path}
        </code>
      )}
    </>
  )
}
