// Export a MIG as a styled Excel workbook (`.xlsx`). The whole ISO message tree
// is flattened in document order: one row per element (structure + ISO type),
// then one row per rule (ISO constraints — with any MIG expression/definition
// overlay or disable applied — the MIG's multiplicity/type overrides, and added
// constraints) with its provenance. A disabled rule is marked "(disabled)" in
// the Rule column. Pure.
//
// Rows are tinted by constraint provenance, matching the merge/compare diff
// colors: a rule this MIG sets itself is light green (like an "added" field) and
// a rule inherited from an ancestor MIG is light blue (like a "changed" field).
// Removed things are light gray with muted text: a disabled rule and an element
// excluded by the MIG (effective `maxOccurs: 0`, on it or an ancestor). ISO
// rows left untouched by the MIG are uncolored.
//
// An element row always states the ISO multiplicity and type; when the chain
// overrides one to something else, that cell is superseded by the "Multiplicity"
// / "Type" rule row beneath it, and is muted and struck through so the column
// doesn't read as the value in force.
//
// Layout — common columns describe the element and are blank on rule rows
// (`Path` is an indented multiline name tree, root skipped; `Annotations` holds
// the element's own annotations as multiline `key: value`):
//   Level | Choice | Name | XML tag | Path | Multiplicity | Type | Annotations
// rule columns are blank on the element row:
//   Provenance | Rule | Definition | <one column per constraint annotation>
//
// The workbook opens on an "About" sheet: which MIG each tab holds (version,
// message, the chain it inherits from), when it was exported, and a legend of
// the tints above — so a forwarded or printed file explains itself.
//
// Provenance: "ISO" (rule from the message definition) or a MIG name — this MIG's
// own name when it set the rule, or an ancestor's when inherited. Computed from
// the effective parent chain (ancestor→leaf, leaf = this MIG).

import { resolveParentChain } from "./effectiveMig"
import { getMigKey } from "./migKey"
import {
  projectMig,
  type Layer,
  type MigNode,
  type Projected,
  type ProjectedConstraint,
} from "./projectMig"
import { shortCodeForIdentifier } from "@/core/erepository/messageIdentifier"
import {
  FIELDS,
  TYPE_FACET_KEYS,
  type FieldKey,
  type FieldValue,
} from "@/core/model/fields"
import {
  writeXlsxWorkbook,
  xlsxSheetNames,
  type XlsxCellStyle,
  type XlsxColumn,
  type XlsxRow,
  type XlsxSheet,
} from "@/core/utils/xlsx"
import type {
  MessageDefinition,
  MessageElement,
  MessageImplementationGuide,
} from "@/core/types/types"

// Provenance of a row, driving both the Provenance column and its background tint.
//   element   — an element row that the MIG does not exclude (uncolored)
//   excluded  — an element the MIG removes (effective maxOccurs 0), one
//               beneath it, or a rule on either: gray + muted
//   iso       — an ISO rule the MIG leaves untouched (uncolored)
//   own       — a rule this MIG sets / overlays: light green ("added")
//   inherited — a rule inherited from an ancestor MIG: light blue ("changed")
//   disabled  — a rule the MIG disables / removes: gray + muted ("removed")
export type RowKind =
  "element" | "excluded" | "iso" | "own" | "inherited" | "disabled"

export interface ExportRow {
  kind: RowKind
  cells: string[]
  /**
   * Headers of the element-row cells whose ISO value an override replaces (the
   * value in force is on the rule row beneath). Absent when there are none.
   */
  superseded?: string[]
}

// Light tints mirroring the merge/compare diff colors (added → green,
// changed → blue). Removed things (disabled rules, excluded elements) are gray.
// `null` = no fill.
const REMOVED_FILL = "E5E7EB" // gray — disabled rule / excluded element
const FILL_FOR_KIND: Record<RowKind, string | null> = {
  element: null,
  iso: null,
  own: "D1FAE5", // green — this MIG adds/sets the rule
  inherited: "DBEAFE", // blue — inherited from an ancestor MIG
  disabled: REMOVED_FILL,
  excluded: REMOVED_FILL,
}

// Muted gray text for "removed" rows, echoing the UI's muted-foreground.
const MUTED_TEXT = "6B7280"
const FONT_COLOR_FOR_KIND: Record<RowKind, string | null> = {
  element: null,
  iso: null,
  own: null,
  inherited: null,
  disabled: MUTED_TEXT,
  excluded: MUTED_TEXT,
}

