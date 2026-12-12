import { ArrowCounterClockwiseIcon } from "@phosphor-icons/react"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"

/** Longest baseline a reset hint spells out before it is cut short. */
const MAX_HINT = 120

/**
 * The "Reset" action of an override field, shown beside the field's label and
 * provenance chip when the field is overridden here. It sits **with its
 * label**, never at the far edge of the row: in a two-column grid a
 * right-aligned reset lands next to the neighbouring field's label and reads
 * as that field's.
 *
 * Hovering says what a reset restores. That hint is decoration only — the
 * same baseline is in the accessible name of the provenance chip beside it.
 */
export function ResetButton({
  resetTo,
  onReset,
}: {
  /** The baseline a reset restores, rendered for display. */
  resetTo: string
  onReset: () => void
}) {
  const hint =
    resetTo.length > MAX_HINT ? `${resetTo.slice(0, MAX_HINT)}…` : resetTo
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            onClick={onReset}
            className="flex items-center gap-1 rounded-sm text-[0.625rem] text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/30"
          >
            <ArrowCounterClockwiseIcon className="size-3" aria-hidden />
            Reset
          </button>
        }
      />
      <TooltipContent>Reset to inherited: {hint}</TooltipContent>
    </Tooltip>
  )
}
