// MIG identity. A stored MIG has two: a stable `id` (the storage key, what
// parent links point at, minted once and never changed) and the human
// `name:version` key (unique, what URLs, files and the UI show). Renaming
// changes the second and leaves the first alone.

import type { MessageImplementationGuide } from "@/core/types/types"

/** The *human* identity key for a MIG: `name:version`. */
export function getMigKey(
  mig: Pick<MessageImplementationGuide, "name" | "version">
): string {
  return `${mig.name}:${mig.version}`
}

/**
 * Why this name and version can't identify a MIG, or `undefined` when they
 * can. The key is `name:version` and is read back by its *first* colon, so a
 * name holding one would make two different MIGs spell the same key ("A:B" +
 * "1" and "A" + "B:1"); the version is free to. Create and rename apply this
 * to trimmed input; the import schema states the same rule per field.
 */
export function migNameProblem(
  name: string,
  version: string
): string | undefined {
  if (!name.trim() || !version.trim()) {
    return "Name and version are both required."
  }
  if (name.includes(":")) {
    return 'The name can\'t contain ":" — it separates the name from the version.'
  }
  return undefined
}

/**
 * Mint a stable MIG id (a v4 UUID). `crypto.randomUUID` is unavailable in
 * non-secure contexts (a plain `http://` host), where `getRandomValues` still
 * is — so fall back to building the UUID from raw bytes rather than losing
 * identity to the deployment scheme.
 */
export function newMigId(): string {
  const c = globalThis.crypto
  if (typeof c?.randomUUID === "function") return c.randomUUID()
  const b = new Uint8Array(16)
  c.getRandomValues(b)
  b[6] = (b[6] & 0x0f) | 0x40 // version 4
  b[8] = (b[8] & 0x3f) | 0x80 // variant 1
  const hex = Array.from(b, (n) => n.toString(16).padStart(2, "0")).join("")
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** Index a MIG pool by stable id. */
export function migsById(
  migs: readonly MessageImplementationGuide[]
): Map<string, MessageImplementationGuide> {
  return new Map(migs.map((m) => [m.id, m]))
}

/** Index a MIG pool by human key (`name:version`). */
export function migsByKey(
  migs: readonly MessageImplementationGuide[]
): Map<string, MessageImplementationGuide> {
  return new Map(migs.map((m) => [getMigKey(m), m]))
}