export const fillForKind = (kind: RowKind): string | null => FILL_FOR_KIND[kind]

export const fontColorForKind = (kind: RowKind): string | null =>
  FONT_COLOR_FOR_KIND[kind]

/** A superseded ISO cell: muted *and* struck through — never colour alone. */
export const SUPERSEDED_STYLE: XlsxCellStyle = {
  fontColor: MUTED_TEXT,
  strike: true,
}

// Common (element) columns. The "Annotations" column holds the element's own
// annotations as multiline `key: value`; it is appended only when the MIG
// configures element annotation names (see `buildMigExportRows`). Rule columns
// describe one constraint/override.
const COMMON_COLUMNS = [
  "Level",
  "Choice",
  "Name",
  "XML tag",
  "Path",
  "Multiplicity",
  "Type",
]
const ANNOTATIONS_COLUMN = "Annotations"
const MULTIPLICITY_KEYS: readonly FieldKey[] = ["minOccurs", "maxOccurs"]
const RULE_COLUMNS = ["Provenance", "Rule", "Definition"]

// Excel column widths (character units) by header; constraint-annotation columns
// (and any unlisted header) fall back to the default.
const COLUMN_WIDTHS: Record<string, number> = {
  Level: 6,
  Choice: 7,
  Name: 30,
  "XML tag": 17.5,
  Path: 33,
  Multiplicity: 11.5,
  Type: 22,
  Annotations: 30,
  Provenance: 9,
  Rule: 27,
  Definition: 46,
}
const DEFAULT_WIDTH = 20

/**
 * Reads one field of an element: its ISO baseline for the element row, or the
 * value in force for a rule row. Both come from the field registry — its
 * baseline, and the projection built on it — so an explicit `null` reads as
 * "no restriction" here exactly as it does everywhere else.
 */
type FacetOf = (key: FieldKey) => FieldValue

const isoFacetOf =
  (el: MessageElement): FacetOf =>
  (key) =>
    FIELDS[key].isoBaseline(el)

/** A field the projection doesn't carry (not applicable, untouched) is at ISO. */
const effectiveFacetOf =
  (node: MigNode): FacetOf =>
  (key) => {
    const projected = node.fields[key]
    return projected
      ? projected.effective
      : FIELDS[key].isoBaseline(node.element)
  }

/** `1..35`, `..35`, or `4` when both bounds are the same number. */
function rangeString(min: FieldValue, max: FieldValue): string | null {
  if (min === null && max === null) return null
  return min === max ? String(min) : `${min ?? ""}..${max ?? ""}`
}

/**
 * The facets to bracket, e.g. `1..35`, `EUR|USD`, `[A-Z]+`, `18.4`. A code list
 * or a pattern says it all; digits and a value range are separate limits, so a
 * number that has both yields both: `18.2` and `0.01..99999`.
 */
function facetStrings(facet: FacetOf): string[] {
  const codes = facet("allowedValues") as string[] | null
  if (codes && codes.length > 0) return [codes.join("|")]
  const pattern = facet("pattern")
  if (pattern) return [String(pattern)]
  const totalDigits = facet("totalDigits")
  const fractionDigits = facet("fractionDigits")
  return [
    totalDigits !== null || fractionDigits !== null
      ? `${totalDigits ?? ""}.${fractionDigits ?? ""}`
      : null,
    rangeString(facet("minLength"), facet("maxLength")),
    rangeString(facet("minInclusive"), facet("maxInclusive")),
  ].filter((part) => part !== null)
}

/**
 * ISO data type with simple constraints, e.g. `Text[1..35]` — one bracket per
 * limit, `Amount[18.2] [0.01..99999]`. Blank for complex elements.
 */
function typeString(el: MessageElement, facet: FacetOf): string {
  // Complex type — no simple data type. Attributes don't make one: an amount
  // is still a simple type under its synthetic `Ccy` attribute child.
  if (el.elements.some((child) => !child.isAttribute)) return ""
  const base = (el.baseType ?? el.type ?? "").replace(/^ISO/, "")
  const brackets = facetStrings(facet).map((part) => `[${part}]`)
  return base + brackets.join(" ")
}

/** An element's annotations in force, as multiline `key: value` (one per line). */
function annotationsCell(node: MigNode): string {
  return Object.entries(node.annotations)
    .filter(([, p]) => p.effective != null)
    .map(([name, p]) => `${name}: ${p.effective}`)
    .join("\n")
}

