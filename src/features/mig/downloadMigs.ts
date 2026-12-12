import { toMigDocuments } from "@/core/mig/migDocument"
import { buildMigMarkdown } from "@/core/mig/migMarkdown"
import { buildMigsXlsx, buildMigXlsx } from "@/core/mig/migXlsx"
import { makePathOrderResolver } from "@/core/mig/pathOrderResolver"
import { serializeMigStream } from "@/core/mig/serializeMig"
import { loadERepository } from "@/core/storage/eRepositoryStore"
import { MARKDOWN, saveTextFile, XLSX, YAML } from "@/lib/saveFile"
import type {
  MessageDefinition,
  MessageImplementationGuide,
  MigDocument,
} from "@/core/types/types"

/**
 * Build the YAML download for one or many MIGs — always the canonical
 * multi-document stream (`serializeMigStream`); only the filename varies:
 * a single MIG is named `<name>-<version>.yaml`, several
 * `MessageImplementationGuides.yaml`. Returns `null` for an empty selection.
 * `pathOrderFor` (e.g. from `makePathOrderResolver`) schema-orders each MIG's
 * overrides; without it, paths fall back to alphabetical order (emergency
 * backups only). `pool` is the MIG set parent links are named from — pass every
 * loaded MIG so exporting a child alone still records its parent.
 */
export function buildMigDownload(
  migs: MessageImplementationGuide[],
  pathOrderFor?: (mig: MigDocument) => Map<string, number> | undefined,
  pool?: MessageImplementationGuide[]
): { filename: string; content: string } | null {
  if (migs.length === 0) return null
  return {
    filename:
      migs.length === 1
        ? `${migs[0].name}-${migs[0].version}.yaml`
        : "MessageImplementationGuides.yaml",
    content: serializeMigStream(
      toMigDocuments(migs, pool ?? migs),
      pathOrderFor
    ),
  }
}

/**
 * Best-effort path-order resolver for emergency backups (recovery/reset):
 * reads the stored e-Repository directly — the read may fail on the same
 * broken storage, in which case the backup falls back to alphabetical path
 * order (the documented emergency form).
 */
export async function loadBackupPathOrderResolver(): Promise<
  ((mig: MigDocument) => Map<string, number> | undefined) | undefined
> {
  try {
    const repo = await loadERepository()
    return repo ? makePathOrderResolver(repo) : undefined
  } catch {
    return undefined
  }
}

/** Trigger a browser download of the selected MIGs as canonical YAML. */
export async function downloadMigs(
  migs: MessageImplementationGuide[],
  pathOrderFor?: (mig: MigDocument) => Map<string, number> | undefined,
  pool?: MessageImplementationGuide[]
): Promise<void> {
  const file = buildMigDownload(migs, pathOrderFor, pool)
  if (file) await saveTextFile(file, YAML)
}

/**
 * Trigger a browser download of a MIG's human-readable Markdown report — the
 * effective overlay (this MIG + parent chain) diffed against the ISO message.
 */
export async function downloadMigMarkdown(
  mig: MessageImplementationGuide,
  allMigs: MessageImplementationGuide[],
  message: MessageDefinition
): Promise<void> {
  await saveTextFile(buildMigMarkdown(mig, allMigs, message), MARKDOWN)
}

/**
 * Trigger a browser download of a MIG's Excel workbook — the ISO message tree
 * flattened with the MIG's effective rules, rows tinted by constraint provenance.
 */
export async function downloadMigExcel(
  mig: MessageImplementationGuide,
  allMigs: MessageImplementationGuide[],
  message: MessageDefinition
): Promise<void> {
  await saveTextFile(
    buildMigXlsx(mig, allMigs, message, { exportedAt: new Date() }),
    XLSX
  )
}

/**
 * Trigger a browser download of several MIGs as one Excel workbook (one sheet per
 * MIG). `messageFor` resolves each MIG's ISO message; MIGs whose message can't be
 * resolved are skipped. No-op when nothing resolves.
 */
export async function downloadMigsExcel(
  migs: MessageImplementationGuide[],
  allMigs: MessageImplementationGuide[],
  messageFor: (mig: MessageImplementationGuide) => MessageDefinition | null
): Promise<void> {
  const entries = migs.flatMap((mig) => {
    const message = messageFor(mig)
    return message ? [{ mig, message }] : []
  })
  const file = buildMigsXlsx(entries, allMigs, { exportedAt: new Date() })
  if (file) await saveTextFile(file, XLSX)
}
