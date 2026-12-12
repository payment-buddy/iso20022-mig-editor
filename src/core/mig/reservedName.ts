// The names a rule or an annotation cannot have. The name-keyed maps of a MIG
// (`additionalConstraints`, `constraintOverrides`, every `annotations`) are
// plain objects, and a plain object already answers to a dozen names of its
// own: `map.__proto__ = entry` sets the prototype instead of storing an entry,
// so the entry is silently lost, while `"constructor" in map` and
// `map.toString` are true and a function on a map that holds neither. Rather
// than make every read and write of those maps safe for them, the names are
// refused where a name comes in: the import (`validateMigImport.ts`) and the
// editing operations (`overrides.ts`, `annotations.ts`).
// Pure.

/** Whether `name` is a property every plain object has, so cannot key a map. */
export function isReservedName(name: string): boolean {
  return Object.hasOwn(Object.prototype, name)
}
