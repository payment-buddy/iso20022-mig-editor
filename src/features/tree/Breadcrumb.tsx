import { parseNodeRef } from "@/core/model/path"
import type { MigProjection } from "@/core/mig/projectMig"

/**
 * The selected node's path as clickable ancestors (spec §3.9). The tree can be
 * filtered, deep-scrolled or freshly deep-linked, so where a node *sits* isn't
 * always on screen — this is the one place that always says so, and clicking a
 * segment selects that ancestor (which also expands to reveal it).
 *
 * Names come from the projection, so they read as the element names the tree
 * shows rather than the XML tags the path spells. A constraint node's rule name
 * is the trailing, non-clickable segment: it has no node of its own to select
 * beyond the one already selected.
 */
export function Breadcrumb({
  projection,
  path,
  onSelect,
}: {
  projection: MigProjection
  /** Canonical node ref — an element path, or `<element>#<rule>`. */
  path: string
  onSelect: (path: string) => void
}) {
  const node = parseNodeRef(path)
  const segments = node.path.split("/").filter(Boolean)
  // Prefixes of the element path, root first: "/Doc", "/Doc/GrpHdr", …
  const crumbs = segments.map((tag, i) => {
    const prefix = "/" + segments.slice(0, i + 1).join("/")
    return {
      path: prefix,
      label: projection.byPath.get(prefix)?.element.name ?? tag,
    }
  })

  return (
    <nav aria-label="Selected element path" className="min-w-0">
      <ol className="flex flex-wrap items-center gap-x-1 text-xs text-muted-foreground">
        {crumbs.map((crumb, i) => {
          // The last crumb is the selection itself unless a rule follows it.
          const current = i === crumbs.length - 1 && node.kind === "element"
          return (
            <li key={crumb.path} className="flex items-center gap-x-1">
              {i > 0 && <Separator />}
              {current ? (
                <span aria-current="true" className="text-foreground">
                  {crumb.label}
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => onSelect(crumb.path)}
                  className="rounded-sm underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring/30"
                >
                  {crumb.label}
                </button>
              )}
            </li>
          )
        })}
        {node.kind === "constraint" && (
          <li className="flex items-center gap-x-1">
            <Separator />
            <span aria-current="true" className="text-foreground">
              {node.name}
            </span>
          </li>
        )}
      </ol>
    </nav>
  )
}

function Separator() {
  return (
    <span aria-hidden className="text-muted-foreground/50">
      /
    </span>
  )
}
