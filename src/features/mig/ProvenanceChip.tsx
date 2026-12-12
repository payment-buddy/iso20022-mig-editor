import { useMemo } from "react"
import { Popover } from "@base-ui/react/popover"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import {
  projectedBelow,
  touchedAt,
  type Layer,
  type Projected,
} from "@/core/mig/projectMig"
import {
  identityAt,
  layerIdentities,
  ISO_IDENTITY,
} from "@/features/tree/layers"
import { LayerChip } from "@/features/tree/LayerChip"

/**
 * Field-level provenance for the detail panels: the layer chip of the layer
 * whose value is in force (★ = this MIG, ①… = an ancestor), with a **blame
 * popover** rendering the full progression ISO → layer values → effective
 * from the projection's touch stack (spec §3.3). Renders nothing for an
 * untouched ISO original. The trigger's tooltip keeps the classic phrasing:
 * "Overridden — inherited: <baseline>" / "Inherited from <MIG>: <baseline>",
 * where the baseline is what a reset would restore.
 */
export function ProvenanceChip<T>({
  projected,
  layers,
  leafDepth,
  render,
  label,
}: {
  projected: Projected<T>
  /** The projection's chain layers (ancestor-first) — chip identities. */
  layers: Layer[]
  /** The edited MIG's chain depth; its touches read as "overridden here". */
  leafDepth: number
  /** Value → display string (field-specific; `null` = unset/none). */
  render: (value: T | null) => string
  /** Field name for the accessible label, e.g. "Max length". */
  label: string
}) {
  const identities = useMemo(() => layerIdentities(layers), [layers])
  if (projected.stack.length === 0 || projected.source === null) return null

  const overridden = touchedAt(projected, leafDepth)
  const below = projectedBelow(projected, leafDepth)
  const baseline = render(below.state === "iso" ? projected.iso : below.value)
  const baselineSource = below.source
    ? `${below.source.name} ${below.source.version}`
    : undefined

  const title = overridden
    ? baselineSource
      ? `Overridden — inherited: ${baseline} (${baselineSource})`
      : `Overridden — inherited: ${baseline}`
    : baselineSource
      ? `Inherited from ${baselineSource}: ${baseline}`
      : `Inherited from a parent MIG: ${baseline}`

  const chip = identityAt(identities, projected.source.depth)

  return (
    <Popover.Root>
      {/* Two depths on one chip: hovering summarises what a reset would
          restore, clicking opens the full layer-by-layer blame below. */}
      <Tooltip>
        <TooltipTrigger
          render={
            <Popover.Trigger
              aria-label={`${label} provenance: ${title}`}
              // `flex`, so the chip is the trigger's whole height: as inline
              // content it sat in a line box of the panel's line height, and
              // the taller trigger pushed its field out of line with the
              // neighbouring one.
              className="flex cursor-help rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
            >
              <LayerChip identity={chip} title={null} className="size-3.5" />
            </Popover.Trigger>
          }
        />
        <TooltipContent>{title}</TooltipContent>
      </Tooltip>
      <Popover.Portal>
        <Popover.Positioner
          side="bottom"
          align="start"
          sideOffset={4}
          className="z-50"
        >
          <Popover.Popup className="w-72 rounded-md border border-border bg-background p-2 text-sm shadow-md outline-none">
            <div
              role="list"
              aria-label={`${label} layer stack`}
              className="flex flex-col gap-1"
            >
              <BlameRow
                chip={<LayerChip identity={ISO_IDENTITY} title={null} />}
                name="ISO"
                value={render(projected.iso)}
              />
              {projected.stack.map((touch, i) => {
                const identity = identityAt(identities, touch.layer.depth)
                return (
                  <BlameRow
                    key={`${touch.layer.depth}-${i}`}
                    chip={<LayerChip identity={identity} title={null} />}
                    name={identity.label}
                    value={
                      touch.value === null ? "removed" : render(touch.value)
                    }
                    removed={touch.value === null}
                  />
                )
              })}
              <div className="mt-0.5 border-t border-border pt-1">
                <BlameRow
                  name="Effective"
                  value={
                    projected.state === "removed"
                      ? "removed"
                      : render(projected.effective)
                  }
                  removed={projected.state === "removed"}
                  emphasize
                />
              </div>
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}

function BlameRow({
  chip,
  name,
  value,
  removed = false,
  emphasize = false,
}: {
  chip?: React.ReactNode
  name: string
  value: string
  removed?: boolean
  emphasize?: boolean
}) {
  return (
    <div role="listitem" className="flex items-baseline gap-1.5 text-xs">
      {chip && <span className="translate-y-0.5">{chip}</span>}
      <span
        className={cn(
          "shrink-0",
          emphasize ? "font-medium" : "text-muted-foreground"
        )}
      >
        {name}
      </span>
      <span
        className={cn(
          "min-w-0 break-words",
          removed && "text-muted-foreground italic"
        )}
      >
        {value}
      </span>
    </div>
  )
}