/** `[1..*]`: no minimum reads as 0, no maximum as unbounded (MIG_FORMAT.md §5). */
const multiplicity = (min: FieldValue, max: FieldValue) =>
  `[${min ?? 0}..${max ?? "*"}]`

/**
 * The MIG's name for the Provenance column, with its message identifier and/or short
 * code stripped out if they're embedded in the name (e.g. "pacs.008.001.08 EPC"
 * → "EPC"). The full identifier is removed before the short code (which is its
 * prefix). Falls back to the raw name if stripping would leave it empty.
 */
function migSourceName(mig: MessageImplementationGuide): string {
  const id = mig.messageIdentifier
  let name = mig.name
  if (id) name = name.split(id).join("")
  const short = shortCodeForIdentifier(id)
  if (short) name = name.split(short).join("")
  const cleaned = name
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s\-_:|.]+|[\s\-_:|.]+$/g, "")
    .trim()
  return cleaned || mig.name
}

/**
 * The element's name path as an indented multiline tree — one ancestor *name*
 * (not tag) per line, indented with `+`×depth, the root element skipped. E.g.
 * `+GroupHeader\n++ControlSum`. Blank for the root.
 */
function namePath(names: string[]): string {
  return names
    .slice(1)
    .map((name, i) => "+".repeat(i + 1) + name)
    .join("\n")
}

