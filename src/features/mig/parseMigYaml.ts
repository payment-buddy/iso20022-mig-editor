import { parseAllDocuments } from "yaml"
import { validateMigImport } from "@/core/mig/validateMigImport"
import type { MessageImplementationGuide } from "@/core/types/types"

export type ParseResult = {
  migs: MessageImplementationGuide[]
  errors: string[]
}

/**
 * Parse MIG YAML text into validated MIGs. The file is a multi-document YAML
 * stream — one MIG per `---` document; a single-MIG file is just a one-document
 * stream. Each document is checked with `validateMigImport` (Zod): valid MIGs
 * are returned, malformed ones are skipped and reported as readable error lines
 * for the caller to surface. A document with a YAML syntax error is reported
 * without discarding the other documents. An empty file yields no MIGs, no
 * errors.
 *
 * A document holding a YAML array of MIGs (the pre-v1-rebuild backup form) is
 * still accepted transitionally; stream export replaces it.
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
      // Legacy array form: each entry is one MIG.
      value.forEach((item, j) => {
        const prefix =
          docPrefix || (value.length > 1 ? `Entry ${j + 1} — ` : "")
        entries.push({ value: item, prefix })
      })
      return
    }
    entries.push({ value, prefix: docPrefix })
  })

  const migs: MessageImplementationGuide[] = []
  for (const { value, prefix } of entries) {
    const result = validateMigImport(value)
    if (result.ok) {
      migs.push(result.mig)
    } else {
      for (const message of result.errors) errors.push(prefix + message)
    }
  }
  return { migs, errors }
}