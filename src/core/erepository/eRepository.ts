import sax from "sax"
import { unzipToStream, zipEntrySize } from "@/core/utils/unzip"
import type { RepoCodeSet } from "@/core/mig/expression/codeListResolver"
import type {
  BusinessArea,
  ComplexType,
  Constraint,
  DataTypes,
  ERepository,
  MessageDefinition,
  MessageElement,
  MessageSet,
  SimpleType,
} from "@/core/types/types"

/**
 * A message element as the parser first sees it: an element (not an
 * attribute, not a choice) with no type facets. `type` and the facets are
 * copied from its data type once every type is known — see the resolution
 * pass at the end of `parseRepository`. Key order is the stored record's.
 */
function bareElement(
  head: Pick<
    MessageElement,
    | "id"
    | "name"
    | "xmlTag"
    | "definition"
    | "minOccurs"
    | "maxOccurs"
    | "typeId"
  >
): MessageElement {
  return {
    id: head.id,
    name: head.name,
    xmlTag: head.xmlTag,
    isAttribute: false,
    isChoice: false,
    definition: head.definition,
    minOccurs: head.minOccurs,
    maxOccurs: head.maxOccurs,
    typeId: head.typeId,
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
  }
}

/**
 * Parse an uploaded e-Repository file. `onProgress` is called after each chunk
 * with the fraction of the file consumed so far (0–1), or `null` when the total
 * isn't known (a ZIP64 archive).
 *
 * Rejects when the file yields no business areas: any well-formed XML gets
 * through the SAX pass, and an empty result stored as the repository would
 * replace a good one and strand every MIG that targets it.
 */