export function buildMigExportRows(
  mig: MessageImplementationGuide,
  allMigs: MessageImplementationGuide[],
  message: MessageDefinition
): { columns: string[]; rows: ExportRow[] } {
  const { chain } = resolveParentChain(mig, allMigs)
  const projection = projectMig(message, chain)
  const annotationNames = projection.constraintAnnotationNames
  // Only carry the element "Annotations" column when the MIG configures element
  // annotation names; otherwise there is nothing for it to hold.
  const includeAnnotations = projection.elementAnnotationNames.length > 0
  const commonColumns = includeAnnotations
    ? [...COMMON_COLUMNS, ANNOTATIONS_COLUMN]
    : COMMON_COLUMNS
  const columns = [...commonColumns, ...RULE_COLUMNS, ...annotationNames]
  const { leafDepth } = projection

  // The most-descendant layer that touched any of the given projected facets,
  // with its provenance: "own" when that layer is this MIG (the leaf),
  // "inherited" when it's an ancestor. From the projection's blame stacks —
  // no chain re-walk.
  const provenanceOf = (
    ...projecteds: (
      Projected<FieldValue> | Projected<string> | Projected<boolean> | undefined
    )[]
  ): { name: string; kind: "own" | "inherited" } => {
    let deepest: Layer | null = null
    for (const p of projecteds) {
      for (const t of p?.stack ?? []) {
        if (!deepest || t.layer.depth > deepest.depth) deepest = t.layer
      }
    }
    if (!deepest) return { name: migSourceName(mig), kind: "own" }
    return {
      name: migSourceName(chain[deepest.depth - 1]),
      kind: deepest.depth === leafDepth ? "own" : "inherited",
    }
  }

  /** Whether any layer of the chain set (or removed) one of these fields. */
  const touched = (node: MigNode, keys: readonly FieldKey[]) =>
    keys.some((key) => (node.fields[key]?.stack.length ?? 0) > 0)

  const rows: ExportRow[] = []
  const blankCommon = commonColumns.map(() => "")
  const blankAnnotations = annotationNames.map(() => "")

  const annotationCells = (pc: ProjectedConstraint): string[] =>
    annotationNames.map((name) => pc.annotations[name]?.effective ?? "")

  const ruleRow = (
    kind: RowKind,
    source: string,
    rule: string,
    definition: string,
    annotations: string[]
  ): ExportRow => ({
    kind,
    cells: [...blankCommon, source, rule, definition, ...annotations],
  })

  // A disabled rule is marked in the Rule column.
  const ruleName = (name: string, disabled: boolean) =>
    disabled ? `${name} (disabled)` : name

  // The Choice column: a choice element is the branch point; each of its direct
  // children is one mutually-exclusive option under it.
  const choiceCell = (el: MessageElement, parentIsChoice: boolean) =>
    el.isChoice ? "Choice" : parentIsChoice ? "Option" : ""

  const walk = (
    node: MigNode,
    level: number,
    names: string[],
    parentIsChoice: boolean
  ) => {
    const el = node.element
    const iso = isoFacetOf(el)
    // In its own right or under an excluded ancestor — the projection carries
    // exclusion down the subtree, as the tree does.
    const excluded = node.excluded.effective
    // A rule on an excluded element is moot, so its row goes gray with the
    // element's — unless it is `live`.
    const pushRule = (row: ExportRow, live = false) =>
      rows.push(excluded && !live ? { ...row, kind: "excluded" } : row)

    // What the chain leaves in force, read from the projection — so a removed
    // limit (`null`) prints as removed, not as the ISO value it replaced.
    const effective = effectiveFacetOf(node)
    const isoMultiplicity = multiplicity(iso("minOccurs"), iso("maxOccurs"))
    const isoType = typeString(el, iso)
    const effectiveMultiplicity = multiplicity(
      effective("minOccurs"),
      effective("maxOccurs")
    )
    const effectiveType = typeString(el, effective)

    // An ISO cell is superseded only when the override really changes what it
    // says — one that restates the ISO value leaves the cell true.
    const superseded = [
      ...(touched(node, MULTIPLICITY_KEYS) &&
      effectiveMultiplicity !== isoMultiplicity
        ? ["Multiplicity"]
        : []),
      ...(touched(node, TYPE_FACET_KEYS) && effectiveType !== isoType
        ? ["Type"]
        : []),
    ]

    rows.push({
      kind: excluded ? "excluded" : "element",
      cells: [
        String(level),
        choiceCell(el, parentIsChoice),
        el.name,
        el.xmlTag,
        namePath(names),
        isoMultiplicity,
        isoType,
        ...(includeAnnotations ? [annotationsCell(node)] : []),
        ...RULE_COLUMNS.map(() => ""),
        ...blankAnnotations,
      ],
      ...(superseded.length > 0 ? { superseded } : {}),
    })

    // ISO-defined constraints, with any MIG overlay (expression/definition/
    // disable) applied. Provenance stays "ISO" until this MIG (or an ancestor)
    // overlays the rule — the layer named is the deepest one that touched it.
    for (const pc of node.constraints.filter((c) => c.origin === "standard")) {
      const facets = [pc.definition, pc.expression, pc.disabled]
      const overlaid =
        facets.some((p) => p.stack.length > 0) ||
        Object.values(pc.annotations).some((p) => p.stack.length > 0)
      const disabled = pc.disabled.effective === true
      if (overlaid) {
        const prov = provenanceOf(...facets, ...Object.values(pc.annotations))
        pushRule(
          ruleRow(
            disabled ? "disabled" : prov.kind,
            prov.name,
            ruleName(pc.name, disabled),
            pc.definition.effective ?? "",
            annotationCells(pc)
          )
        )
      } else {
        pushRule(
          ruleRow(
            "iso",
            "ISO",
            ruleName(pc.name, disabled),
            pc.definition.effective ?? "",
            annotationCells(pc)
          )
        )
      }
    }

    // Multiplicity override.
    if (touched(node, MULTIPLICITY_KEYS)) {
      const prov = provenanceOf(node.fields.minOccurs, node.fields.maxOccurs)
      pushRule(
        ruleRow(
          prov.kind,
          prov.name,
          "Multiplicity",
          effectiveMultiplicity,
          blankAnnotations
        ),
        // The override that excludes the element is the one live statement
        // about it, so it keeps its provenance tint.
        !node.excluded.viaAncestor
      )
    }

    // Type override (any simple-type facet).
    if (touched(node, TYPE_FACET_KEYS)) {
      const prov = provenanceOf(...TYPE_FACET_KEYS.map((k) => node.fields[k]))
      pushRule(
        ruleRow(prov.kind, prov.name, "Type", effectiveType, blankAnnotations)
      )
    }

    // Added constraints (this MIG's plus inherited), overlay applied. The
    // provenance names the layer whose declaration is in force.
    for (const pc of node.constraints.filter(
      (c) => c.origin === "additional"
    )) {
      const declaredBy = pc.declaredBy!
      const disabled = pc.disabled.effective === true
      pushRule(
        ruleRow(
          disabled
            ? "disabled"
            : declaredBy.depth === leafDepth
              ? "own"
              : "inherited",
          migSourceName(chain[declaredBy.depth - 1]),
          ruleName(pc.name, disabled),
          pc.definition.effective ?? "",
          annotationCells(pc)
        )
      )
    }

    for (const child of node.children) {
      walk(
        child,
        level + 1,
        [...names, child.element.name],
        el.isChoice === true
      )
    }
  }

  walk(projection.root, 0, [message.rootElement.name], false)
  return { columns, rows }
}

