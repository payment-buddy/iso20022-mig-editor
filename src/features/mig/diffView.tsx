import { renderSide, type FieldChange } from "@/core/mig/diff"
import { hashFor } from "@/app/routes"

/**
 * Presentation leaves shared by the Compare and Merge screens. These are the
 * pieces that were identical in both; the screens still own their own
 * top-level behaviour (two-way copy vs. one-way take, upload, revisions).
 */

// Shared 3-column template so the two side headers line up with the field rows;
// the middle column is the gutter that holds the copy/take buttons.
export const COLS = "grid grid-cols-[minmax(0,1fr)_3.25rem_minmax(0,1fr)]"

/** Non-colour cue per change kind (spec §3.11) — glyph for sight, word for AT. */
const MARKERS = {
  added: { glyph: "+", word: "added" },
  removed: { glyph: "−", word: "removed" },
  changed: { glyph: "≠", word: "changed" },
} as const

/**
 * One side of a diff row, tinted by the kind of change it carries. The left
 * column is side `"a"`, the right is `"b"` (Compare: MIG A / MIG B; Merge:
 * current / incoming). Tint the side that carries the change: removed → red on
 * `a`, added → green on `b`, changed → blue on both. A side that renders to
 * `null` is one the MIG doesn't set at all.
 *
 * The tint is never the only signal: a tinted cell also carries a leading
 * glyph and, for assistive tech, the kind in words.
 */
export function Cell({
  change,
  side,
}: {
  change: FieldChange
  side: "a" | "b"
}) {
  const { label, kind } = change
  const value = renderSide(change.ref, change[side])
  const tinted =
    kind === "changed" ||
    (kind === "removed" && side === "a") ||
    (kind === "added" && side === "b")
  const marked = tinted && value !== null
  const tint = !marked
    ? ""
    : kind === "added"
      ? "bg-emerald-500/10"
      : kind === "removed"
        ? "bg-red-500/10"
        : "bg-blue-500/10"
  return (
    <div
      className={`flex flex-wrap items-baseline gap-x-2 px-3 py-1.5 text-sm ${tint}`}
    >
      <span className="text-xs text-muted-foreground">{label}</span>
      {marked && (
        <>
          <span aria-hidden className="font-mono text-xs">
            {MARKERS[kind].glyph}
          </span>
          <span className="sr-only">{MARKERS[kind].word}</span>
        </>
      )}
      <span className="min-w-0 break-words">
        {value === null ? (
          <span className="text-muted-foreground/70 italic">inherits</span>
        ) : (
          value
        )}
      </span>
    </div>
  )
}

/** Full-screen status message (loading / not-found) used before the diff renders. */
export function Notice({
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

/** Inline link back to the home screen, for use inside a {@link Notice}. */
export function Home() {
  return (
    <a
      href={hashFor({ name: "home" })}
      className="text-primary underline-offset-4 hover:underline"
    >
      Home
    </a>
  )
}
