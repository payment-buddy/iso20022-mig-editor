import fc from "fast-check"
import { describe, expect, it } from "vitest"
import { migDocument } from "@/core/mig/__fixtures__/migArbitraries"
import { getMigKey } from "@/core/mig/migKey"
import { serializeMig, serializeMigStream } from "@/core/mig/serializeMig"
import { byString } from "@/core/utils/compare"
import { parseMigYaml } from "./parseMigYaml"

// The file round trip, over generated documents: what `serializeMig` writes,
// `parseMigYaml` reads back as the same document — every explicit `null` still
// a present key, every absent key still absent, every list in its order.
//
// Equality is `toStrictEqual`: `{ maxLength: undefined }` is not `{}`, and
// `["a", "b"]` is not `["b", "a"]`.

const canonical = migDocument({ canonical: true })
const anyDocument = migDocument({ canonical: false })

describe("MIG YAML round trip (properties)", () => {
  it("reads back exactly the canonical document it wrote", () => {
    fc.assert(
      fc.property(canonical, (doc) => {
        const { migs, errors } = parseMigYaml(serializeMig(doc))
        expect(errors).toEqual([])
        expect(migs).toStrictEqual([doc])
      })
    )
  })

  it("is stable: a document read back serializes to the same text", () => {
    fc.assert(
      fc.property(anyDocument, (doc) => {
        const yaml = serializeMig(doc)
        const { migs, errors } = parseMigYaml(yaml)
        expect(errors).toEqual([])
        expect(migs).toHaveLength(1)
        expect(serializeMig(migs[0])).toBe(yaml)
      })
    )
  })

  it("keeps every explicit null as a present key", () => {
    const nullPaths = (value: unknown, at: string): string[] => {
      if (value === null) return [at]
      if (typeof value !== "object" || Array.isArray(value)) return []
      return Object.entries(value)
        .flatMap(([key, child]) =>
          nullPaths(child, `${at}/${JSON.stringify(key)}`)
        )
        .sort(byString)
    }
    fc.assert(
      fc.property(canonical, (doc) => {
        const { migs } = parseMigYaml(serializeMig(doc))
        expect(nullPaths(migs[0]?.elementOverrides, "")).toStrictEqual(
          nullPaths(doc.elementOverrides, "")
        )
      })
    )
  })

  it("reads a multi-document stream back as its documents, sorted by key", () => {
    const stream = fc.uniqueArray(canonical, {
      maxLength: 4,
      selector: getMigKey,
    })
    fc.assert(
      fc.property(stream, (docs) => {
        const { migs, errors } = parseMigYaml(serializeMigStream(docs))
        expect(errors).toEqual([])
        expect(migs).toStrictEqual(
          [...docs].sort((a, b) => byString(getMigKey(a), getMigKey(b)))
        )
      })
    )
  })
})