/** Excel column widths for the export, by header (unlisted → default). */
function exportColumns(columns: string[]): XlsxColumn[] {
  return columns.map((title) => ({
    title,
    width: COLUMN_WIDTHS[title] ?? DEFAULT_WIDTH,
  }))
}

/**
 * One MIG's worksheet: the message tree annotated with its rules, rows tinted by
 * constraint provenance. `name` defaults to the message identifier (e.g.
 * `pacs.008.001.08`); a multi-MIG workbook overrides it per sheet so the tabs
 * stay distinct.
 */
export function migXlsxSheet(
  mig: MessageImplementationGuide,
  allMigs: MessageImplementationGuide[],
  message: MessageDefinition,
  name: string = message.identifier
): XlsxSheet {
  const { columns, rows } = buildMigExportRows(mig, allMigs, message)
  const level = columns.indexOf("Level")
  return {
    name,
    columns: exportColumns(columns),
    rows: rows.map((r) => ({
      // Level goes out as a number so it sorts and filters as one; a rule row
      // has none.
      cells: r.cells.map((cell, i) =>
        i === level && cell !== "" ? Number(cell) : cell
      ),
      fill: fillForKind(r.kind),
      fontColor: fontColorForKind(r.kind),
      ...(r.superseded
        ? {
            cellStyles: Object.fromEntries(
              r.superseded.map((header) => [
                columns.indexOf(header),
                SUPERSEDED_STYLE,
              ])
            ),
          }
        : {}),
    })),
  }
}

export interface MigXlsxOptions {
  /**
   * When the export was made, for the About sheet. Passed in so this module
   * stays pure; omitted → the sheet carries no date.
   */
  exportedAt?: Date
}

const ABOUT_SHEET = "About"
const BOLD: XlsxCellStyle = { bold: true }

/** A row of headings: every cell bold. */
const headingRow = (...cells: string[]): XlsxRow => ({
  cells,
  cellStyles: Object.fromEntries(cells.map((_, i) => [i, BOLD])),
})

/** Local calendar date, `YYYY-MM-DD`. */
const dateString = (d: Date) =>
  [d.getFullYear(), d.getMonth() + 1, d.getDate()]
    .map((n) => String(n).padStart(2, "0"))
    .join("-")

/** The MIGs a MIG inherits from, ancestor-first, by `name:version`. */
function inheritsFrom(
  mig: MessageImplementationGuide,
  allMigs: MessageImplementationGuide[]
): string {
  const { chain, missingParent } = resolveParentChain(mig, allMigs)
  const ancestors = chain.slice(0, -1).map(getMigKey)
  if (missingParent) ancestors.unshift("(parent not found)")
  return ancestors.length > 0 ? ancestors.join(" → ") : "—"
}

/** What each tint means, shown on a row styled exactly as the data rows are. */
const LEGEND: { kind: RowKind; label: string; meaning: string }[] = [
  {
    kind: "iso",
    label: "ISO",
    meaning: "An element, or an ISO rule the MIG leaves untouched.",
  },
  {
    kind: "own",
    label: "Own",
    meaning: "A rule or override set by the sheet's own MIG.",
  },
  {
    kind: "inherited",
    label: "Inherited",
    meaning:
      "A rule or override inherited from an ancestor MIG, named in Provenance.",
  },
  {
    kind: "disabled",
    label: "Removed",
    meaning:
      "A disabled rule, or an element excluded from the message (maximum 0 occurrences) with its rules and everything beneath it.",
  },
]

/**
 * The workbook's cover: one line per MIG sheet, the export date, and the legend.
 * `sheetNames` are the tabs as the workbook spells them.
 */
