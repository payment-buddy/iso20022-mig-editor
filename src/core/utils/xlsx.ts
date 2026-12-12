// A minimal, dependency-light writer for the Office Open XML SpreadsheetML
// format (`.xlsx`) — just enough to emit a single styled worksheet. An xlsx file
// is a zip of XML parts, so we build the parts as strings and zip them with
// fflate (already a dependency, so no meaningful bundle cost and fully offline).
//
// Scope on purpose: inline string cells (no shared-string table) and plain
// numbers (no date typing or number formats), per-row solid background fills and font colors with
// per-cell font overrides (color, bold, strikethrough), a bold frozen header row
// (which a free-form sheet can opt out of), and word-wrapped top-aligned body
// cells. Every sheet prints landscape, fitted to
// one page wide, with its header row repeated on each page. Pure TypeScript — no
// DOM — so it stays unit-testable in isolation.

import { strToU8, zipSync } from "fflate"

export interface XlsxColumn {
  title: string
  /** Column width in Excel "character" units; omitted → Excel default. */
  width?: number
}

/** A font override for one cell; the cell keeps its row's fill. */
export interface XlsxCellStyle {
  /** Font color as a 6-digit RGB hex (no `#`); omitted → the row's color. */
  fontColor?: string
  /** Strike the cell's text through. */
  strike?: boolean
  /** Set the cell's text bold (a heading on a headerless sheet). */
  bold?: boolean
}

export interface XlsxRow {
  /**
   * One value per column (short rows are padded, long rows truncated). A number
   * is written as a numeric cell, so the column sorts and filters numerically.
   */
  cells: (string | number)[]
  /** Solid background fill as a 6-digit RGB hex (no `#`); omitted → no fill. */
  fill?: string | null
  /** Font color as a 6-digit RGB hex (no `#`); omitted → default text color. */
  fontColor?: string | null
  /** Per-cell font overrides, keyed by 0-based column index. */
  cellStyles?: Record<number, XlsxCellStyle>
}

export interface XlsxSheet {
  name: string
  columns: XlsxColumn[]
  rows: XlsxRow[]
  /**
   * `false` for a free-form sheet (a cover page): the column titles are not
   * written, so nothing is frozen or repeated in print, and `rows` start at
   * row 1. Columns still give the widths. Default: a header row.
   */
  header?: boolean
}

/** A distinct (fill, fontColor, strike, bold) combination a cell can carry. */
interface StyleSpec {
  fill: string | null
  fontColor: string | null
  strike: boolean
  bold: boolean
}

const fontKey = (s: StyleSpec) =>
  `${s.fontColor ?? ""}${s.strike ? " s" : ""}${s.bold ? " b" : ""}`
const specKey = (s: StyleSpec) => `${s.fill ?? ""} ${fontKey(s)}`
const isDefaultFont = (s: StyleSpec) => !s.fontColor && !s.strike && !s.bold
const isPlain = (s: StyleSpec) => !s.fill && isDefaultFont(s)

/** The style of one cell: its row's, under the cell's own font override. */
function cellSpec(row: XlsxRow, column: number): StyleSpec {
  const own = row.cellStyles?.[column]
  return {
    fill: row.fill ?? null,
    fontColor: own?.fontColor ?? row.fontColor ?? null,
    strike: own?.strike ?? false,
    bold: own?.bold ?? false,
  }
}

/** Background fill of the (bold, frozen) header row. */
const HEADER_FILL = "D9D9D9"

const XML_HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'

function escapeXml(s: string): string {
  return s.replace(/[&<>]/g, (c) =>
    c === "&" ? "&amp;" : c === "<" ? "&lt;" : "&gt;"
  )
}

