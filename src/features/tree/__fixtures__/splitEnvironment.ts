/**
 * jsdom has no layout, and the resizable tree/detail split needs two things it
 * therefore lacks. Import this module for its side effect (like
 * `fake-indexeddb/auto`) from any jsdom test that renders a tree.
 *
 * 1. `ResizeObserver` — the panel group measures its group with one, and
 *    constructing it is not optional. An inert observer is all a layout-free
 *    environment can offer.
 * 2. A divider that isn't everywhere. Every jsdom element reports the same
 *    0×0 rect at the origin, and so does the divider — so its pointer
 *    hit region (deliberately a band wider than the 1px bar) contains every
 *    click, including the one `userEvent.type` makes to focus the filter box.
 *    Focus would land on the divider and the typing would go nowhere. Park the
 *    divider's rect far off the origin so only a deliberate drag reaches it.
 */
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver

const OFFSCREEN = -9999
const measure = Element.prototype.getBoundingClientRect

Element.prototype.getBoundingClientRect = function () {
  if (!(this instanceof Element) || !this.hasAttribute("data-separator")) {
    return measure.call(this)
  }
  return {
    x: OFFSCREEN,
    y: OFFSCREEN,
    left: OFFSCREEN,
    top: OFFSCREEN,
    right: OFFSCREEN + 1,
    bottom: OFFSCREEN + 1,
    width: 1,
    height: 1,
    toJSON: () => ({}),
  } as DOMRect
}

export {}
