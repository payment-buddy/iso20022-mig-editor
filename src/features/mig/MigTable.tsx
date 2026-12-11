import {
  type KeyboardEvent as ReactKeyboardEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { CaretDownIcon, CaretUpIcon } from "@phosphor-icons/react"
import { getMigKey } from "@/core/mig/migKey"
import type { MessageImplementationGuide } from "@/core/types/types"
import { hashFor, navigate } from "@/app/routes"
import { formatLocalDateTime } from "@/lib/datetime"
import { cn } from "@/lib/utils"

const clamp = (n: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, n))

/** Sortable columns and the direction each one starts in on first click. */
type SortCol = "name" | "version" | "message" | "modified"
const SORT_DEFAULT_DIR: Record<SortCol, 1 | -1> = {
  name: 1,
  version: 1,
  message: 1,
  modified: -1,
}

function idsBetween(ids: string[], a: string, b: string): string[] {
  const i = ids.indexOf(a)
  const j = ids.indexOf(b)
  if (i < 0 || j < 0) return []
  return i <= j ? ids.slice(i, j + 1) : ids.slice(j, i + 1)
}

/**
 * The stored MIGs as a sortable, multi-selectable grid. It owns what is the
 * table's alone — sort order, the focused row, the range anchor — and is
 * controlled for the selection, which the page's toolbar acts on.
 *
 * Selection and focus track MIG **ids** — a rename in another tab must not
 * drop the row out of the selection.
 */
