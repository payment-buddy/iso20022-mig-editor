import type { ComponentType } from "react"
import { DotsThreeVerticalIcon } from "@phosphor-icons/react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

export type DotsMenuItem = {
  label: string
  icon?: ComponentType<{ className?: string; "aria-hidden"?: boolean }>
  onSelect: () => void
  /** Render in the destructive colour (e.g. a Delete action). */
  destructive?: boolean
}

/**
 * A "kebab" (three-dots) overflow menu: an icon trigger plus a menu of actions.
 * A thin `items`-array façade over {@link DropdownMenu} — the popup is portalled
 * and collision-aware, so it escapes the scrolling detail panel it opens inside
 * rather than being clipped by it. Menu behaviour (Escape, outside click,
 * arrow-key roving with wrap-around, typeahead, focus restored to the trigger)
 * comes from Base UI.
 */
export function DotsMenu({
  label,
  items,
}: {
  /** Accessible name for the trigger and the menu (e.g. "Constraint actions"). */
  label: string
  items: DotsMenuItem[]
}) {
  return (
    // Not modal: a modal menu disables outside pointer events and locks page
    // scroll, so the click that dismisses it would be swallowed instead of
    // reaching the tree node or button underneath. This menu is an aside to the
    // panel it sits in, not a mode.
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        aria-label={label}
        className="flex size-7 shrink-0 items-center justify-center rounded-sm border border-border bg-muted text-foreground outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring/30 aria-expanded:bg-muted/60"
      >
        <DotsThreeVerticalIcon className="size-5" aria-hidden weight="bold" />
      </DropdownMenuTrigger>
      {/* `w-auto` drops the component's default trigger-width sizing: the
          trigger is a 28px icon, so the menu has to size to its own labels. */}
      <DropdownMenuContent align="end" aria-label={label} className="w-auto">
        {items.map((item) => (
          <DropdownMenuItem
            key={item.label}
            variant={item.destructive ? "destructive" : "default"}
            onClick={item.onSelect}
          >
            {item.icon && <item.icon className="size-4" aria-hidden />}
            {item.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
