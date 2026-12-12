// Render a MIG as a human-readable, git-native Markdown report: the effective
// overlay (this MIG + parent chain) diffed against the ISO message, in schema
// order. Diffable and renders on GitHub. Pure — no DOM.
//
// The report is a fold over the Stage-4 diff engine's projection mode
// (`diffProjection`), so every row can name the layer that caused it — in a
// chain of rulebooks, "who tightened this" is the question the report exists to
// answer.

import { renderSide, diffProjection, isLoosening, type PathDiff } from "./diff"
import { resolveParentChain } from "./effectiveMig"
import { getMigKey } from "./migKey"
import { missingParentLabel } from "./parentMig"
import { projectMig, type MigProjection } from "./projectMig"
import type {
  MessageDefinition,
  MessageImplementationGuide,
} from "@/core/types/types"

export type MigReport = {
  message: { name: string; identifier: string }
  mig: {
    name: string
    version: string
    description?: string
    parents: string[]
  }
  /** Only the elements the chain changed, in message document order. */
  elements: PathDiff[]
  /** Field changes that leave the message looser than ISO — drives the warning summary. */
  loosenings: number
  /** A parent MIG that wasn't loaded, so its inherited constraints are absent. */
  missingParent?: string
}

/** Collapse whitespace and escape `|` so a string is safe inside a table cell. */
const cell = (s: string) => s.replace(/\s+/g, " ").trim().replace(/\|/g, "\\|")

/**
 * Collapse whitespace for text inside a code span. A code span is literal, so
 * a `|` must not be escaped there — the backslash would show up in the text.
 */
const code = (s: string) => s.replace(/\s+/g, " ").trim()

/** A rendered side, with `—` standing in for "this side says nothing". */
const side = (rendered: string | null) => cell(rendered ?? "—")

/**
 * Name the layer a row came from. Only meaningful for an inherited MIG, so an
 * unlayered report keeps its v1 shape; the leaf's own touches read "this MIG".
 */
const from = (layerKey: string | undefined, self: string) =>
  !layerKey || layerKey === self ? "this MIG" : layerKey

function renderElement(e: PathDiff, self: string, layered: boolean): string[] {
  const lines = [`### ${e.name}`, "", `\`${e.path}\``]

  if (e.orphan)
    lines.push(
      "",
      "_Not present in this message version; ISO baseline unknown._"
    )

  if (e.excluded) {
    lines.push("", "**Excluded** — removed from the message (`maxOccurs: 0`).")
    return lines
  }

  if (e.fields.length > 0) {
    lines.push(
      "",
      layered
        ? "| Field | ISO | This MIG | Change | From |"
        : "| Field | ISO | This MIG | Change |",
      layered ? "| --- | --- | --- | --- | --- |" : "| --- | --- | --- | --- |"
    )
    for (const c of e.fields) {
      const row =
        `| ${cell(c.label)} | ${side(renderSide(c.ref, c.a, "—"))}` +
        ` | ${side(renderSide(c.ref, c.b, "—"))} | ${c.direction ?? c.kind} |`
      lines.push(layered ? `${row} ${cell(from(c.layer?.key, self))} |` : row)
    }
  }

  if (e.constraints.length > 0) {
    lines.push("", "**Constraints**", "")
    for (const con of e.constraints) {
      // Tag overlays on standard/inherited rules and disabled rules.
      const tag = con.disabled
        ? " _(disabled)_"
        : con.origin === "standard"
          ? " _(overridden)_"
          : ""
      const inherited =
        layered && con.layer && con.layer.key !== self
          ? ` _(${con.layer.key})_`
          : ""
      lines.push(
        con.definition
          ? `- **${con.name}**${tag}${inherited} — ${cell(con.definition)}`
          : `- **${con.name}**${tag}${inherited}`
      )
      if (con.expression)
        lines.push(`  - Expression: \`${code(con.expression)}\``)
      for (const a of con.annotations)
        lines.push(`  - ${cell(a.name)}: ${cell(a.value)}`)
    }
  }

  return lines
}

/** Render a computed {@link MigReport} to Markdown (ends with a single newline). */
export function migMarkdown(report: MigReport): string {
  const self = `${report.mig.name}:${report.mig.version}`
  const lines = [`# ${report.mig.name} ${report.mig.version}`, ""]
  lines.push(
    `**Message:** ${report.message.name} (\`${report.message.identifier}\`)`
  )
  if (report.mig.parents.length > 0)
    lines.push(`**Inherits:** ${report.mig.parents.join(" → ")}`)
  if (report.mig.description) lines.push("", report.mig.description)

  if (report.missingParent) {
    lines.push(
      "",
      `> ⚠️ Parent \`${report.missingParent}\` is not loaded; its inherited constraints are omitted.`
    )
  }
  if (report.loosenings > 0) {
    lines.push(
      "",
      `> ⚠️ ${report.loosenings} field(s) are **looser** than the ISO standard.`
    )
  }

  if (report.elements.length === 0) {
    lines.push("", "_This MIG makes no changes to the ISO message._")
  } else {
    const layered = report.mig.parents.length > 0
    for (const e of report.elements)
      lines.push("", ...renderElement(e, self, layered))
  }

  return lines.join("\n").replace(/\n+$/, "") + "\n"
}

/** Shape a projection into the report model: identity, elements, warnings. */
export function migReport(
  projection: MigProjection,
  message: MessageDefinition
): MigReport {
  const leaf = projection.chain[projection.chain.length - 1]
  const elements = diffProjection(projection)
  return {
    message: { name: message.name, identifier: message.identifier },
    mig: {
      name: leaf.name,
      version: leaf.version,
      ...(leaf.description ? { description: leaf.description } : {}),
      parents: projection.chain.slice(0, -1).map(getMigKey),
    },
    elements,
    loosenings: elements.reduce(
      (n, e) => n + e.fields.filter(isLoosening).length,
      0
    ),
    ...(projection.missingParent
      ? { missingParent: missingParentLabel(projection.missingParent) }
      : {}),
  }
}

/** Build the Markdown export for one MIG: effective overlay vs the ISO message. */
export function buildMigMarkdown(
  mig: MessageImplementationGuide,
  allMigs: MessageImplementationGuide[],
  message: MessageDefinition
): { filename: string; content: string } {
  const { chain, missingParent } = resolveParentChain(mig, allMigs)
  const projection = projectMig(message, chain, missingParent)
  return {
    filename: `${mig.name}-${mig.version}.md`,
    content: migMarkdown(migReport(projection, message)),
  }
}
