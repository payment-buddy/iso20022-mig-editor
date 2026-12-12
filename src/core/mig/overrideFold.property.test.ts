import fc from "fast-check"
import { describe, expect, it } from "vitest"
import { FIELD_KEYS } from "@/core/model/fields"
import type {
  ElementOverrides,
  MessageImplementationGuide,
} from "@/core/types/types"
import { migChain } from "./__fixtures__/migArbitraries"
import { mergeOverrides } from "./effectiveMig"

// The tri-state invariant, over generated chains rather than chosen examples:
// absent = inherit, `null` = clear, value = set, decided by key presence.
// `overrideFold.test.ts` pins the semantics case by case; these hold them for
// every combination of fields, layers and states the generator reaches.
//
// Equality is `toStrictEqual` throughout: a key that is present and `undefined`
// is not an absent key, and a list is equal only in the same order.

const anyChain = (minLength: number, maxLength: number) =>
  migChain({ canonical: false }, { minLength, maxLength })

/** The chain flattened into one layer — what a MIG that owned it all would hold. */
const flattened = (
  chain: MessageImplementationGuide[]
): MessageImplementationGuide => ({
  id: "flattened",
  name: "Flattened",
  version: "1",
  messageIdentifier: "pacs.008.001.08",
  elementOverrides: mergeOverrides(chain),
})

describe("mergeOverrides (properties)", () => {
  it("is associative: flattening any prefix or suffix first changes nothing", () => {
    fc.assert(
      fc.property(
        anyChain(2, 5),
        fc.nat(),
        fc.context(),
        (chain, at, context) => {
          const split = 1 + (at % (chain.length - 1))
          const head = chain.slice(0, split)
          const tail = chain.slice(split)
          context.log(`split after layer ${split} of ${chain.length}`)

          const whole = mergeOverrides(chain)
          expect(mergeOverrides([flattened(head), ...tail])).toStrictEqual(
            whole
          )
          expect(mergeOverrides([...head, flattened(tail)])).toStrictEqual(
            whole
          )
        }
      )
    )
  })

  it("is idempotent: merging a merged overlay returns it unchanged", () => {
    fc.assert(
      fc.property(anyChain(1, 4), (chain) => {
        const once = mergeOverrides(chain)
        expect(mergeOverrides([flattened(chain)])).toStrictEqual(once)
      })
    )
  })

  it("leaves a canonical single layer exactly as authored", () => {
    fc.assert(
      fc.property(
        migChain({ canonical: true }, { minLength: 1, maxLength: 1 }),
        ([mig]) => {
          expect(mergeOverrides([mig])).toStrictEqual(mig.elementOverrides)
        }
      )
    )
  })

  it("takes each field from the last layer that carries the key, null included", () => {
    fc.assert(
      fc.property(anyChain(1, 5), (chain) => {
        const merged: ElementOverrides = mergeOverrides(chain)
        const paths = new Set(
          chain.flatMap((m) => Object.keys(m.elementOverrides))
        )
        for (const path of paths) {
          for (const field of FIELD_KEYS) {
            const writer = chain.findLast(
              (m) => field in (m.elementOverrides[path] ?? {})
            )
            const result = merged[path] ?? {}
            if (!writer) {
              expect(field in result).toBe(false)
              continue
            }
            // Present even when the value is `null`: a clear is a write.
            expect(field in result).toBe(true)
            expect(result[field]).toStrictEqual(
              writer.elementOverrides[path][field]
            )
          }
        }
      })
    )
  })

  it("never lets an ancestor's value survive a descendant's null", () => {
    fc.assert(
      fc.property(anyChain(2, 5), (chain) => {
        const leaf = chain[chain.length - 1]
        const merged = mergeOverrides(chain)
        for (const [path, override] of Object.entries(leaf.elementOverrides)) {
          for (const field of FIELD_KEYS) {
            if (override[field] === null)
              expect(merged[path]?.[field]).toBeNull()
          }
        }
      })
    )
  })
})