function aboutSheet(
  entries: { mig: MessageImplementationGuide; message: MessageDefinition }[],
  sheetNames: string[],
  allMigs: MessageImplementationGuide[],
  options: MigXlsxOptions
): XlsxSheet {
  const rows: XlsxRow[] = [
    headingRow(
      entries.length === 1
        ? "Message Implementation Guide"
        : "Message Implementation Guides"
    ),
    { cells: [] },
    headingRow("Sheet", "MIG", "Version", "Message", "Inherits from"),
    ...entries.map(({ mig, message }, i) => ({
      cells: [
        sheetNames[i],
        mig.name,
        mig.version,
        message.identifier,
        inheritsFrom(mig, allMigs),
      ],
    })),
    { cells: [] },
    ...(options.exportedAt
      ? [
          {
            cells: ["Exported", dateString(options.exportedAt)],
            cellStyles: { 0: BOLD },
          },
          { cells: [] },
        ]
      : []),
    headingRow("Legend"),
    ...LEGEND.map(({ kind, label, meaning }) => ({
      cells: [label, meaning],
      fill: fillForKind(kind),
      fontColor: fontColorForKind(kind),
    })),
    {
      cells: [
        "Superseded",
        "An ISO multiplicity or type that an override replaces; the value in force is on the rule row beneath.",
      ],
      cellStyles: { 0: SUPERSEDED_STYLE },
    },
  ]
  return {
    name: ABOUT_SHEET,
    header: false,
    columns: [18, 60, 10, 18, 44].map((width) => ({ title: "", width })),
    rows,
  }
}

/** The About sheet followed by one sheet per entry, named `names[i]`. */
function migWorkbook(
  entries: { mig: MessageImplementationGuide; message: MessageDefinition }[],
  names: string[],
  allMigs: MessageImplementationGuide[],
  options: MigXlsxOptions
): Uint8Array {
  // Ask the writer how it will spell the tabs (sanitized, deduplicated), so
  // the About sheet's "Sheet" column matches them.
  const sheetNames = xlsxSheetNames([ABOUT_SHEET, ...names]).slice(1)
  return writeXlsxWorkbook([
    aboutSheet(entries, sheetNames, allMigs, options),
    ...entries.map(({ mig, message }, i) =>
      migXlsxSheet(mig, allMigs, message, names[i])
    ),
  ])
}

/** Build the Excel export for one MIG: the About sheet and the MIG's sheet. */
export function buildMigXlsx(
  mig: MessageImplementationGuide,
  allMigs: MessageImplementationGuide[],
  message: MessageDefinition,
  options: MigXlsxOptions = {}
): { filename: string; content: Uint8Array } {
  return {
    filename: `${mig.name}-${mig.version}.xlsx`,
    content: migWorkbook(
      [{ mig, message }],
      [message.identifier],
      allMigs,
      options
    ),
  }
}

/**
 * Strip the leading whole words shared by every name, so the sheet tabs show only
 * what distinguishes the MIGs. Words are split on whitespace and dashes, e.g.
 * `["pacs.008-EPC-SCT", "pacs.008-EPC-Inst"]` → `["SCT", "Inst"]`. A name that is
 * exactly the common prefix keeps its full name (so no tab is left blank); fewer
 * than two names, or no shared prefix, returns the names unchanged.
 */
export function stripCommonWordPrefix(names: string[]): string[] {
  if (names.length < 2) return names
  const wordLists = names.map((n) => n.trim().split(/[\s-]+/))
  const minLen = Math.min(...wordLists.map((w) => w.length))
  let prefix = 0
  while (
    prefix < minLen &&
    wordLists.every((w) => w[prefix] === wordLists[0][prefix])
  )
    prefix++
  if (prefix === 0) return names
  return names.map((n, i) => wordLists[i].slice(prefix).join(" ") || n.trim())
}

/**
 * Build the Excel export for several MIGs: one sheet per MIG in a single
 * workbook, after the About sheet.
 * Tabs are named by message identifier when those are unique across the selection;
 * otherwise (multiple MIGs share a message) they fall back to the MIG names with
 * their common leading words stripped. A single MIG falls back to
 * {@link buildMigXlsx}. Returns `null` for an empty selection. Each entry carries
 * its MIG's resolved ISO message (MIGs may target different messages).
 */
export function buildMigsXlsx(
  entries: { mig: MessageImplementationGuide; message: MessageDefinition }[],
  allMigs: MessageImplementationGuide[],
  options: MigXlsxOptions = {}
): { filename: string; content: Uint8Array } | null {
  if (entries.length === 0) return null
  if (entries.length === 1)
    return buildMigXlsx(entries[0].mig, allMigs, entries[0].message, options)
  const identifiers = entries.map((e) => e.message.identifier)
  const identifiersUnique = new Set(identifiers).size === identifiers.length
  const names = identifiersUnique
    ? identifiers
    : stripCommonWordPrefix(entries.map((e) => e.mig.name))
  return {
    filename: "MessageImplementationGuides.xlsx",
    content: migWorkbook(entries, names, allMigs, options),
  }
}
