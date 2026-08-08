import { cn } from "@/lib/utils"
import type { LayerIdentity } from "./layers"

/**
 * The layer-identity chip: the layer's ordinal (0, 1… or ★) in its palette
 * colour. Colour is never the only cue — the ordinal disambiguates, and the
 * title/label names the layer. Sized for tree rows and field labels alike.
 *
 * The chip draws the circle itself and fills it with a *bare* ordinal — see
 * `LayerIdentity.ordinal`. Running text uses the circled `glyph` instead.
 */
export function LayerChip({
  identity,
  title,
  className,
}: {
  identity: LayerIdentity
  /**
   * Tooltip/label override; defaults to the layer's `label` (name version).
   * `null` renders a decorative chip (no title, `aria-hidden`) for use inside
   * a labelled trigger.
   */
  title?: string | null
  className?: string
}) {
  return (
    <span
      title={title === null ? undefined : (title ?? identity.label)}
      aria-label={title === null ? undefined : (title ?? identity.label)}
      aria-hidden={title === null ? true : undefined}
      className={cn(
        "inline-flex size-4 shrink-0 items-center justify-center rounded-full text-[0.6875rem] leading-none font-semibold tabular-nums",
        identity.chipClass,
        className
      )}
    >
      <span aria-hidden>{identity.ordinal}</span>
    </span>
  )
}
