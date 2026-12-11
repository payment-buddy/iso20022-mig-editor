import type { MouseEvent, ReactNode } from "react"
import { cn } from "@/lib/utils"

export interface Crumb {
  label: ReactNode
  /** Where the crumb leads. The last crumb is the page itself and takes none. */
  href?: string
  /** Runs before the link is followed; `preventDefault()` to hold it back. */
  onClick?: (event: MouseEvent<HTMLAnchorElement>) => void
}

/**
 * Where a screen sits and the way back up: `MIGs › EPC SCT Inst 1.0 › History`.
 * Every screen below the two top-level lists carries one, in the same place
 * above its title, so "back" is always the crumb to the left of where you are.
 *
 * Not to be confused with `features/tree/Breadcrumb.tsx`, which spells the
 * selected *element's* path inside a message.
 */
export function PageBreadcrumb({
  crumbs,
  className,
}: {
  crumbs: Crumb[]
  className?: string
}) {
  return (
    <nav aria-label="Breadcrumb" className={cn("min-w-0", className)}>
      <ol className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
        {crumbs.map((crumb, i) => (
          <li key={i} className="flex min-w-0 items-center gap-x-1.5">
            {i > 0 && (
              <span aria-hidden className="text-muted-foreground/60">
                ›
              </span>
            )}
            {crumb.href !== undefined ? (
              <a
                href={crumb.href}
                onClick={crumb.onClick}
                className="rounded-sm underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring/30"
              >
                {crumb.label}
              </a>
            ) : (
              <span
                aria-current={i === crumbs.length - 1 ? "page" : undefined}
                className="truncate text-foreground"
              >
                {crumb.label}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  )
}