function escapeAttr(s: string): string {
  return s.replace(/[&<>"]/g, (c) =>
    c === "&" ? "&amp;" : c === "<" ? "&lt;" : c === ">" ? "&gt;" : "&quot;"
  )
}

/** 0-based column index → spreadsheet column letters (0→A, 25→Z, 26→AA). */
export function columnLetter(index: number): string {
  let n = index + 1
  let letters = ""
  while (n > 0) {
    const rem = (n - 1) % 26
    letters = String.fromCharCode(65 + rem) + letters
    n = Math.floor((n - 1) / 26)
  }
  return letters
}

/** A 6-hex RGB (e.g. `D1FAE5`) as the opaque ARGB Excel wants (`FFD1FAE5`). */
const argb = (rgb: string) => "FF" + rgb.toUpperCase()

const solidFill = (rgb: string) =>
  `<fill><patternFill patternType="solid"><fgColor rgb="${argb(
    rgb
  )}"/></patternFill></fill>`

/**
 * Build `styles.xml` plus a lookup from a cell's style spec to its cellXf
 * index. Reserved Excel slots come first — fonts: 0 = default, 1 = bold (header);
 * fills: 0 = none, 1 = gray125, 2 = header. Then one font per distinct
 * (color, strike, bold) combination and one fill per distinct background, and one cellXf per
 * distinct spec.
 */
function buildStyles(specs: StyleSpec[]): {
  xml: string
  styleIndexFor: (spec: StyleSpec) => number
} {
  const fillColors = [...new Set(specs.map((s) => s.fill).filter(Boolean))]
  const fillToId = new Map(fillColors.map((c, i) => [c, 3 + i]))
  // Non-default fonts, one per distinct (color, strike, bold) combination.
  const fonts = new Map<string, StyleSpec>()
  for (const s of specs) if (!isDefaultFont(s)) fonts.set(fontKey(s), s)
  const fontToId = new Map([...fonts.keys()].map((key, i) => [key, 2 + i]))

  // Children in the order Excel itself writes them: b, strike, sz, color, name.
  const fontXml = [
    '<font><sz val="11"/><name val="Calibri"/></font>',
    '<font><b/><sz val="11"/><name val="Calibri"/></font>',
    ...[...fonts.values()].map(
      (s) =>
        `<font>${s.bold ? "<b/>" : ""}${s.strike ? "<strike/>" : ""}<sz val="11"/>${
          s.fontColor ? `<color rgb="${argb(s.fontColor)}"/>` : ""
        }<name val="Calibri"/></font>`
    ),
  ]
  const fillXml = [
    '<fill><patternFill patternType="none"/></fill>',
    '<fill><patternFill patternType="gray125"/></fill>',
    solidFill(HEADER_FILL),
    ...fillColors.map((c) => solidFill(c!)),
  ]

  const wrap = '<alignment vertical="top" wrapText="1"/>'
  // cellXfs always emitted: 0 = default, 1 = header, 2 = body (no fill/color).
  const baseXfs = [
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>',
    `<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1">${wrap}</xf>`,
    `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1">${wrap}</xf>`,
  ]
  const specToXf = new Map<string, number>()
  const specXfs = specs.map((s, i) => {
    specToXf.set(specKey(s), baseXfs.length + i)
    const fontId = fontToId.get(fontKey(s)) ?? 0
    const fillId = s.fill ? fillToId.get(s.fill)! : 0
    const applyFont = fontId ? ' applyFont="1"' : ""
    const applyFill = fillId ? ' applyFill="1"' : ""
    return `<xf numFmtId="0" fontId="${fontId}" fillId="${fillId}" borderId="0" xfId="0"${applyFont}${applyFill} applyAlignment="1">${wrap}</xf>`
  })
  const cellXfs = [...baseXfs, ...specXfs]

  const xml =
    XML_HEADER +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    `<fonts count="${fontXml.length}">${fontXml.join("")}</fonts>` +
    `<fills count="${fillXml.length}">${fillXml.join("")}</fills>` +
    '<borders count="1"><border/></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    `<cellXfs count="${cellXfs.length}">${cellXfs.join("")}</cellXfs>` +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
    "</styleSheet>"

  return {
    xml,
    styleIndexFor: (spec) =>
      isPlain(spec) ? 2 : (specToXf.get(specKey(spec)) ?? 2),
  }
}

function cellXml(ref: string, style: number, value: string | number): string {
  if (value === "") return `<c r="${ref}" s="${style}"/>`
  if (typeof value === "number")
    return `<c r="${ref}" s="${style}"><v>${value}</v></c>`
  return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(
    value
  )}</t></is></c>`
}

function rowXml(
  rowNumber: number,
  cells: (string | number)[],
  columnCount: number,
  styleFor: (column: number) => number
): string {
  const out: string[] = []
  for (let c = 0; c < columnCount; c++) {
    const ref = `${columnLetter(c)}${rowNumber}`
    out.push(cellXml(ref, styleFor(c), cells[c] ?? ""))
  }
  return `<row r="${rowNumber}">${out.join("")}</row>`
}

function sheetXml(sheet: XlsxSheet, styles: ReturnType<typeof buildStyles>) {
  const colCount = sheet.columns.length
  const hasHeader = sheet.header !== false
  const firstBodyRow = hasHeader ? 2 : 1
  const lastRef = `${columnLetter(Math.max(0, colCount - 1))}${Math.max(
    1,
    sheet.rows.length + firstBodyRow - 1
  )}`

  const cols = sheet.columns.some((c) => c.width != null)
    ? "<cols>" +
      sheet.columns
        .map((c, i) =>
          c.width != null
            ? `<col min="${i + 1}" max="${i + 1}" width="${
                c.width
              }" customWidth="1"/>`
            : ""
        )
        .join("") +
      "</cols>"
    : ""

  const header = hasHeader
    ? rowXml(
        1,
        sheet.columns.map((c) => c.title),
        colCount,
        () => 1
      )
    : ""
  const body = sheet.rows.map((r, i) =>
    rowXml(i + firstBodyRow, r.cells, colCount, (c) =>
      styles.styleIndexFor(cellSpec(r, c))
    )
  )

  return (
    XML_HEADER +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    // Fit-to-page mode, which `pageSetup` below narrows to "one page wide".
    '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' +
    `<dimension ref="A1:${lastRef}"/>` +
    '<sheetViews><sheetView workbookViewId="0">' +
    (hasHeader
      ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>'
      : "") +
    "</sheetView></sheetViews>" +
    cols +
    `<sheetData>${header}${body.join("")}</sheetData>` +
    // Landscape, one page wide, as many pages tall as the rows need.
    '<pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/>' +
    "</worksheet>"
  )
}

