import {
  CaretDownIcon,
  ExportIcon,
  FileTextIcon,
  TableIcon,
} from "@phosphor-icons/react"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

/**
 * Header "Export" menu grouping the secondary report exports (Markdown, Excel).
 */
export function ExportMenu({
  onMarkdown,
  onExcel,
}: {
  onMarkdown: () => void
  onExcel: () => void
}) {
  return (
    // Not modal — see the note in `DotsMenu`: dismissing this menu shouldn't
    // swallow the click on whichever header button the user went for next.
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger render={<Button variant="outline" size="sm" />}>
        <ExportIcon data-icon="inline-start" aria-hidden />
        Export
        <CaretDownIcon className="ml-1 size-3.5 opacity-60" aria-hidden />
      </DropdownMenuTrigger>
      {/* `w-auto`: size to the item labels, not to the trigger button. */}
      <DropdownMenuContent align="end" aria-label="Export" className="w-auto">
        <DropdownMenuItem onClick={onMarkdown}>
          <FileTextIcon className="size-4" aria-hidden />
          Markdown
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onExcel}>
          <TableIcon className="size-4" aria-hidden />
          Excel
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
