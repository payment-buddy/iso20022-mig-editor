import { describe, expect, it } from "vitest"
import type {
  ElementOverrides,
  MessageDefinition,
  MessageElement,
  MessageImplementationGuide,
  ParentRef,
} from "@/core/types/types"
import { projectMig } from "./projectMig"
import { buildMigMarkdown, migMarkdown, migReport } from "./migMarkdown"

const el = (
  name: string,
  props: Partial<MessageElement> = {}
): MessageElement => ({
  id: name,
  name,
  xmlTag: name,
  isAttribute: false,
  definition: "",
  minOccurs: 1,
  maxOccurs: 1,
  typeId: "",
  type: "",
  baseType: null,
  minInclusive: null,
  maxInclusive: null,
  totalDigits: null,
  fractionDigits: null,
  length: null,
  minLength: null,
  maxLength: null,
  pattern: null,
  baseValue: null,
  codes: [],
  constraints: [],
  examples: [],
  elements: [],
  ...props,
})

const MESSAGE: MessageDefinition = {
  name: "CreditTransfer",
  identifier: "pacs.008.001.08",
  shortCode: "pacs.008",
  rootElement: el("Doc", {
    elements: [
      el("Amt", { baseType: "Amount" }),
      el("GrpHdr", {
        baseType: "Text",
        maxLength: 35,
        constraints: [
          { name: "Refined", definition: "std" },
          { name: "Off", definition: "d" },
        ],
      }),
    ],
  }),
}

const mig = (
  elementOverrides: ElementOverrides,
  props: Partial<MessageImplementationGuide> = {}
): MessageImplementationGuide => ({
  id: "epc",
  name: "EPC",
  version: "1.0",
  messageIdentifier: "pacs.008.001.08",
  elementOverrides,
  ...props,
})

/** Render one MIG (optionally a whole chain, ancestor-first) as Markdown. */
const render = (
  chain: MessageImplementationGuide[],
  missingParent?: ParentRef
): string =>
  migMarkdown(migReport(projectMig(MESSAGE, chain, missingParent), MESSAGE))

