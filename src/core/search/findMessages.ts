// Picking a message *definition* by name or code — the "New MIG" picker. The
// palette's message search (`searchMessages.ts`) answers a different question:
// it scans every element of every family and folds versions together, where
// this needs one row per version and nothing below the definition itself. Only
// the query normalisation is shared.

import type { ERepository, MessageDefinition } from "@/core/types/types"
import { normalizeQuery } from "./search"

/** One pickable message version. */
export interface MessageChoice {
  message: MessageDefinition
  areaName: string
  /** Lower-cased `identifier name area`, what a query is matched against. */
  hay: string
}

const choicesByRepo = new WeakMap<ERepository, MessageChoice[]>()

/**
 * Every message version, families in code order and each family newest first —
 * a new MIG almost always targets the latest version, so that is the one a
 * query for the family should put on top.
 */
function choicesOf(repo: ERepository): MessageChoice[] {
  let choices = choicesByRepo.get(repo)
  if (!choices) {
    choices = repo.businessAreas
      .flatMap((area) =>
        area.messages.map((message) => ({
          message,
          areaName: area.name,
          hay: `${message.identifier} ${message.name} ${area.name}`.toLowerCase(),
        }))
      )
      .sort(
        (a, b) =>
          a.message.shortCode.localeCompare(b.message.shortCode) ||
          b.message.identifier.localeCompare(a.message.identifier)
      )
    choicesByRepo.set(repo, choices)
  }
  return choices
}

/**
 * Message versions matching `query`: every whitespace-separated word must occur
 * in the identifier, the name or the business-area name (so `pacs credit`
 * narrows by both). An empty query lists everything, up to `limit`.
 */
export function findMessages(
  repo: ERepository,
  query: string,
  limit = 50
): MessageChoice[] {
  const words = normalizeQuery(query).split(/\s+/).filter(Boolean)
  const found: MessageChoice[] = []
  for (const choice of choicesOf(repo)) {
    if (!words.every((word) => choice.hay.includes(word))) continue
    found.push(choice)
    if (found.length >= limit) break
  }
  return found
}