export async function parseRepository(
  file: File,
  onProgress?: (fraction: number | null) => void
): Promise<ERepository> {
  const parser = sax.parser(true) // strict mode — attribute names kept as-is

  const dataTypes: DataTypes = {} // xmi:id → DataType
  const businessAreas: BusinessArea[] = []
  const codeSets: RepoCodeSet[] = []
  // MessageSets reference member messages by xmi:id; resolved to identifiers
  // after parsing (once every message definition is known).
  const rawMessageSets: { name: string; definition: string; ids: string[] }[] =
    []
  const messageElementTypes: {
    messageElement: MessageElement
    typeId: string
  }[] = []
  let businessArea: BusinessArea | null = null
  let complexType: ComplexType | null = null
  let simpleType: SimpleType | null = null
  let codeSet: RepoCodeSet | null = null
  let messageElement: MessageElement | null = null
  let messageDefinition: MessageDefinition | null = null
  let exampleText: string | null = null
  const num = (v: string | undefined) => (v != null ? Number(v) : null)
  const int = (v: string | undefined) => (v != null ? parseInt(v, 10) : null)
  // XML normalises the line ends it reads literally, but not a carriage
  // return written as a character reference (`&#xD;`), which is how the
  // repository spells them. Done on the decoded value, not on the raw text,
  // so it holds for every spelling and wherever the chunks fall.
  const lineEnds = (v: string) =>
    v.includes("\r") ? v.replace(/\r\n?/g, "\n") : v

  parser.onopentag = (node: sax.Tag) => {
    if (node.name === "example") {
      exampleText = ""
      return
    }

    const attrs = node.attributes
    for (const key in attrs) attrs[key] = lineEnds(attrs[key])
    const xsiType = attrs["xsi:type"]

    if (node.name === "topLevelCatalogueEntry") {
      if (xsiType === "iso20022:BusinessArea") {
        if (attrs["registrationStatus"] !== "Obsolete") {
          businessArea = {
            name: attrs["name"],
            definition: attrs["definition"] ?? "",
            code: attrs["code"] ?? " ",
            messages: [],
          }
        }
      } else if (xsiType === "iso20022:MessageSet") {
        if (attrs["registrationStatus"] !== "Obsolete") {
          rawMessageSets.push({
            name: attrs["name"],
            definition: attrs["definition"] ?? "",
            // Space-separated list of member message-definition xmi:ids.
            ids: (attrs["messageDefinition"] ?? "")
              .split(/\s+/)
              .filter(Boolean),
          })
        }
      }
    } else if (node.name === "topLevelDictionaryEntry") {
      if (
        xsiType === "iso20022:MessageComponent" ||
        xsiType === "iso20022:ChoiceComponent"
      ) {
        complexType = {
          name: attrs["name"],
          definition: attrs["definition"] ?? "",
          isChoice: xsiType === "iso20022:ChoiceComponent",
          elements: [],
          constraints: [],
        }
        dataTypes[attrs["xmi:id"]] = complexType
      } else if (xsiType === "iso20022:BusinessComponent") {
        // skip
      } else {
        simpleType = {
          name: attrs["name"],
          definition: attrs["definition"] ?? "",
          baseType: xsiType?.replace(/^iso20022:/, "") ?? null,
          minInclusive: num(attrs["minInclusive"]),
          maxInclusive: num(attrs["maxInclusive"]),
          length: int(attrs["length"]),
          minLength: int(attrs["minLength"]),
          maxLength: int(attrs["maxLength"]),
          totalDigits: int(attrs["totalDigits"]),
          fractionDigits: int(attrs["fractionDigits"]),
          pattern: attrs["pattern"] ?? null,
          baseValue: attrs["baseValue"] ?? null,
          codes: [],
          constraints: [],
          examples: [],
          currencyIdentifierSet: attrs["currencyIdentifierSet"] ?? null,
        }
        dataTypes[attrs["xmi:id"]] = simpleType
        // CodeSets are also captured separately (with name/trace and code names,
        // which the SimpleType/Code model drops) for the WithInList resolver.
        if (xsiType === "iso20022:CodeSet") {
          codeSet = {
            id: attrs["xmi:id"],
            name: attrs["name"],
            trace: attrs["trace"],
            codes: [],
          }
          codeSets.push(codeSet)
        }
      }
    }

    if (node.name === "messageElement") {
      if (complexType) {
        const typeId =
          attrs["complexType"] ?? attrs["type"] ?? attrs["simpleType"]
        messageElement = bareElement({
          id: attrs["xmi:id"],
          name: attrs["name"],
          xmlTag: attrs["xmlTag"],
          definition: attrs["definition"] ?? "",
          minOccurs: int(attrs["minOccurs"]) ?? 1,
          maxOccurs: int(attrs["maxOccurs"]),
          typeId,
        })
        messageElementTypes.push({ messageElement, typeId })
        complexType.elements.push(messageElement)
      }
    } else if (node.name === "messageDefinition") {
      // A definition we skip (Obsolete, or in an Obsolete area) must not leave
      // the previous one current: its blocks and rules would land there.
      complexType = null
      messageElement = null
      if (businessArea && attrs["registrationStatus"] !== "Obsolete") {
        complexType = {
          name: attrs["name"],
          definition: "",
          isChoice: false,
          elements: [],
          constraints: [],
        }
        dataTypes[attrs["xmi:id"]] = complexType
        messageElement = bareElement({
          id: attrs["xmi:id"],
          name: attrs["name"],
          xmlTag: attrs["xmlTag"],
          definition: attrs["definition"] ?? "",
          minOccurs: 1,
          maxOccurs: 1,
          typeId: attrs["xmi:id"],
        })
        messageElementTypes.push({ messageElement, typeId: attrs["xmi:id"] })
        messageDefinition = {
          name: attrs["name"],
          identifier: "",
          shortCode: "",
          rootElement: messageElement,
        }
        businessArea.messages.push(messageDefinition)
      }
    } else if (node.name === "messageBuildingBlock") {
      if (complexType) {
        const typeId =
          attrs["complexType"] ?? attrs["type"] ?? attrs["simpleType"]
        messageElement = bareElement({
          id: attrs["xmi:id"],
          name: attrs["name"],
          xmlTag: attrs["xmlTag"] ?? "",
          definition: attrs["definition"] ?? "",
          minOccurs: int(attrs["minOccurs"]) ?? 1,
          maxOccurs: int(attrs["maxOccurs"]),
          typeId,
        })
        messageElementTypes.push({ messageElement, typeId })
        complexType.elements.push(messageElement)
      }
    } else if (node.name === "messageDefinitionIdentifier") {
      if (messageDefinition) {
        const { businessArea, messageFunctionality, flavour, version } = attrs
        messageDefinition.identifier =
          businessArea +
          "." +
          messageFunctionality +
          "." +
          flavour +
          "." +
          version
        messageDefinition.shortCode = businessArea + "." + messageFunctionality
      }
    } else if (node.name === "code") {
      if (simpleType && attrs["codeName"]) {
        simpleType.codes.push({
          codeName: attrs["codeName"],
          definition: attrs["definition"],
        })
      }
      // A validation-rule CodeSet's codes carry only `name` (no `codeName`); the
      // wire value is resolved via `trace` later, so capture them regardless.
      if (codeSet && attrs["name"]) {
        codeSet.codes.push({
          name: attrs["name"],
          codeName: attrs["codeName"],
        })
      }
    } else if (node.name === "constraint") {
      const constraint: Constraint = {
        name: attrs["name"],
        definition: attrs["definition"],
      }
      // The raw ISO RuleDefinition XML (SAX has already entity-decoded it); the
      // DSL form is derived later in `enrichMessageDsl`.
      if (attrs["expression"]) constraint.isoExpression = attrs["expression"]
      if (messageElement) {
        messageElement.constraints.push(constraint)
      } else if (simpleType) {
        simpleType.constraints.push(constraint)
      } else if (complexType) {
        complexType.constraints.push(constraint)
      }
    }
  }

  parser.ontext = (text) => {
    if (exampleText !== null) exampleText += text
  }

  parser.onclosetag = (name) => {
    if (name === "example") {
      const value = exampleText === null ? "" : lineEnds(exampleText).trim()
      if (value) {
        if (messageElement) {
          messageElement.examples.push(value)
        } else if (simpleType) {
          simpleType.examples.push(value)
        }
      }
      exampleText = null
    } else if (name === "topLevelDictionaryEntry") {
      complexType = null
      simpleType = null
      codeSet = null
    } else if (name === "messageDefinition") {
      messageDefinition = null
      complexType = null
      messageElement = null
    } else if (name === "messageElement" || name === "messageBuildingBlock") {
      messageElement = null
    } else if (name === "topLevelCatalogueEntry" && businessArea) {
      businessAreas.push(businessArea)
      businessArea = null
    }
  }

  // Progress is measured in bytes of XML consumed: the file's own size, or for
  // a zip the uncompressed size its central directory records.
  const isZip = file.name.toLowerCase().endsWith(".zip")
  const totalBytes = isZip ? await zipEntrySize(file) : file.size
  let readBytes = 0
  const stream = isZip ? unzipToStream(file) : file.stream()
  const reader = stream.getReader()
  const decoder = new TextDecoder("utf-8")
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    readBytes += value.byteLength
    onProgress?.(totalBytes ? Math.min(readBytes / totalBytes, 1) : null)
    parser.write(decoder.decode(value, { stream: true }))
  }
  parser.close()

  for (const ba of businessAreas) {
    ba.messages.sort((a, b) => a.identifier.localeCompare(b.identifier))
  }
  for (const { messageElement, typeId } of messageElementTypes) {
    const type: DataTypes[string] | undefined = dataTypes[typeId]
    // A reference to a type the file doesn't define — or to none at all, or
    // to a BusinessComponent, which isn't kept — leaves the element as it was
    // built: untyped, a leaf with no facets. One bad reference shouldn't cost
    // the whole upload.
    if (!type) continue
    const complexType = type as ComplexType
    const simpleType = type as SimpleType
    messageElement.type = type.name
    if ("isChoice" in type) {
      messageElement.isChoice = complexType.isChoice
    }
    if (type.constraints) {
      messageElement.constraints.push(...type.constraints)
    }
    if (complexType.elements) {
      messageElement.elements.push(...(type as ComplexType).elements)
    }
    if ("examples" in type) {
      messageElement.baseType = simpleType.baseType
      messageElement.minInclusive = simpleType.minInclusive
      messageElement.maxInclusive = simpleType.maxInclusive
      messageElement.totalDigits = simpleType.totalDigits
      messageElement.fractionDigits = simpleType.fractionDigits
      messageElement.length = simpleType.length
      messageElement.minLength = simpleType.minLength
      messageElement.maxLength = simpleType.maxLength
      messageElement.pattern = simpleType.pattern
      messageElement.baseValue = simpleType.baseValue
      messageElement.codes.push(...simpleType.codes)
      messageElement.examples.push(...simpleType.examples)
      if (simpleType.currencyIdentifierSet) {
        const ccyData = dataTypes[simpleType.currencyIdentifierSet]
        // The currency set is itself a SimpleType (a CodeSet like
        // ActiveCurrencyCode, typically pattern-based); surface its facets on
        // the synthetic Currency attribute so pattern/codes show in details.
        const ccyType =
          ccyData && "examples" in ccyData ? (ccyData as SimpleType) : null
        messageElement.elements.push({
          ...bareElement({
            id: messageElement.id + "/Ccy",
            name: "Currency",
            xmlTag: "Ccy",
            definition: "",
            minOccurs: 1,
            maxOccurs: 1,
            typeId: simpleType.currencyIdentifierSet,
          }),
          isAttribute: true,
          type: ccyData?.name ?? "",
          baseType: ccyType?.baseType ?? null,
          minInclusive: ccyType?.minInclusive ?? null,
          maxInclusive: ccyType?.maxInclusive ?? null,
          totalDigits: ccyType?.totalDigits ?? null,
          fractionDigits: ccyType?.fractionDigits ?? null,
          length: ccyType?.length ?? null,
          minLength: ccyType?.minLength ?? null,
          maxLength: ccyType?.maxLength ?? null,
          pattern: ccyType?.pattern ?? null,
          baseValue: ccyType?.baseValue ?? null,
          codes: ccyType ? [...ccyType.codes] : [],
          examples: ccyType ? [...ccyType.examples] : [],
        })
      }
    }
  }

  // Resolve each MessageSet's member xmi:ids to message identifiers (a message
  // definition's xmi:id is its root element's id). Refs to messages we didn't
  // keep (obsolete/unparsed) drop out; empty sets are omitted.
  const identifierByXmiId = new Map<string, string>()
  for (const ba of businessAreas)
    for (const m of ba.messages)
      identifierByXmiId.set(m.rootElement.id, m.identifier)

  const messageSets: MessageSet[] = rawMessageSets
    .map((s) => ({
      name: s.name,
      definition: s.definition,
      messageIdentifiers: s.ids
        .map((id) => identifierByXmiId.get(id))
        .filter((id): id is string => id !== undefined),
    }))
    .filter((s) => s.messageIdentifiers.length > 0)
    .sort((a, b) => a.name.localeCompare(b.name))

  if (businessAreas.length === 0) {
    throw new Error(
      "The file holds no ISO 20022 business areas — it doesn't look like an e-Repository."
    )
  }

  return { businessAreas, codeSets, messageSets }
}
