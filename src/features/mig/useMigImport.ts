import { useCallback, useState } from "react"
import { shortCodeForIdentifier } from "@/core/erepository/messageIdentifier"
import {
  duplicateKeysOf,
  type DuplicateResolution,
  migsForResolution,
  rejectRepeatedKeys,
  type SourcedDocument,
} from "@/core/mig/importDuplicates"
import { adoptMigDocuments } from "@/core/mig/migDocument"
import { getMigKey } from "@/core/mig/migKey"
import { normalizeMig } from "@/core/mig/normalizeMig"
import { rejectRuleNameClashes } from "@/core/mig/ruleNameClash"
import { saveMig } from "@/core/storage/migStore"
import type {
  ERepository,
  MessageImplementationGuide,
  MigDocument,
} from "@/core/types/types"
import { navigate } from "@/app/routes"
import { parseMigYaml } from "./parseMigYaml"
import { setPendingMerge } from "./pendingMerge"

type PendingImport = {
  incoming: MigDocument[]
  duplicateKeys: Set<string>
  errors: string[]
}

/**
 * The MIG an import should open in the editor, if any: uploading a single MIG
 * lands in it, whether it was new, overwrote a stored one, or came in
 * version-bumped as a new identity. `toSave` is what the resolution actually
 * persists, so a skipped duplicate (nothing saved) stays on the list.
 */
function openKeyForImport(
  incoming: MigDocument[],
  toSave: MigDocument[],
  problems: string[]
): string | undefined {
  if (incoming.length !== 1 || toSave.length !== 1 || problems.length > 0) {
    return undefined
  }
  return getMigKey(toSave[0])
}

export interface MigImport {
  /** Read the chosen YAML files and import what they hold. */
  importFiles: (files: FileList) => Promise<void>
  /** Lines for what could not be imported, from the last import. */
  errors: string[]
  dismissErrors: () => void
  /**
   * `name version` of each incoming MIG that collides with a stored one — the
   * import is waiting on `resolve`, `merge` or `cancel`. Empty when none is.
   */
  duplicates: string[]
  isPending: boolean
  resolve: (resolution: DuplicateResolution) => void
  /** Hand the one colliding MIG to the merge screen; absent when that isn't on offer. */
  merge: (() => void) | undefined
  cancel: () => void
}

/**
 * The MIG list's upload flow: parse the files, refuse what adds a rule under
 * a standard rule's name and what repeats within the upload, stop for the user when something collides with a stored MIG, then
 * adopt, normalize and save. `onImported` runs after a save that stays on the
 * list (a single clean import navigates to its editor instead).
 */
export function useMigImport(
  migs: MessageImplementationGuide[],
  repo: ERepository,
  onImported: () => void
): MigImport {
  const [errors, setErrors] = useState<string[]>([])
  const [pending, setPending] = useState<PendingImport | null>(null)

  const commit = useCallback(
    (toSave: MigDocument[], problems: string[], openKey?: string) => {
      // Adopt the documents first: each takes over the id of the MIG it
      // replaces (so history and children survive an overwrite) or gets a fresh
      // one, and every `parentMIG` key becomes a link.
      const adopted = adoptMigDocuments(toSave, migs)
      // Then slim them the way the editor slims edits: drop overrides equal to
      // their inherited/ISO baseline. Resolve baselines against the stored MIGs
      // plus this batch, so a parent uploaded alongside its child is found.
      // `repo` provides the ISO standard.
      const pool = [...migs, ...adopted]
      const normalized = adopted.map((m) => normalizeMig(m, repo, pool))
      Promise.all(normalized.map(saveMig))
        .then(() => {
          setErrors(problems)
          // A single clean import opens straight in its editor; otherwise stay
          // on the (refreshed) list.
          if (openKey) navigate({ name: "mig", key: openKey })
          else onImported()
        })
        .catch((err) => console.error("Failed to import MIGs:", err))
    },
    [migs, repo, onImported]
  )

  const importFiles = useCallback(
    async (files: FileList) => {
      const parsedDocs: SourcedDocument[] = []
      const problems: string[] = []
      for (const file of Array.from(files)) {
        const { migs: parsed, errors } = parseMigYaml(await file.text())
        for (const doc of parsed) parsedDocs.push({ doc, source: file.name })
        for (const error of errors) problems.push(`${file.name}: ${error}`)
      }
      // An added rule under a standard rule's name could not be told from it
      // once stored; refuse the document while the file is still at hand to fix.
      const { entries: sound, errors: clashes } = rejectRuleNameClashes(
        parsedDocs,
        repo
      )
      problems.push(...clashes)
      // A key repeated within the upload would be stored twice under one
      // name:version; refuse those before anything else looks at the batch.
      const { docs: incoming, errors: repeated } = rejectRepeatedKeys(sound)
      problems.push(...repeated)
      // Defer the import to the user when any incoming MIG collides with a stored
      // one; otherwise save straight away.
      const duplicateKeys = duplicateKeysOf(incoming, migs.map(getMigKey))
      if (duplicateKeys.size > 0) {
        setPending({ incoming, duplicateKeys, errors: problems })
        return
      }
      commit(incoming, problems, openKeyForImport(incoming, incoming, problems))
    },
    [migs, repo, commit]
  )

  const resolve = (resolution: DuplicateResolution) => {
    if (!pending) return
    const { incoming, duplicateKeys, errors } = pending
    setPending(null)
    const toSave = migsForResolution(
      incoming,
      duplicateKeys,
      resolution,
      Date.now()
    )
    commit(toSave, errors, openKeyForImport(incoming, toSave, errors))
  }

  // Merge is offered only for a single colliding MIG whose message family matches
  // the stored one — it hands the parsed upload to the merge screen (Compare-like).
  const mergeCandidate = (() => {
    if (
      !pending ||
      pending.incoming.length !== 1 ||
      pending.duplicateKeys.size !== 1
    ) {
      return null
    }
    const candidate = pending.incoming[0]
    const existing = migs.find((m) => getMigKey(m) === getMigKey(candidate))
    if (
      !existing ||
      shortCodeForIdentifier(candidate.messageIdentifier) !==
        shortCodeForIdentifier(existing.messageIdentifier)
    ) {
      return null
    }
    return candidate
  })()

  const merge = () => {
    if (!mergeCandidate) return
    const key = getMigKey(mergeCandidate)
    setPending(null)
    setPendingMerge(key, mergeCandidate)
    navigate({ name: "merge", key })
  }

  return {
    importFiles,
    errors,
    dismissErrors: () => setErrors([]),
    duplicates: pending
      ? pending.incoming
          .filter((m) => pending.duplicateKeys.has(getMigKey(m)))
          .map((m) => `${m.name} ${m.version}`)
      : [],
    isPending: pending !== null,
    resolve,
    merge: mergeCandidate ? merge : undefined,
    cancel: () => setPending(null),
  }
}
