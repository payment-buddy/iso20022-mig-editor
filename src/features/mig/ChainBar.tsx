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

/**
 * The editor's chain bar (spec §3.3): `⓪ ISO → ① EPC 2023 → ★ this MIG`.
 * Ancestor segments open that MIG; hovering (or focusing) a layer segment
 * highlights its contributions in the tree via `onHighlight`. An unresolvable
 * `parentMIG` reference renders as a leading warning chip.
 */
export function ChainBar({
  projection,
  onHighlight,
}: {
  projection: MigProjection
  /** Hover/focus highlight: the hovered chain depth, or `null` on leave. */
  onHighlight: (depth: number | null) => void
}) {
  const identities = layerIdentities(projection.layers)
  const layers = projection.layers

  return (
    <nav
      aria-label="Inheritance chain"
      className="flex flex-wrap items-center gap-1 px-2 text-xs"
    >
      {projection.missingParent && (
        <>
          <span
            title={`Parent MIG “${missingParentLabel(projection.missingParent)}” was not found — its layer is not applied.`}
            className="flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-amber-700 dark:text-amber-500"
          >
            <WarningIcon className="size-3.5" aria-hidden />
            {missingParentLabel(projection.missingParent)} (missing)
          </span>
          <Arrow />
        </>
      )}
      <span className="flex items-center gap-1 rounded-md px-1 py-0.5 text-muted-foreground">
        <LayerChip identity={ISO_IDENTITY} title={null} />
        ISO
      </span>
      {layers.map((layer) => {
        const identity = identityAt(identities, layer.depth)
        const isLeaf = identity.role === "leaf"
        const inner = (
          <>
            <LayerChip identity={identity} title={null} />
            {identity.label}
            {isLeaf && (
              <span className="text-muted-foreground">(this MIG)</span>
            )}
          </>
        )
        const shared =
          "flex items-center gap-1 rounded-md px-1 py-0.5 outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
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
              <a
                href={hashFor({ name: "mig", key: layer.key })}
                title={`Open ${identity.label}`}
                className={cn(shared, "hover:bg-muted")}
                onMouseEnter={() => onHighlight(layer.depth)}
                onMouseLeave={() => onHighlight(null)}
                onFocus={() => onHighlight(layer.depth)}
                onBlur={() => onHighlight(null)}
              >
                {inner}
              </a>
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
