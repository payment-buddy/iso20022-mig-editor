import { useMemo, useState } from "react"
import { XIcon } from "@phosphor-icons/react"
import type { MigProjection } from "@/core/mig/projectMig"
import { collectChanges, type ChangeEntry } from "@/features/tree/treeModel"
import {
  identityAt,
  layerIdentities,
  type LayerIdentity,
} from "@/features/tree/layers"
import { LayerChip } from "@/features/tree/LayerChip"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { KeyCombo } from "@/components/key-combo"
import { cn } from "@/lib/utils"

type GroupBy = "element" | "layer"

/**
 * The Changes panel (spec §3.5): every effective change of the MIG as a flat,
 * ordered list — element · field · ISO → effective · contributing layer —
 * groupable by element or by layer; each entry jumps to its tree node.
 * Rendered as a side sheet toggled with `c`, so opening it never displaces the
 * tree. The sheet is deliberately non-modal and undimmed: its entries select
 * nodes in the tree behind it, which the user needs to see and keep working in
 * (hence `disablePointerDismissal` too — clicking into the tree must not close
 * the panel out from under them).
 *
 * That is also why focus is *not* trapped here, unlike every other dialog in
 * the app (spec §3.10): `onSelect` deliberately moves focus out of the sheet
 * and onto the tree node it jumped to, which a trap would immediately undo.
 * The cost is that Tab can reach editor controls the sheet overlaps on a narrow
 * viewport; `c` closes it from anywhere, as does Esc (Base UI dismisses only
 * the topmost popup, so a palette opened over it still gets its own Esc).
 */
export function ChangesPanel({
  projection,
  open,
  onOpenChange,
  onSelect,
}: {
  projection: MigProjection
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Jump to the entry's tree node (element or constraint path). */
  onSelect: (path: string) => void
}) {
  const [groupBy, setGroupBy] = useState<GroupBy>("element")
  const entries = useMemo(() => collectChanges(projection), [projection])
  const identities = useMemo(
    () => layerIdentities(projection.layers),
    [projection.layers]
  )

  const groups = useMemo(() => {
    if (groupBy === "element") {
      const byPath = new Map<string, ChangeEntry[]>()
      for (const e of entries) {
        const list = byPath.get(e.path)
        if (list) list.push(e)
        else byPath.set(e.path, [e])
      }
      return [...byPath.entries()].map(([path, list]) => ({
        key: path,
        title: list[0].elementName,
        subtitle: path,
        entries: list,
      }))
    }
    // By layer, leaf (this MIG) first — the layer you're editing leads.
    const byDepth = new Map<number, ChangeEntry[]>()
    for (const e of entries) {
      const list = byDepth.get(e.depth)
      if (list) list.push(e)
      else byDepth.set(e.depth, [e])
    }
    return [...byDepth.entries()]
      .sort((a, b) => b[0] - a[0])
      .map(([depth, list]) => {
        const identity = identityAt(identities, depth)
        return {
          key: `layer-${depth}`,
          title:
            identity.role === "leaf"
              ? `${identity.label} (this MIG)`
              : identity.label,
          subtitle: undefined,
          identity,
          entries: list,
        }
      })
  }, [entries, groupBy, identities]) as {
    key: string
    title: string
    subtitle?: string
    identity?: LayerIdentity
    entries: ChangeEntry[]
  }[]

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      modal={false}
      disablePointerDismissal
    >
      <SheetContent
        showCloseButton={false}
        showOverlay={false}
        className="border-border data-[side=right]:sm:max-w-md"
      >
        <SheetHeader className="flex-row items-center gap-3 border-b border-border px-3 py-1.5">
          <SheetTitle>Changes ({entries.length})</SheetTitle>
          <div
            role="radiogroup"
            aria-label="Group changes by"
            className="flex items-center gap-1 text-xs"
          >
            {(["element", "layer"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                role="radio"
                aria-checked={groupBy === mode}
                onClick={() => setGroupBy(mode)}
                className={cn(
                  "rounded-md px-1.5 py-0.5 outline-none focus-visible:ring-2 focus-visible:ring-ring/30",
                  groupBy === mode
                    ? "bg-muted font-medium"
                    : "text-muted-foreground hover:bg-muted"
                )}
              >
                By {mode}
              </button>
            ))}
          </div>
          <Tooltip>
            <TooltipTrigger
              render={
                <SheetClose
                  aria-label="Close changes panel"
                  className="ml-auto rounded-sm p-0.5 text-muted-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/30"
                >
                  <XIcon className="size-3.5" aria-hidden />
                </SheetClose>
              }
            />
            <TooltipContent>
              Close <KeyCombo combo="Esc" />
            </TooltipContent>
          </Tooltip>
        </SheetHeader>

        {entries.length === 0 ? (
          <Empty className="p-4">
            <EmptyHeader>
              <EmptyTitle>No changes</EmptyTitle>
              <EmptyDescription>
                The effective view equals the ISO baseline.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2">
            {groups.map((group) => (
              <div key={group.key}>
                <div className="flex items-center gap-1.5 px-1 text-xs font-medium">
                  {group.identity && (
                    <LayerChip identity={group.identity} title={null} />
                  )}
                  {group.title}
                  {group.subtitle && (
                    <code className="font-normal text-muted-foreground">
                      {group.subtitle}
                    </code>
                  )}
                </div>
                <ul className="flex flex-col">
                  {group.entries.map((e, i) => {
                    const identity = identityAt(identities, e.depth)
                    return (
                      <li key={`${e.selectPath}-${e.field}-${i}`}>
                        <button
                          type="button"
                          onClick={() => onSelect(e.selectPath)}
                          title={`Go to ${e.selectPath}`}
                          className="flex w-full items-baseline gap-1.5 rounded-sm px-1 py-0.5 text-left text-xs outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/30"
                        >
                          {groupBy === "layer" ? (
                            <span className="shrink-0 font-medium">
                              {e.elementName}
                            </span>
                          ) : (
                            <span className="shrink-0 translate-y-px">
                              <LayerChip identity={identity} />
                            </span>
                          )}
                          <span className="shrink-0 text-muted-foreground">
                            {e.field}
                          </span>
                          <span className="min-w-0 truncate">
                            <span className="text-muted-foreground">
                              {e.iso}
                            </span>
                            {/* The arrow is the visual; the word is what an
                                assistive reader needs between the two values. */}
                            <span className="sr-only"> becomes </span>
                            <span aria-hidden> → </span>
                            {e.effective}
                          </span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              </div>
            ))}
          </div>
        )}
      </SheetContent>
    </Sheet>
  )
}
