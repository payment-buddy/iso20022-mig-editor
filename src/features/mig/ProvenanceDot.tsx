import { ProvenanceMarker } from "@/components/ProvenanceMarker"

/**
 * Provenance marker for an override field — a thin wrapper around
 * {@link ProvenanceMarker} that adds the field-level affordances: a tooltip /
 * `aria-label` describing the provenance, a help cursor, and rendering nothing
 * for an unmarked original. `baseline` (the value a reset would restore) is
 * shown in the tooltip; `sourceName` names the specific MIG the baseline comes
 * from (from the projection's blame stack) when one set it.
 */
export function ProvenanceDot({
  overridden,
  inherited = false,
  baseline,
  sourceName,
}: {
  overridden: boolean
  inherited?: boolean
  baseline: string
  /** `name version` of the layer that set the baseline value, if any. */
  sourceName?: string
}) {
  if (overridden) {
    return (
      <ProvenanceMarker
        provenance="own"
        label={
          sourceName
            ? `Overridden — inherited: ${baseline} (${sourceName})`
            : `Overridden — inherited: ${baseline}`
        }
        className="cursor-help"
      />
    )
  }
  if (inherited) {
    return (
      <ProvenanceMarker
        provenance="inherited"
        label={
          sourceName
            ? `Inherited from ${sourceName}: ${baseline}`
            : `Inherited from a parent MIG: ${baseline}`
        }
        className="cursor-help"
      />
    )
  }
  return null
}
