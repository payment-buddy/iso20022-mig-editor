import {
  ClockCounterClockwiseIcon,
  DotsThreeIcon,
  FileTextIcon,
  ShieldCheckIcon,
  TableIcon,
} from "@phosphor-icons/react"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

/**
 * The editor header's overflow menu. Only Download and Changes stay on the row —
 * they are what an editing session reaches for repeatedly; History, instance
 * validation and the report exports are occasional, and seven buttons abreast
 * pushed the tree itself off the first screenful.
 */
export function EditorActionsMenu({
  historyHref,
  onValidate,
  onMarkdown,
  onExcel,
}: {
  /** Route hash for the MIG's revision history — a real link, so it can be opened in a new tab. */
  historyHref: string
  onValidate: () => void
  onMarkdown: () => void
  onExcel: () => void
}) {
  return (
    // Not modal — see the note in `DotsMenu`: dismissing this menu shouldn't
    // swallow the click on whichever header button the user went for next.
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        aria-label="More actions"
        render={<Button variant="outline" size="icon-sm" />}
      >
        <DotsThreeIcon aria-hidden weight="bold" />
      </DropdownMenuTrigger>
      {/* `w-auto` drops the component's default trigger-width sizing: the
          trigger is an icon button, so the menu sizes to its own labels. */}
      <DropdownMenuContent
        align="end"
        aria-label="More actions"
        className="w-auto"
      >
        <DropdownMenuItem render={<a href={historyHref} />}>
          <ClockCounterClockwiseIcon className="size-4" aria-hidden />
          History
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onValidate}>
          <ShieldCheckIcon className="size-4" aria-hidden />
          Validate instance…
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {/* The two report exports keep their own heading: they are one action
            in two formats, not two more unrelated commands. */}
        <DropdownMenuGroup>
          <DropdownMenuLabel>Export</DropdownMenuLabel>
          <DropdownMenuItem onClick={onMarkdown}>
            <FileTextIcon className="size-4" aria-hidden />
            Markdown
          </DropdownMenuItem>
          <DropdownMenuItem onClick={onExcel}>
            <TableIcon className="size-4" aria-hidden />
            Excel
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
