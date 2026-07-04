import { describe, expect, it } from "vitest"
import { parseMigYaml } from "./parseMigYaml"

const yaml = (name: string, version: string) =>
  `name: ${name}\nversion: '${version}'\nmessageIdentifier: pacs.008.001.08\nelementOverrides: {}\n`

/** One MIG as a YAML sequence item (the backup/array form). */
const item = (name: string, version: string, withMessageId = true) =>
  `- name: ${name}\n  version: '${version}'\n` +
  (withMessageId ? "  messageIdentifier: pacs.008.001.08\n" : "") +
  "  elementOverrides: {}\n"

describe("parseMigYaml", () => {
  it("parses and validates a single MIG", () => {
    const { migs, errors } = parseMigYaml(yaml("EPC", "1.0"))
    expect(errors).toEqual([])
    expect(migs).toHaveLength(1)
    expect(migs[0]).toMatchObject({ name: "EPC", version: "1.0" })
  })

  it("rejects the legacy array form with a stream hint", () => {
    const { migs, errors } = parseMigYaml(item("A", "1") + item("B", "1"))
    expect(migs).toEqual([])
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatch(/one MIG per '---' document/)
  })

  it("parses a multi-document stream", () => {
    const { migs, errors } = parseMigYaml(
      "---\n" + yaml("A", "1") + "---\n" + yaml("B", "1")
    )
    expect(errors).toEqual([])
    expect(migs.map((m) => m.name)).toEqual(["A", "B"])
  })

  it("parses a single document with a leading --- marker", () => {
    const { migs, errors } = parseMigYaml("---\n" + yaml("EPC", "1.0"))
    expect(errors).toEqual([])
    expect(migs).toHaveLength(1)
  })

  it("skips empty documents in a stream", () => {
    const { migs, errors } = parseMigYaml("---\n---\n" + yaml("B", "1"))
    expect(errors).toEqual([])
    expect(migs.map((m) => m.name)).toEqual(["B"])
  })

  it("keeps valid documents when one has a YAML syntax error", () => {
    const { migs, errors } = parseMigYaml(
      "---\nname: [unterminated\n---\n" + yaml("B", "1")
    )
    expect(migs.map((m) => m.name)).toEqual(["B"])
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatch(/^Document 1 — /)
  })

  it("keeps valid documents and reports the invalid ones by document", () => {
    // Second document has no messageIdentifier.
    const { migs, errors } = parseMigYaml(
      "---\n" + yaml("Good", "1") + "---\nname: Bad\nversion: '1'\n"
    )
    expect(migs.map((m) => m.name)).toEqual(["Good"])
    expect(errors[0]).toMatch(/^Document 2 — /)
  })

  it("yields nothing (no error) for empty content", () => {
    expect(parseMigYaml("")).toEqual({ migs: [], errors: [] })
  })

  it("reports malformed YAML", () => {
    expect(parseMigYaml("name: [unterminated").errors).toHaveLength(1)
  })

  it("skips and reports an invalid MIG (missing required field)", () => {
    // No messageIdentifier.
    const { migs, errors } = parseMigYaml(
      "name: EPC\nversion: '1.0'\nelementOverrides: {}\n"
    )
    expect(migs).toEqual([])
    expect(errors.join("\n")).toMatch(/messageIdentifier/i)
  })

  it("rejects an array document inside a stream without dropping the others", () => {
    const { migs, errors } = parseMigYaml(
      "---\n" + item("A", "1") + "---\n" + yaml("B", "1")
    )
    expect(migs.map((m) => m.name)).toEqual(["B"])
    expect(errors[0]).toMatch(/^Document 1 — .*YAML array/)
  })
})
