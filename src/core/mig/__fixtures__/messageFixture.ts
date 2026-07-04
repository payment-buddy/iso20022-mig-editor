// Shared test-fixture builders for message elements/definitions. Test-only —
// lives in __fixtures__ so it never ships and is obviously not production code.

import type {
  Constraint,
  MessageDefinition,
  MessageElement,
} from "@/core/types/types"

/** A bare element with sensible ISO-ish defaults, overridable per test. */
export function el(
  xmlTag: string,
  overrides: Partial<MessageElement> = {},
  children: MessageElement[] = []
): MessageElement {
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
    ...overrides,
  }
}

export function constraint(
  name: string,
  overrides: Partial<Constraint> = {}
): Constraint {
  return { name, definition: `${name} definition`, ...overrides }
}

export function messageOf(
  root: MessageElement,
  identifier = "pacs.008.001.08"
): MessageDefinition {
  return {
    name: identifier,
    identifier,
    shortCode: identifier.split(".").slice(0, 2).join("."),
    rootElement: root,
  }
}
