// What the e-Repository browser's two views share that is not a component:
// their slice of the route, and the expansion and scroll behaviour built on it.

import { useEffect, useRef, useState } from "react"

/**
 * A view's share of the browse route: the group last expanded and the filter.
 * Both are written back with `replaceRoute`, so the address always describes
 * what is on screen and Back from a message restores it.
 */
export interface ViewState {
  open?: string | undefined
  q: string
  onChange: (open: string | undefined, q: string) => void
}

/**
 * Expansion for one view. Several groups can be open at once, but the URL has
 * room for one — the one last expanded, which is where the user was looking.
 * So the set lives here, seeded from the route, and reports which group the
 * route should name after each toggle.
 */
export function useExpansion(open: string | undefined) {
  const [expanded, setExpanded] = useState<Set<string>>(
    () => new Set(open ? [open] : [])
  )
  // The route can name another group while this view stays mounted (a link to
  // `#browse?area=…` followed from the palette, say) — open that one too.
  const [seenOpen, setSeenOpen] = useState(open)
  if (open !== seenOpen) {
    setSeenOpen(open)
    if (open && !expanded.has(open)) setExpanded(new Set(expanded).add(open))
  }

  /** Flip `id`; returns the group the route should now name. */
  const toggle = (id: string): string | undefined => {
    const next = new Set(expanded)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setExpanded(next)
    // Closing falls back to the one opened before it, if any is still open.
    return next.has(id) ? id : [...next].at(-1)
  }

  return { expanded, toggle }
}

/** Bring the group a link (or Back) named into view, once, on arrival. */
export function useScrollToOpened(
  open: string | undefined,
  elementFor: (id: string) => HTMLElement | undefined
) {
  const initial = useRef({ open, elementFor })
  useEffect(() => {
    const { open, elementFor } = initial.current
    // Optional call: jsdom has no layout, and so no `scrollIntoView`.
    if (open) elementFor(open)?.scrollIntoView?.({ block: "start" })
  }, [])
}

/** Case-insensitive containment; `q` is already lower-cased. */
export function matches(text: string, q: string) {
  return text.toLowerCase().includes(q)
}
