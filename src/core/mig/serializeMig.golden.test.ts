// Golden-corpus guardrail (REFACTORING_PLAN.md Stage 0).
//
// The checked-in `__fixtures__/*.golden.yaml` files are the canonical
// serialized form of representative MIGs covering every override feature:
// tri-state nulls, exclusions, annotations (declared-name ordering, null
// values), additional constraints, constraint overlays, orphan paths, and
// schema ordering. Any refactor that changes a byte of this output breaks the
// diff-stability contract (docs/MIG_FORMAT.md) and must be caught here — the
// snapshots are only ever regenerated for an *intentional*, reviewed format
// change (`npx vitest --run -u`).

import { describe, expect, it } from "vitest"
import { parse } from "yaml"
import { buildPathOrder, serializeMig, serializeMigs } from "./serializeMig"
import { validateMigImport } from "./validateMigImport"
import type {
  MessageElement,
  MessageImplementationGuide,
} from "@/core/types/types"

function el(xmlTag: string, children: MessageElement[] = []): MessageElement {
  return {
    id: xmlTag,
    name: xmlTag,
    xmlTag,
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
    elements: children,
  }
}

// A miniature pacs.008-shaped schema — enough structure to exercise
// document-order sorting (parents before children, orphans last).
const ROOT = el("Document", [
  el("FIToFICstmrCdtTrf", [
    el("GrpHdr", [el("MsgId"), el("CreDtTm")]),
    el("CdtTrfTxInf", [
      el("ChrgBr"),
      el("IntrBkSttlmAmt"),
      el("RmtInf", [el("Ustrd")]),
    ]),
  ]),
])

// Overrides deliberately listed in non-schema order; the serializer must
// emit them in document order with the orphan path last.
const RICH: MessageImplementationGuide = {
  name: "BankX-SCTInst",
  version: "1.0",
  messageIdentifier: "pacs.008.001.08",
  parentMIG: "EPC-SCTInst:2023",
  description: "Bank X community profile.\nTightens EPC rules.",
  elementAnnotationNames: ["Status"],
  constraintAnnotationNames: ["Severity"],
  elementOverrides: {
    "/Not/In/Schema": { definition: "orphan override, sorts last" },
    "/Document/FIToFICstmrCdtTrf/CdtTrfTxInf/RmtInf/Ustrd": {
      definition: "Unstructured remittance information,\nlimited for STP.",
      minLength: null,
      maxLength: 140,
      examples: ["INVOICE 1234", "RFB/2024-01"],
      additionalConstraints: {
        // Keys out of alphabetical order on purpose (serializer sorts).
        NoMandateReference: {
          definition: "Must not carry a mandate reference.",
          expression: "not(matches(Ustrd, 'MANDATE'))",
          annotations: { Severity: "error", Note: null },
        },
        ARule: { definition: "Disabled own rule.", enabled: false },
      },
      constraintOverrides: {
        SomeIsoRule: {
          definition: null,
          expression: "count(Ustrd) <= 1",
          disabled: true,
          annotations: { Severity: null },
        },
        AnotherIsoRule: { disabled: false },
      },
    },
    "/Document/FIToFICstmrCdtTrf/GrpHdr/CreDtTm": { maxOccurs: 0 },
    "/Document/FIToFICstmrCdtTrf/GrpHdr/MsgId": {
      pattern: "[A-Z0-9]{1,35}",
      // "Extra" is not a declared name — sorts after "Status".
      annotations: { Extra: "x", Status: "required" },
    },
    "/Document/FIToFICstmrCdtTrf/CdtTrfTxInf/ChrgBr": { allowedValues: null },
    "/Document/FIToFICstmrCdtTrf/CdtTrfTxInf/IntrBkSttlmAmt": {
      minOccurs: 1,
      minInclusive: 0.01,
      totalDigits: 18,
      fractionDigits: 5,
      allowedValues: ["EUR", "SEK"],
    },
  },
}

const MINIMAL: MessageImplementationGuide = {
  name: "Minimal",
  version: "2.0-DRAFT",
  messageIdentifier: "pacs.008.001.08",
  elementOverrides: {},
}

describe("golden corpus — canonical YAML is byte-stable", () => {
  const pathOrder = buildPathOrder(ROOT)

  it("rich MIG, schema-ordered", async () => {
    await expect(serializeMig(RICH, pathOrder)).toMatchFileSnapshot(
      "__fixtures__/rich.golden.yaml"
    )
  })

  it("rich MIG without a path index falls back to alphabetical order", async () => {
    await expect(serializeMig(RICH)).toMatchFileSnapshot(
      "__fixtures__/rich-alphabetical.golden.yaml"
    )
  })

  it("bulk backup array form", async () => {
    await expect(serializeMigs([RICH, MINIMAL])).toMatchFileSnapshot(
      "__fixtures__/backup.golden.yaml"
    )
  })

  it("import validation → re-serialize round-trips byte-identically", () => {
    const first = serializeMig(RICH, pathOrder)
    const imported = validateMigImport(parse(first))
    expect(imported.ok).toBe(true)
    if (imported.ok) expect(serializeMig(imported.mig, pathOrder)).toBe(first)
  })

  it("parse → re-serialize round-trips byte-identically", () => {
    const first = serializeMig(RICH, pathOrder)
    const reparsed = parse(first) as MessageImplementationGuide & {
      formatVersion?: number
    }
    delete reparsed.formatVersion
    expect(serializeMig(reparsed, pathOrder)).toBe(first)

    const bulk = serializeMigs([RICH, MINIMAL])
    const reparsedBulk = parse(bulk) as (MessageImplementationGuide & {
      formatVersion?: number
    })[]
    for (const m of reparsedBulk) delete m.formatVersion
    expect(serializeMigs(reparsedBulk)).toBe(bulk)
  })
})
