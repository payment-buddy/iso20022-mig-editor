import type { ReactNode } from "react"
import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"

/**
 * The app's badge vocabulary — one wrapper per tone, over the stock shadcn
 * `Badge`. `components/ui/badge.tsx` is left exactly as
 * `npx shadcn@latest add badge` generates it, so it can be regenerated at any
 * time; the tones and the compact size live here as `className` instead
 * (`cn` is tailwind-merge, so they override the base variant cleanly).
 *
 * **One size throughout.** Every badge in this app sits in a dense row — tree
 * rows, e-Repository rows, palette results, a violation list — where the stock
 * `h-5 px-2` pill fills a 20px line box edge to edge and reads as a block. The
 * hand-rolled badges these replaced were all roughly `h-4`, so this restores
 * their weight.
 *
 * **Colour is never the only cue.** A coloured badge always carries a word that
 * its neutral counterpart does not use — "added" vs "inherited", "enabled" vs
 * "disabled" — so the state survives with the colour removed.
 */
const DENSE = "h-4 px-1.5"

type BadgeProps = { children: ReactNode; className?: string }

/** The workhorse: any neutral marker (tree row chips, search field labels). */
export function MutedBadge({ children, className }: BadgeProps) {
  return (
    <Badge className={cn(DENSE, "bg-muted text-muted-foreground", className)}>
      {children}
    </Badge>
  )
}

/**
 * An identifier rendered as a chip — a message code (`pacs.008.001.08`), a
 * business-area code, a MIG version. Monospace, because it is a literal value
 * the user matches character by character, not a label they skim.
 */
export function CodeBadge({ children, className }: BadgeProps) {
  return (
    <Badge
      render={<code />}
      className={cn(DENSE, "bg-muted text-muted-foreground", className)}
    >
      {children}
    </Badge>
  )
}

/** This MIG's own contribution — the provenance-own green. */
export function OwnBadge({ children, className }: BadgeProps) {
  return (
    <Badge
      className={cn(
        DENSE,
        "bg-provenance-own/10 text-provenance-own",
        className
      )}
    >
      {children}
    </Badge>
  )
}

/** A marker that draws the eye — "a MIG exists for this message". */
export function AccentBadge({ children, className }: BadgeProps) {
  return (
    <Badge className={cn(DENSE, "bg-primary/10 text-primary", className)}>
      {children}
    </Badge>
  )
}

/** Sits inside a warning `Alert`, matching its `text-warning`. */
export function WarningBadge({ children, className }: BadgeProps) {
  return (
    <Badge className={cn(DENSE, "bg-warning/20 text-warning", className)}>
      {children}
    </Badge>
  )
}