export function MigTable({
  migs,
  lastModified,
  selected,
  onSelectedChange,
  onDelete,
}: {
  migs: MessageImplementationGuide[]
  /** MIG id → time of its latest revision. */
  lastModified: Record<string, number>
  selected: Set<string>
  onSelectedChange: (selected: Set<string>) => void
  /**
   * Delete / Backspace: asks to delete these ids — the selection, or the
   * focused row when nothing is selected.
   */
  onDelete: (ids: string[]) => void
}) {
  const [sort, setSort] = useState<{ col: SortCol; dir: 1 | -1 }>({
    col: "name",
    dir: 1,
  })
  const [focusedId, setFocusedId] = useState<string | null>(null)
  const [anchorId, setAnchorId] = useState<string | null>(null)

  const selectAllRef = useRef<HTMLInputElement>(null)
  const rowRefs = useRef(new Map<string, HTMLTableRowElement>())

  // Display order: sort by the active column, with a stable, direction-independent
  // key tiebreak so equal rows never jitter. Keyboard nav + range selection read
  // `ids` from this, so they follow the visible order.
  const sortedMigs = useMemo(() => {
    const primary = (
      a: MessageImplementationGuide,
      b: MessageImplementationGuide
    ): number => {
      switch (sort.col) {
        case "name":
          return a.name.localeCompare(b.name, undefined, { numeric: true })
        case "version":
          return a.version.localeCompare(b.version, undefined, {
            numeric: true,
          })
        case "message":
          return a.messageIdentifier.localeCompare(
            b.messageIdentifier,
            undefined,
            { numeric: true }
          )
        case "modified":
          return (lastModified[a.id] ?? 0) - (lastModified[b.id] ?? 0)
      }
    }
    return [...migs].sort((a, b) => {
      const r = primary(a, b) * sort.dir
      return r !== 0 ? r : getMigKey(a).localeCompare(getMigKey(b))
    })
  }, [migs, sort, lastModified])

  const ids = sortedMigs.map((m) => m.id)
  const activeId =
    focusedId && ids.includes(focusedId) ? focusedId : (ids[0] ?? null)
  const activeMig = sortedMigs.find((m) => m.id === activeId) ?? null

  // Keep the select-all checkbox's indeterminate state in sync.
  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate =
        selected.size > 0 && selected.size < migs.length
    }
  }, [selected, migs.length])

  const focusRow = (id: string) => {
    setFocusedId(id)
    rowRefs.current.get(id)?.focus()
  }

  const moveFocus = (toIdx: number, extend: boolean) => {
    if (ids.length === 0) return
    const newId = ids[clamp(toIdx, 0, ids.length - 1)]
    if (extend) {
      const anchor = anchorId ?? activeId ?? newId
      setAnchorId(anchor) // persist so successive Shift+Arrow extend from the same origin
      onSelectedChange(new Set(idsBetween(ids, anchor, newId)))
    } else {
      setAnchorId(newId)
    }
    focusRow(newId)
  }

  const toggleOne = (id: string) => {
    const next = new Set(selected)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    onSelectedChange(next)
  }

  const toggleAll = () =>
    onSelectedChange(selected.size === migs.length ? new Set() : new Set(ids))

  // Click a header to sort by it; click the active one again to flip direction.
  const toggleSort = (col: SortCol) =>
    setSort((s) =>
      s.col === col
        ? { col, dir: (s.dir === 1 ? -1 : 1) as 1 | -1 }
        : { col, dir: SORT_DEFAULT_DIR[col] }
    )

  const sortHeader = (col: SortCol, label: string, widthClass?: string) => {
    const active = sort.col === col
    return (
      <th
        scope="col"
        aria-sort={
          active ? (sort.dir === 1 ? "ascending" : "descending") : "none"
        }
        className={cn(
          "border-b border-border px-2 py-1.5 font-medium",
          widthClass
        )}
      >
        <button
          type="button"
          onClick={() => toggleSort(col)}
          aria-label={`Sort by ${label}`}
          className="inline-flex items-center gap-1 rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/30"
        >
          {label}
          {active &&
            (sort.dir === 1 ? (
              <CaretUpIcon className="size-3" aria-hidden />
            ) : (
              <CaretDownIcon className="size-3" aria-hidden />
            ))}
        </button>
      </th>
    )
  }

  const onKeyDown = (e: ReactKeyboardEvent<HTMLTableSectionElement>) => {
    if (ids.length === 0) return
    const idx = activeId ? ids.indexOf(activeId) : -1

    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a") {
      e.preventDefault()
      onSelectedChange(new Set(ids))
      return
    }

    switch (e.key) {
      case "ArrowDown":
        e.preventDefault()
        moveFocus(idx + 1, e.shiftKey)
        break
      case "ArrowUp":
        e.preventDefault()
        moveFocus(idx - 1, e.shiftKey)
        break
      case "Home":
        e.preventDefault()
        moveFocus(0, e.shiftKey)
        break
      case "End":
        e.preventDefault()
        moveFocus(ids.length - 1, e.shiftKey)
        break
      case " ":
        e.preventDefault()
        if (activeId) {
          toggleOne(activeId)
          setAnchorId(activeId)
        }
        break
      case "Enter":
        if (activeMig) {
          e.preventDefault()
          navigate({ name: "mig", key: getMigKey(activeMig) })
        }
        break
      case "Delete":
      case "Backspace":
        e.preventDefault()
        if (selected.size > 0) onDelete([...selected])
        else if (activeId) onDelete([activeId])
        break
      case "Escape":
        onSelectedChange(new Set())
        break
    }
  }

  return (
    <table
      role="grid"
      aria-multiselectable="true"
      aria-label="Stored MIGs"
      className="w-full border-separate border-spacing-0 text-sm"
    >
      <thead>
        <tr className="text-left text-xs text-muted-foreground">
          <th scope="col" className="w-8 border-b border-border px-2 py-1.5">
            <input
              ref={selectAllRef}
              type="checkbox"
              aria-label="Select all"
              checked={migs.length > 0 && selected.size === migs.length}
              onChange={toggleAll}
            />
          </th>
          {sortHeader("name", "Name", "w-2/5")}
          {sortHeader("version", "Version", "w-1/5")}
          {sortHeader("message", "Message", "w-1/5")}
          {sortHeader("modified", "Last modified", "w-1/5")}
        </tr>
      </thead>
      <tbody onKeyDown={onKeyDown}>
        {sortedMigs.map((mig) => {
          const key = getMigKey(mig)
          const isSelected = selected.has(mig.id)
          return (
            <tr
              key={mig.id}
              role="row"
              aria-selected={isSelected}
              tabIndex={activeId === mig.id ? 0 : -1}
              ref={(el) => {
                if (el) rowRefs.current.set(mig.id, el)
                else rowRefs.current.delete(mig.id)
              }}
              onFocus={() => setFocusedId(mig.id)}
              className="outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/30 focus-visible:ring-inset data-[selected=true]:bg-muted/60"
              data-selected={isSelected}
            >
              <td className="border-b border-border px-2 py-1.5">
                <input
                  type="checkbox"
                  tabIndex={-1}
                  aria-label={`Select ${mig.name} ${mig.version}`}
                  checked={isSelected}
                  onChange={() => toggleOne(mig.id)}
                />
              </td>
              <td className="border-b border-border px-2 py-1.5">
                <a
                  href={hashFor({ name: "mig", key })}
                  tabIndex={-1}
                  className="font-medium text-primary underline-offset-4 hover:underline"
                >
                  {mig.name}
                </a>
              </td>
              <td className="border-b border-border px-2 py-1.5">
                {mig.version}
              </td>
              <td className="border-b border-border px-2 py-1.5 text-muted-foreground">
                {mig.messageIdentifier}
              </td>
              <td className="border-b border-border px-2 py-1.5 whitespace-nowrap text-muted-foreground">
                {lastModified[mig.id] !== undefined
                  ? formatLocalDateTime(lastModified[mig.id])
                  : "—"}
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}
