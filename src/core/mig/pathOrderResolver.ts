// Per-MIG schema-order resolution for stream export.
//
// Every export path serializes MIGs in message document order, and a stream
// may mix MIGs targeting different messages — so the serializer takes a
// per-MIG resolver rather than one `pathOrder` map. This is the one canonical
// implementation: resolve each MIG's message in the repository and build (and
// cache) its `buildPathOrder` index. A MIG whose message isn't in the loaded
// repository resolves to `undefined`, which the serializer documents as the
// alphabetical emergency fallback.

import { resolveMessage } from "@/core/erepository/resolveMessage"
import { buildPathOrder } from "@/core/mig/serializeMig"
import type {
  ERepository,
  MessageImplementationGuide,
} from "@/core/types/types"

/**
 * Build a `mig → pathOrder` resolver over `repo`, cached per
 * `messageIdentifier` so a bulk export indexes each message once.
 */
export function makePathOrderResolver(
  repo: ERepository
): (mig: MessageImplementationGuide) => Map<string, number> | undefined {
  const cache = new Map<string, Map<string, number> | undefined>()
  return (mig) => {
    if (!cache.has(mig.messageIdentifier)) {
      const resolved = resolveMessage(repo, mig.messageIdentifier)
      cache.set(
        mig.messageIdentifier,
        resolved ? buildPathOrder(resolved.current.rootElement) : undefined
      )
    }
    return cache.get(mig.messageIdentifier)
  }
}
