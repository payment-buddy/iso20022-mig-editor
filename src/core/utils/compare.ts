/**
 * Code-unit string order, for `Array.prototype.sort`. Deliberately not
 * `localeCompare`: serialized output and projection order must not depend on
 * the browser's locale.
 */
export const byString = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
