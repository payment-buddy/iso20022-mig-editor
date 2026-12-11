import { WarningIcon } from "@phosphor-icons/react"
import type { MigProjection } from "@/core/mig/projectMig"
import { missingParentLabel } from "@/core/mig/parentMig"
import { hashFor } from "@/app/routes"
import { cn } from "@/lib/utils"
import {
  identityAt,
  layerIdentities,
  ISO_IDENTITY,
} from "@/features/tree/layers"
import { LayerChip } from "@/features/tree/LayerChip"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"

/**
 * The editor's chain bar (spec §3.3):
 * `⓪ pacs.008.001.08 → ① EPC 2023 → ★ this MIG`.
 *
 * Every segment navigates to the layer it names: the ISO baseline opens the
 * read-only explorer for the message this MIG targets (that view is the same
 * message with zero layers applied), ancestors open that MIG. Hovering (or
 * focusing) a *layer* segment highlights its contributions in the tree via
 * `onHighlight`; ISO is excluded because no row is ever attributed to depth 0.
 *
 * An unresolvable `parentMIG` reference renders as a warning chip in the
 * position the missing layer would occupy — directly above ISO, since the
 * chain stops at the link that couldn't be resolved and everything below it
 * still applies.
 */
export function ChainBar({
  projection,
  messageIdentifier,
  onHighlight,
}: {
  projection: MigProjection
  /** The message the chain projects — labels and targets the ISO segment. */
  messageIdentifier: string
  /** Hover/focus highlight: the hovered chain depth, or `null` on leave. */
  onHighlight: (depth: number | null) => void
}) {
  const identities = layerIdentities(projection.layers)
  const layers = projection.layers
  const shared =
    "flex items-center gap-1 rounded-md px-1 py-0.5 outline-none focus-visible:ring-2 focus-visible:ring-ring/30"

  return (
    <nav
      aria-label="Inheritance chain"
      // Each segment pads itself for its hover background; the negative
      // margin puts the first chip, not that padding, on the page's left edge.
      className="-ml-1 flex flex-wrap items-center gap-1 text-xs"
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <a
              href={hashFor({ name: "message", code: messageIdentifier })}
              // The ⓪ chip already says "the ISO baseline", so the visible
              // label is just the message code — but the glyph carries nothing
              // to a screen reader, so the word stays in the accessible name.
              aria-label={`ISO ${messageIdentifier}`}
              className={cn(shared, "text-muted-foreground hover:bg-muted")}
            >
              <LayerChip identity={ISO_IDENTITY} title={null} />
              {messageIdentifier}
            </a>
          }
        />
        <TooltipContent>
          Open the ISO message definition {messageIdentifier}
        </TooltipContent>
      </Tooltip>
      {projection.missingParent && (
        <span className="flex items-center gap-1">
          <Arrow />
          {/* The chip says *that* a layer is missing; only the hint has room to
              say which one and what it costs — so it gets a real tooltip. */}
          <Tooltip>
            <TooltipTrigger
              render={
                <span
                  tabIndex={0}
                  className="flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-amber-700 outline-none focus-visible:ring-2 focus-visible:ring-ring/30 dark:text-amber-500"
                >
                  <WarningIcon className="size-3.5" aria-hidden />
                  {missingParentLabel(projection.missingParent)} (missing)
                  {/* The tooltip is visual only, so the consequence — that a
                      whole layer is silently absent — is spelled out here too. */}
                  <span className="sr-only">
                    {" "}
                    — parent MIG not found, its layer is not applied
                  </span>
                </span>
              }
            />
            <TooltipContent>
              Parent MIG “{missingParentLabel(projection.missingParent)}” was
              not found — its layer is not applied.
            </TooltipContent>
          </Tooltip>
        </span>
      )}
      {layers.map((layer) => {
        const identity = identityAt(identities, layer.depth)
        const isLeaf = identity.role === "leaf"
        const inner = (
          <>
            <LayerChip identity={identity} title={null} />
            {/* The leaf is the MIG on screen: its name and version are the
                page title just above, so the segment only says which one of
                the chain it is. Ancestors are named nowhere else. */}
            {isLeaf ? "this MIG" : identity.label}
          </>
        )
        return (
          <span key={layer.depth} className="flex items-center gap-1">
            <Arrow />
            {isLeaf ? (
              <span
                tabIndex={0}
                className={cn(shared, "font-medium")}
                onMouseEnter={() => onHighlight(layer.depth)}
                onMouseLeave={() => onHighlight(null)}
                onFocus={() => onHighlight(layer.depth)}
                onBlur={() => onHighlight(null)}
              >
                {inner}
              </span>
            ) : (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <a
                      href={hashFor({ name: "mig", key: layer.key })}
                      className={cn(shared, "hover:bg-muted")}
                      onMouseEnter={() => onHighlight(layer.depth)}
                      onMouseLeave={() => onHighlight(null)}
                      onFocus={() => onHighlight(layer.depth)}
                      onBlur={() => onHighlight(null)}
                    >
                      {inner}
                    </a>
                  }
                />
                <TooltipContent>Open {identity.label}</TooltipContent>
              </Tooltip>
            )}
          </span>
        )
      })}
    </nav>
  )
}

function Arrow() {
  return (
    <span aria-hidden className="text-muted-foreground/60">
      →
    </span>
  )
}
