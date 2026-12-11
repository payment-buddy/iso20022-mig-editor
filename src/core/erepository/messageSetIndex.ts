import type { ERepository, MessageSet } from "@/core/types/types"

// The repository lists each set's members; a message page asks the reverse
// question. Derived once per repository and held only as long as it is.
const indexByRepo = new WeakMap<ERepository, Map<string, MessageSet[]>>()

function buildIndex(repo: ERepository): Map<string, MessageSet[]> {
  const index = new Map<string, MessageSet[]>()
  for (const set of repo.messageSets ?? []) {
    // A set naming the same message twice still contains it once.
    for (const identifier of new Set(set.messageIdentifiers)) {
      const sets = index.get(identifier)
      if (sets) sets.push(set)
      else index.set(identifier, [set])
    }
  }
  return index
}

/**
 * The message sets that contain the message version `identifier`, in the
 * repository's order. Membership is per version: a set lists exact identifiers,
 * so `pacs.008.001.08` being in a set says nothing about `pacs.008.001.10`.
 */
export function messageSetsContaining(
  repo: ERepository,
  identifier: string
): MessageSet[] {
  let index = indexByRepo.get(repo)
  if (!index) {
    index = buildIndex(repo)
    indexByRepo.set(repo, index)
  }
  return index.get(identifier) ?? []
}
