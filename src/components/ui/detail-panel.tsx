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

/** The sticky, bordered right-pane region that holds a node's details. */
export function DetailPanel({
  label,
  children,
}: {
  label: string
  children: ReactNode
}) {
  return (
    <div
      role="region"
      aria-label={label}
      className="flex h-fit flex-col gap-3 rounded-lg border border-border p-3 md:sticky md:top-24"
    >
      {children}
    </div>
  )
}
