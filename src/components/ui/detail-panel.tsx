import type { ReactNode } from "react"

/** A labelled field row for the detail panel. */
export function Field({
  label,
  children,
}: {
  label: string
  children: ReactNode
}) {
  return (
    <div>
      <div className="text-[0.625rem] tracking-wide text-muted-foreground uppercase">
        {label}
      </div>
      <div className="text-sm break-words">{children}</div>
    </div>
  )
}

/**
 * A labelled region nested inside a `DetailPanel` — the body of one of an
 * element's rules. No frame of its own: the accordion item around it is the
 * card.
 */
export function DetailSection({
  label,
  children,
}: {
  label: string
  children: ReactNode
}) {
  return (
    <div role="region" aria-label={label} className="flex flex-col gap-3">
      {children}
    </div>
  )
}

/**
 * The right-pane region that holds a node's details. Unframed on purpose: the
 * resize divider already separates it from the tree, and a border here read as
 * a second divider beside it. Following the page on scroll is the tree view's
 * job: it sticks this together with the breadcrumb above it.
 */
export function DetailPanel({
  label,
  children,
}: {
  label: string
  children: ReactNode
}) {
  return (
    <div role="region" aria-label={label} className="flex flex-col gap-3">
      {children}
    </div>
  )
}
