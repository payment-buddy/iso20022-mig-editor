import type { KeyboardEvent as ReactKeyboardEvent, Ref } from "react"
import { MagnifyingGlassIcon } from "@phosphor-icons/react"
import { FIELD_SPECS, type FieldKey } from "@/core/model/fields"
import { cn } from "@/lib/utils"
import type { ChangesScope } from "./treeModel"
import type { LayerIdentity } from "./layers"

/**
 * The tree's filter/toggles row: text filter (`/` focuses it), Show XML tags,
 * Hide excluded, and — in a MIG with overrides — the "Only changes" toggle
 * with its layer scope (all layers / this MIG / one specific ancestor,
 * spec §3.3) and its field scope (any field, or the override-state query of
 * spec §3.9: "elements where max length is overridden").
 */
export function TreeToolbar({
  filter,
  onFilterChange,
  onFilterKeyDown,
  filterRef,
  showXmlTags,
  onShowXmlTags,
  hideExcluded,
  onHideExcluded,
  excludedCount,
  hasOverrides,
  changesOnly,
  onChangesOnly,
  changesScope,
  onChangesScope,
  changesField,
  onChangesField,
  identities,
}: {
  filter: string
  onFilterChange: (value: string) => void
  onFilterKeyDown: (e: ReactKeyboardEvent<HTMLInputElement>) => void
  filterRef: Ref<HTMLInputElement>
  showXmlTags: boolean
  onShowXmlTags: (value: boolean) => void
  hideExcluded: boolean
  onHideExcluded: (value: boolean) => void
  excludedCount: number
  /** Whether the projection has any overrides (shows the changes controls). */
  hasOverrides: boolean
  changesOnly: boolean
  onChangesOnly: (value: boolean) => void
  changesScope: ChangesScope
  onChangesScope: (scope: ChangesScope) => void
  /** Restrict "only changes" to one overridable field; `null` = any. */
  changesField: FieldKey | null
  onChangesField: (field: FieldKey | null) => void
  /** Chain identities (0 = ISO … n = leaf) — the scope options. */
  identities: LayerIdentity[]
}) {
  // MIG layers only (depth ≥ 1), leaf first so "this MIG" leads the list.
  const layerOptions = identities.filter((i) => i.depth > 0).reverse()
  return (
    <div className="grid items-center gap-x-4 gap-y-2 md:grid-cols-[3fr_4fr]">
      <div className="relative">
        <MagnifyingGlassIcon
          className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <input
          ref={filterRef}
          type="search"
          value={filter}
          onChange={(e) => onFilterChange(e.target.value)}
          onKeyDown={onFilterKeyDown}
          placeholder="Filter elements and constraints…  ( / )"
          aria-label="Filter elements and constraints"
          className="h-8 w-full rounded-md border border-border bg-transparent pr-2 pl-8 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
        />
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <label className="flex w-fit items-center gap-1.5 text-xs text-muted-foreground">
          <input
            type="checkbox"
            checked={showXmlTags}
            onChange={(e) => onShowXmlTags(e.target.checked)}
          />
          Show XML tags
        </label>
        <label
          className={cn(
            "flex w-fit items-center gap-1.5 text-xs text-muted-foreground",
            excludedCount === 0 && "opacity-50"
          )}
        >
          <input
            type="checkbox"
            checked={hideExcluded}
            disabled={excludedCount === 0}
            onChange={(e) => onHideExcluded(e.target.checked)}
          />
          Hide excluded ({excludedCount})
        </label>
        {hasOverrides && (
          <label className="flex w-fit items-center gap-1.5 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={changesOnly}
              onChange={(e) => onChangesOnly(e.target.checked)}
            />
            Only changes
          </label>
        )}
        {hasOverrides && changesOnly && (
          <select
            aria-label="Changes from layer"
            value={changesScope === "all" ? "all" : String(changesScope)}
            onChange={(e) =>
              onChangesScope(
                e.target.value === "all" ? "all" : Number(e.target.value)
              )
            }
            className="h-6 rounded-md border border-border bg-transparent px-1 text-xs text-muted-foreground outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
          >
            <option value="all">All layers</option>
            {layerOptions.map((i) => (
              <option key={i.depth} value={i.depth}>
                {i.role === "leaf" ? "This MIG" : `${i.glyph} ${i.label}`}
              </option>
            ))}
          </select>
        )}
        {hasOverrides && changesOnly && (
          <select
            aria-label="Changes to field"
            value={changesField ?? "any"}
            onChange={(e) =>
              onChangesField(
                e.target.value === "any" ? null : (e.target.value as FieldKey)
              )
            }
            className="h-6 rounded-md border border-border bg-transparent px-1 text-xs text-muted-foreground outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
          >
            <option value="any">Any field</option>
            {FIELD_SPECS.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </select>
        )}
      </div>
    </div>
  )
}
