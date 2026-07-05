import { parseAllDocuments } from "yaml"
import { validateMigImport } from "@/core/mig/validateMigImport"
import type { MigDocument } from "@/core/types/types"

export type ParseResult = {
  migs: MigDocument[]
  errors: string[]
}

/**
 * Parse MIG YAML text into validated MIG **documents** — the file shape, with
 * no stable id yet (`adoptMigDocuments` mints those at the point of storing).
 * The file is a multi-document YAML stream — one MIG per document, the second
 * and later ones introduced by a `---` marker; a single-MIG file is just a
 * one-document stream, with no marker. Each document is checked with
 * `validateMigImport` (Zod): valid ones are returned, malformed ones are
 * skipped and reported as readable error lines for the caller to surface. A
 * document with a YAML syntax error is reported without discarding the other
 * documents. An empty file yields no MIGs, no errors.
 *
 * A document must hold one MIG mapping — a YAML array is rejected with a hint
 * (the format has no array form; see MIG_FORMAT.md §1).
 */
export function parseMigYaml(text: string): ParseResult {
  const docs = parseAllDocuments(text)
  const entries: { value: unknown; prefix: string }[] = []
  const errors: string[] = []

  docs.forEach((doc, i) => {
    const docPrefix = docs.length > 1 ? `Document ${i + 1} — ` : ""
    if (doc.errors.length > 0) {
      errors.push(docPrefix + "The document isn't valid YAML.")
      return
    }
    const value = doc.toJS() as unknown
    if (value == null) return // empty document — nothing to import
    if (Array.isArray(value)) {
      errors.push(
        docPrefix +
          "The document holds a YAML array; expected one MIG per YAML document."
      )
      return
    }
    entries.push({ value, prefix: docPrefix })
  })

  const migs: MigDocument[] = []
  for (const { value, prefix } of entries) {
    const result = validateMigImport(value)
    if (result.ok) {
      migs.push(result.doc)
    } else {
      for (const message of result.errors) errors.push(prefix + message)
    }
  }
  return { migs, errors }
}
