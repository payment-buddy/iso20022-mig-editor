import type { ReactNode } from "react"
import { GavelIcon, PlusIcon } from "@phosphor-icons/react"
import { MutedBadge, OwnBadge } from "@/components/badges"
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion"
import { cn } from "@/lib/utils"
import { identityAt, type LayerIdentity } from "./layers"
import { LayerChip } from "./LayerChip"
import type { ConstraintEntry } from "./treeModel"

/**
 * An element's rules, as listed at the bottom of its detail panel: an
 * accordion with one item per rule, any number of them open at once. This is
 * where rules live now that they are not tree rows.
 *
 * An item's header is the rule's one title — its name, what the row used to
 * carry (origin, disabled / re-enabled state, the layer chips) and the
 * caller's actions menu — so the body beneath it is fields only, and a rule
 * can be read, and acted on, without opening it.
 *
 * Every state has a non-colour cue: a disabled rule is struck through *and*
 * badged, the chips carry their ordinal.
 */
export function ConstraintList({
  constraints,
  open,
  onOpenChange,
  identities,
  elementExcluded,
  setRef,
  renderDetail,
  renderActions,
  onAdd,
}: {
  constraints: ConstraintEntry[]
  /** Names of the open rules. */
  open: string[]
  onOpenChange: (open: string[]) => void
  identities: LayerIdentity[]
  /** The owning element is excluded — its rules read as struck through too. */
  elementExcluded: boolean
  /** Registers a header by its rule ref, so `select` can move focus to it. */
  setRef: (path: string) => (el: HTMLElement | null) => void
  /** The body of an open rule. */
  renderDetail: (constraint: ConstraintEntry) => ReactNode
  /** A rule's actions (its kebab menu), shown in its header open or closed. */
  renderActions?: ((constraint: ConstraintEntry) => ReactNode) | undefined
  /** Add a rule to the element (editor only); omitted, the list is read-only. */
  onAdd?: (() => void) | undefined
}) {
  // Read-only and nothing to list: no empty section.
  if (constraints.length === 0 && !onAdd) return null

  const names = constraints.map((c) => c.constraint.name)
  const allOpen = names.every((name) => open.includes(name))

  return (
    // No divider line above the list: its heading and frame already set it
    // apart, and the top padding alone marks the step from the element's own
    // fields.
    <div className="flex flex-col gap-2 pt-3">
      <div className="flex items-center justify-between gap-2">
        <div className="text-[0.625rem] tracking-wide text-muted-foreground uppercase">
          Constraints ({constraints.length})
        </div>
        {/* With one rule its own header is the toggle. */}
        {constraints.length > 1 && (
          <button
            type="button"
            onClick={() => onOpenChange(allOpen ? [] : names)}
            className="rounded-sm text-[0.625rem] text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/30"
          >
            {allOpen ? "Collapse all" : "Expand all"}
          </button>
        )}
      </div>
      {constraints.length > 0 && (
        <Accordion
          multiple
          value={open}
          onValueChange={(value) => onOpenChange(value as string[])}
          aria-label="Constraints"
        >
          {constraints.map((entry) => {
            const { name } = entry.constraint
            const muted = entry.disabled || elementExcluded
            return (
              <AccordionItem key={name} value={name}>
                {/* The trigger's heading takes the row; the actions sit
                    beside it — a menu button can't nest inside the trigger. */}
                <div className="flex items-center gap-1 pr-1.5 [&>h3]:min-w-0 [&>h3]:flex-1">
                  <AccordionTrigger
                    ref={setRef(entry.path)}
                    aria-label={`Constraint ${name}`}
                    className="items-center justify-start gap-1.5 text-sm font-normal hover:no-underline focus-visible:ring-2 focus-visible:ring-ring/30"
                  >
                    {/* A rule glyph, not a check: a ✓ reads as "passed". */}
                    <GavelIcon
                      className="size-3 shrink-0 text-muted-foreground"
                      aria-hidden
                    />
                    <span
                      title={name}
                      className={cn(
                        "min-w-0 truncate",
                        muted && "text-muted-foreground line-through"
                      )}
                    >
                      {name}
                    </span>
                    {entry.origin === "own" && <OwnBadge>added</OwnBadge>}
                    {entry.origin === "inherited" && (
                      <MutedBadge>inherited</MutedBadge>
                    )}
                    {entry.disabled && <MutedBadge>disabled</MutedBadge>}
                    {entry.reEnabled && <OwnBadge>enabled</OwnBadge>}
                    {entry.layerDepths.length > 0 && (
                      <span className="flex shrink-0 items-center gap-0.5">
                        {entry.layerDepths.map((depth) => (
                          <LayerChip
                            key={depth}
                            identity={identityAt(identities, depth)}
                            className="size-3.5"
                          />
                        ))}
                      </span>
                    )}
                  </AccordionTrigger>
                  {renderActions?.(entry)}
                </div>
                {/* The stock content spaces every `<p>`; the panels inside
                    lay themselves out. */}
                <AccordionContent className="pb-3 text-sm [&_p:not(:last-child)]:mb-0">
                  {renderDetail(entry)}
                </AccordionContent>
              </AccordionItem>
            )
          })}
        </Accordion>
      )}
      {onAdd && (
        <button
          type="button"
          onClick={onAdd}
          className="flex w-fit items-center gap-1 rounded-sm text-xs font-medium text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/30"
        >
          <PlusIcon className="size-3.5" aria-hidden />
          Add constraint
        </button>
      )}
    </div>
  )
}
