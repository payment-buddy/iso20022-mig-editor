// Layer identity — the stable visual identity of every chain layer
// (FUNCTIONAL_SPEC §3.3): a palette colour assigned by chain depth plus a
// numbered ordinal (0 = ISO, 1 2 3 … ancestors, ★ = the edited MIG), so colour
// is never the only cue. Each identity carries that ordinal twice: bare, for
// the circle `LayerChip` draws, and circled (⓪①★), for running text that has
// no circle of its own. Chains deeper than the palette fall back to neutral
// chips + names (REFACTORING_PLAN §4). Pure — no React.

import type { Layer } from "@/core/mig/projectMig"

export interface LayerIdentity {
  /** 0 = the ISO baseline; 1..n = chain depth (n = the edited MIG). */
  depth: number
  /**
   * Inline glyph for running text — "⓪" for ISO, "①"… for ancestors, "★" for
   * the leaf MIG. In prose the circle has to be part of the character; inside
   * a chip use `ordinal`, which doesn't.
   */
  glyph: string
  /**
   * The same ordinal for use *inside* `LayerChip` — a bare "0"/"1"/… or "★".
   * The chip already draws the circle, and a CIRCLED DIGIT nested in it spends
   * most of its em on a second ring, leaving a numeral only a few pixels tall.
   * A plain digit gets the whole chip and stays legible at 14px.
   */
  ordinal: string
  /** Human name: "ISO" or the MIG's `name`. */
  name: string
  /** `name version` (or "ISO") — tooltips and the chain bar. */
  label: string
  role: "iso" | "ancestor" | "leaf"
  /** Chip colour classes (background + text); the glyph carries meaning too. */
  chipClass: string
  /** Subtle row-background class for chain-bar hover highlighting. */
  highlightClass: string
}

const CIRCLED = "⓪①②③④⑤⑥⑦⑧⑨"

/** ①… for depths 1–9; "(12)" beyond the circled range. Running text only. */
export function ordinalGlyph(depth: number): string {
  return depth < CIRCLED.length ? CIRCLED[depth] : `(${depth})`
}

// Ancestor palette by depth (1-based, cycled never — beyond it we go neutral).
// Depth 1 keeps v1's "inherited" blue for continuity; the leaf keeps v1's
// "own" green via the shared --color-provenance-own variable.
const ANCESTOR_PALETTE: { chip: string; highlight: string }[] = [
  {
    chip: "bg-blue-600/15 text-blue-700 dark:text-blue-300",
    highlight: "bg-blue-600/10",
  },
  {
    chip: "bg-violet-600/15 text-violet-700 dark:text-violet-300",
    highlight: "bg-violet-600/10",
  },
  {
    chip: "bg-teal-600/15 text-teal-700 dark:text-teal-300",
    highlight: "bg-teal-600/10",
  },
  {
    chip: "bg-amber-600/15 text-amber-700 dark:text-amber-300",
    highlight: "bg-amber-600/10",
  },
  {
    chip: "bg-rose-600/15 text-rose-700 dark:text-rose-300",
    highlight: "bg-rose-600/10",
  },
]

const NEUTRAL_CHIP = "bg-muted text-muted-foreground"
const NEUTRAL_HIGHLIGHT = "bg-muted-foreground/10"
const LEAF_CHIP = "bg-provenance-own/15 text-provenance-own"
const LEAF_HIGHLIGHT = "bg-provenance-own/10"

export const ISO_IDENTITY: LayerIdentity = {
  depth: 0,
  glyph: ordinalGlyph(0),
  ordinal: "0",
  name: "ISO",
  label: "ISO",
  role: "iso",
  chipClass: NEUTRAL_CHIP,
  highlightClass: NEUTRAL_HIGHLIGHT,
}

/**
 * Identities for a resolved chain, index = depth (0 = ISO … n = leaf MIG).
 * With more ancestors than the palette, every ancestor chip goes neutral
 * (ordinals + names still disambiguate); the leaf keeps its ★/green identity.
 */
export function layerIdentities(layers: Layer[]): LayerIdentity[] {
  const ancestorCount = Math.max(0, layers.length - 1)
  const paletteFits = ancestorCount <= ANCESTOR_PALETTE.length
  return [
    ISO_IDENTITY,
    ...layers.map((layer): LayerIdentity => {
      const isLeaf = layer.depth === layers.length
      const palette =
        !isLeaf && paletteFits ? ANCESTOR_PALETTE[layer.depth - 1] : null
      return {
        depth: layer.depth,
        glyph: isLeaf ? "★" : ordinalGlyph(layer.depth),
        ordinal: isLeaf ? "★" : String(layer.depth),
        name: layer.name,
        label: `${layer.name} ${layer.version}`,
        role: isLeaf ? "leaf" : "ancestor",
        chipClass: isLeaf ? LEAF_CHIP : (palette?.chip ?? NEUTRAL_CHIP),
        highlightClass: isLeaf
          ? LEAF_HIGHLIGHT
          : (palette?.highlight ?? NEUTRAL_HIGHLIGHT),
      }
    }),
  ]
}

/**
 * A standalone "this MIG" identity for content that is wholly the leaf's
 * (e.g. an added constraint's own annotation values) where no chain context
 * is at hand.
 */
export function ownIdentity(label = "This MIG"): LayerIdentity {
  return {
    depth: 0,
    glyph: "★",
    ordinal: "★",
    name: label,
    label,
    role: "leaf",
    chipClass: LEAF_CHIP,
    highlightClass: LEAF_HIGHLIGHT,
  }
}

/** The identity at `depth`, falling back to ISO for out-of-range depths. */
export function identityAt(
  identities: LayerIdentity[],
  depth: number
): LayerIdentity {
  return identities[depth] ?? ISO_IDENTITY
}
