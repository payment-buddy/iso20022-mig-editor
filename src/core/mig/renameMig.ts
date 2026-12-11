import { getMigKey, migNameProblem } from "./migKey"
import type { MessageImplementationGuide } from "@/core/types/types"

export type RenameResult =
  | { ok: false; error: string }
  | {
      ok: true
      /** `false` when the name and version are unchanged (a no-op). */
      changed: boolean
      renamed: MessageImplementationGuide
    }

/**
 * Compute a MIG rename (a new name and/or version). Since Stage 5 the MIG's
 * identity is its stable `id`, so a rename is *only* a change of the human
 * `name:version` key: the storage record keeps its key, children keep pointing
 * at the same id, and the revision history stays where it is. All that remains
 * is validating the input and rejecting a collision with a *different* MIG —
 * `name:version` is still unique. Pure; the caller persists and re-routes.
 */
export function renameMig(
  allMigs: MessageImplementationGuide[],
  id: string,
  name: string,
  version: string
): RenameResult {
  const trimmedName = name.trim()
  const trimmedVersion = version.trim()
  const problem = migNameProblem(trimmedName, trimmedVersion)
  if (problem) return { ok: false, error: problem }

  const mig = allMigs.find((m) => m.id === id)
  if (!mig) return { ok: false, error: "This MIG could not be found." }

  const newKey = getMigKey({ name: trimmedName, version: trimmedVersion })
  if (newKey === getMigKey(mig)) {
    return { ok: true, changed: false, renamed: mig }
  }
  if (allMigs.some((m) => m.id !== id && getMigKey(m) === newKey)) {
    return { ok: false, error: `A MIG "${newKey}" already exists.` }
  }

  return {
    ok: true,
    changed: true,
    renamed: { ...mig, name: trimmedName, version: trimmedVersion },
  }
}