describe("migMarkdown", () => {
  it("renders a header, message line, inherits and description", () => {
    const parent = mig({}, { id: "base", name: "Base", version: "1" })
    const md = render([
      parent,
      mig(
        {},
        { description: "Bank profile.", parent: { kind: "id", id: "base" } }
      ),
    ])
    expect(md).toContain("# EPC 1.0")
    expect(md).toContain("**Message:** CreditTransfer (`pacs.008.001.08`)")
    expect(md).toContain("**Inherits:** Base:1")
    expect(md).toContain("Bank profile.")
    expect(md.endsWith("\n")).toBe(true)
  })

  it("renders a field-change table and a constraints list (escaping pipes)", () => {
    const md = render([
      mig({
        "/Doc/GrpHdr": {
          maxLength: 20,
          additionalConstraints: {
            R: {
              definition: "must | hold",
              expression: "x > 0",
              annotations: { Severity: "high" },
            },
          },
        },
      }),
    ])
    expect(md).toContain("### GrpHdr")
    expect(md).toContain("`/Doc/GrpHdr`")
    expect(md).toContain("| Field | ISO | This MIG | Change |")
    expect(md).toContain("| Max length | 35 | 20 | tightened |")
    expect(md).toContain("- **R** — must \\| hold") // pipe escaped in the cell
    expect(md).toContain("  - Expression: `x > 0`")
    expect(md).toContain("  - Severity: high")
  })

  it("leaves a pipe in an expression code span unescaped", () => {
    const md = render([
      mig({
        "/Doc/GrpHdr": {
          additionalConstraints: {
            R: { definition: "d", expression: "A | B" },
          },
        },
      }),
    ])
    expect(md).toContain("  - Expression: `A | B`")
  })

  it("tags an overlaid standard constraint and a disabled one", () => {
    const md = render([
      mig({
        "/Doc/GrpHdr": {
          constraintOverrides: {
            Refined: { expression: "x > 0" },
            Off: { disabled: true },
          },
        },
      }),
    ])
    expect(md).toContain("- **Refined** _(overridden)_ — std")
    expect(md).toContain("- **Off** _(disabled)_ — d")
  })

  it("renders an excluded element without a table", () => {
    const md = render([mig({ "/Doc/Amt": { maxOccurs: 0 } })])
    expect(md).toContain("### Amt")
    expect(md).toContain(
      "**Excluded** — removed from the message (`maxOccurs: 0`)."
    )
    expect(md).not.toContain("| Field |")
  })

  it("shows warning banners for loosenings and an unloaded parent", () => {
    const md = render(
      [
        mig(
          { "/Doc/GrpHdr": { maxLength: 50, minOccurs: 0 } },
          { parent: { kind: "key", key: "EPC:2023" } }
        ),
      ],
      { kind: "key", key: "EPC:2023" }
    )
    expect(md).toContain(
      "> ⚠️ 2 field(s) are **looser** than the ISO standard."
    )
    expect(md).toContain("> ⚠️ Parent `EPC:2023` is not loaded")
  })

  it("counts a removed restriction as a loosening", () => {
    const md = render([mig({ "/Doc/GrpHdr": { maxLength: null } })])
    expect(md).toContain("| Max length | 35 | none | removed |")
    expect(md).toContain(
      "> ⚠️ 1 field(s) are **looser** than the ISO standard."
    )
  })

  it("states when a MIG makes no changes", () => {
    expect(render([mig({})])).toContain(
      "_This MIG makes no changes to the ISO message._"
    )
  })

  it("marks an override path missing from this message version as an orphan", () => {
    const md = render([mig({ "/Doc/Ghost": { minOccurs: 0 } })])
    expect(md).toContain("### Ghost")
    expect(md).toContain(
      "_Not present in this message version; ISO baseline unknown._"
    )
  })

  it("still lists an orphan path's own rules in full", () => {
    const md = render([
      mig({
        "/Doc/Ghost": {
          additionalConstraints: {
            R: { definition: "stale rule", expression: "x > 0" },
          },
        },
      }),
    ])
    expect(md).toContain("- **R** — stale rule")
    expect(md).toContain("  - Expression: `x > 0`")
  })
})

describe("migMarkdown provenance", () => {
  const BASE = mig(
    {
      "/Doc/GrpHdr": {
        maxLength: 30,
        additionalConstraints: { Inherited: { definition: "from base" } },
      },
    },
    { id: "base", name: "Base", version: "1" }
  )
  const LEAF = mig(
    { "/Doc/GrpHdr": { minOccurs: 0 } },
    { parent: { kind: "id", id: "base" } }
  )

  it("adds a From column naming the layer behind each row", () => {
    const md = render([BASE, LEAF])
    expect(md).toContain("| Field | ISO | This MIG | Change | From |")
    expect(md).toContain("| Min occurs | 1 | 0 | loosened | this MIG |")
    expect(md).toContain("| Max length | 35 | 30 | tightened | Base:1 |")
  })

  it("names the ancestor that contributed an inherited constraint", () => {
    expect(render([BASE, LEAF])).toContain(
      "- **Inherited** _(Base:1)_ — from base"
    )
  })

  it("leaves the table alone for a MIG with no parents", () => {
    const md = render([mig({ "/Doc/GrpHdr": { maxLength: 20 } })])
    expect(md).toContain("| Field | ISO | This MIG | Change |")
    expect(md).not.toContain("| From |")
  })
})

describe("buildMigMarkdown", () => {
  it("names the file and renders the effective diff end-to-end", () => {
    const m = mig({ "/Doc/GrpHdr": { maxLength: 20 } })
    const file = buildMigMarkdown(m, [m], MESSAGE)
    expect(file.filename).toBe("EPC-1.0.md")
    expect(file.content).toContain("# EPC 1.0")
    expect(file.content).toContain("| Max length | 35 | 20 | tightened |")
  })
})