/** Excel forbids these in a sheet name, and caps it at 31 chars. */
function sanitizeSheetName(name: string): string {
  const cleaned = name.replace(/[[\]:*?/\\]/g, " ").trim() || "Sheet1"
  return cleaned.slice(0, 31)
}

/** Distinct non-plain style specs used across every sheet's cells. */
function collectSpecs(sheets: XlsxSheet[]): StyleSpec[] {
  const seen = new Set<string>()
  const specs: StyleSpec[] = []
  const add = (spec: StyleSpec) => {
    const key = specKey(spec)
    if (isPlain(spec) || seen.has(key)) return
    seen.add(key)
    specs.push(spec)
  }
  for (const sheet of sheets)
    for (const r of sheet.rows) {
      // The row's own style (any column without an override), then each
      // overridden cell's.
      add(cellSpec(r, -1))
      for (const column of Object.keys(r.cellStyles ?? {}))
        add(cellSpec(r, Number(column)))
    }
  return specs
}

/**
 * The tab names a workbook gives sheets asked for under `names`, in order: Excel
 * sheet names must be unique (case-insensitively) and ≤31 chars. Exported so a
 * sheet that lists its siblings (a cover page) names them as the tabs do.
 */
export function xlsxSheetNames(names: string[]): string[] {
  const used = new Set<string>()
  return names.map((requested) => {
    const base = sanitizeSheetName(requested)
    let name = base
    let n = 2
    while (used.has(name.toLowerCase())) {
      const suffix = ` ${n++}`
      name = base.slice(0, 31 - suffix.length) + suffix
    }
    used.add(name.toLowerCase())
    return name
  })
}

/** Encode one styled worksheet as an `.xlsx` byte stream. */
export function writeXlsx(sheet: XlsxSheet): Uint8Array {
  return writeXlsxWorkbook([sheet])
}

/**
 * Encode several styled worksheets into one `.xlsx` workbook. All sheets share a
 * single style table (so a row's fill/color resolves the same everywhere) and
 * get Excel-unique names.
 */
export function writeXlsxWorkbook(sheets: XlsxSheet[]): Uint8Array {
  const styles = buildStyles(collectSpecs(sheets))
  const names = xlsxSheetNames(sheets.map((s) => s.name))
  const sheetPart = (i: number) => `xl/worksheets/sheet${i + 1}.xml`
  const stylesRid = sheets.length + 1

  const contentTypes =
    XML_HEADER +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    sheets
      .map(
        (_, i) =>
          `<Override PartName="/${sheetPart(
            i
          )}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
      )
      .join("") +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    "</Types>"

  const rootRels =
    XML_HEADER +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    "</Relationships>"

  // Repeat each sheet's header row on every printed page.
  const printTitles = names
    .map((nm, i) =>
      sheets[i].header === false
        ? ""
        : `<definedName name="_xlnm.Print_Titles" localSheetId="${i}">${escapeXml(
            `'${nm.replace(/'/g, "''")}'!$1:$1`
          )}</definedName>`
    )
    .join("")

  const workbook =
    XML_HEADER +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    "<sheets>" +
    names
      .map(
        (nm, i) =>
          `<sheet name="${escapeAttr(nm)}" sheetId="${i + 1}" r:id="rId${
            i + 1
          }"/>`
      )
      .join("") +
    "</sheets>" +
    (printTitles ? `<definedNames>${printTitles}</definedNames>` : "") +
    "</workbook>"

  const workbookRels =
    XML_HEADER +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    sheets
      .map(
        (_, i) =>
          `<Relationship Id="rId${
            i + 1
          }" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${
            i + 1
          }.xml"/>`
      )
      .join("") +
    `<Relationship Id="rId${stylesRid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    "</Relationships>"

  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8(contentTypes),
    "_rels/.rels": strToU8(rootRels),
    "xl/workbook.xml": strToU8(workbook),
    "xl/_rels/workbook.xml.rels": strToU8(workbookRels),
    "xl/styles.xml": strToU8(styles.xml),
  }
  sheets.forEach((sheet, i) => {
    files[sheetPart(i)] = strToU8(sheetXml(sheet, styles))
  })
  return zipSync(files)
}
