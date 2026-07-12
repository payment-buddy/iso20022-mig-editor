import { useMemo, useState } from "react"
import { Dialog } from "@base-ui/react/dialog"
import { CheckCircleIcon, WarningIcon } from "@phosphor-icons/react"
import {
  validateMessageInstance,
  type InstanceDiagnostic,
} from "@/core/mig/validateInstance"
import {
  flattenOverridesBelow,
  type MigProjection,
} from "@/core/mig/projectMig"
import { layerIdentities } from "@/features/tree/layers"
import type { MessageDefinition } from "@/core/types/types"
import { Alert } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { parseMessageXml } from "./parseMessageXml"

type Result =
  | { kind: "error"; error: string }
  | { kind: "ok"; diagnostics: InstanceDiagnostic[] }

/**
 * Validate a message-instance XML against the resolved message + any layer of
 * the chain: paste or upload an XML, see the violations
 * (cardinality / exclusion / codes / lengths / patterns / ranges), and click one
 * to jump to its element in the tree via `onNavigate`.
 *
 * The layer picker (spec §3.6) answers "would this message pass the CSM rules
 * alone?": validating *at* a layer means the chain up to and including it, which
 * is what that layer's rulebook actually says (a rulebook inherits the ones
 * above it). ⓪ ISO is the chain with no layers at all — plain standard
 * conformance.
 */
export function ValidateInstanceDialog({
  open,
  onOpenChange,
  message,
  projection,
  onNavigate,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  message: MessageDefinition
  /** The editor's projection — its chain supplies the selectable layers. */
  projection: MigProjection
  onNavigate: (path: string) => void
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/50" />
        <Dialog.Popup className="fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100%-2rem)] w-[calc(100%-2rem)] max-w-2xl -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-lg border border-border bg-background p-4 shadow-lg outline-none">
          <Dialog.Title className="text-sm font-semibold">
            Validate a message instance
          </Dialog.Title>
          <Dialog.Description className="mt-1 text-xs text-muted-foreground">
            Check an XML message against <code>{message.identifier}</code> and
            this MIG.
          </Dialog.Description>
          {/* Content unmounts on close, so each open starts fresh. */}
          <ValidateForm
            message={message}
            projection={projection}
            onNavigate={(path) => {
              onOpenChange(false)
              onNavigate(path)
            }}
          />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function ValidateForm({
  message,
  projection,
  onNavigate,
}: {
  message: MessageDefinition
  projection: MigProjection
  onNavigate: (path: string) => void
}) {
  const [xml, setXml] = useState("")
  const [result, setResult] = useState<Result | null>(null)
  // Which layer to validate against; defaults to the leaf (the whole chain).
  const [depth, setDepth] = useState(projection.leafDepth)

  const identities = useMemo(
    () => layerIdentities(projection.layers),
    [projection.layers]
  )
  // "At depth d" = every layer up to and including d, so the exclusive bound is
  // d + 1. Depth 0 excludes every layer, leaving the bare ISO standard.
  const overrides = useMemo(
    () => flattenOverridesBelow(projection, depth + 1),
    [projection, depth]
  )

  const validate = () => {
    const parsed = parseMessageXml(xml)
    setResult(
      "error" in parsed
        ? { kind: "error", error: parsed.error }
        : {
            kind: "ok",
            diagnostics: validateMessageInstance(
              parsed.root,
              message,
              overrides
            ),
          }
    )
  }

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) {
      setXml(await file.text())
      setResult(null)
    }
  }

  return (
    <div className="mt-3 flex min-h-0 flex-col gap-3">
      <textarea
        value={xml}
        onChange={(e) => {
          setXml(e.target.value)
          setResult(null)
        }}
        aria-label="Message XML"
        placeholder="Paste the message XML here…"
        rows={8}
        className="resize-y rounded-md border border-border bg-transparent p-2 font-mono text-xs outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
      />
      <div className="flex flex-wrap items-center gap-3">
        <input
          type="file"
          accept=".xml,text/xml,application/xml"
          onChange={onFile}
          aria-label="Upload message XML"
          className="text-xs text-muted-foreground file:mr-2 file:rounded-md file:border file:border-border file:bg-transparent file:px-2 file:py-1 file:text-foreground hover:file:bg-muted"
        />
        {/* Only a chain has layers to choose between. */}
        {identities.length > 2 && (
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            Against
            <select
              aria-label="Validate against layer"
              value={depth}
              onChange={(e) => {
                setDepth(Number(e.target.value))
                setResult(null)
              }}
              className="h-6 rounded-md border border-border bg-transparent px-1 text-xs outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
            >
              {identities.map((i) => (
                <option key={i.depth} value={i.depth}>
                  {i.glyph}{" "}
                  {i.role === "leaf" ? `${i.label} (this MIG)` : i.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <Button
          type="button"
          size="sm"
          className="ml-auto"
          disabled={!xml.trim()}
          onClick={validate}
        >
          Validate
        </Button>
      </div>
      {result && (
        <div className="min-h-0 overflow-auto">
          <Results result={result} onNavigate={onNavigate} />
        </div>
      )}
    </div>
  )
}

/**
 * The violations list uses `components/ui/alert` for its container — border,
 * radius, surface, warning tint and text scale — but not its inner layout, the
 * same split as [`MigDiagnostics`]. Keeping the icon inside the header line
 * leaves Alert a plain one-column grid, so the list stacks full width beneath
 * it; the padding and row gap are dropped so the divider and each row's hover
 * fill reach both edges. It sits inside the dialog's `overflow-auto` region,
 * which is unaffected — Alert contributes no height or overflow of its own.
 */
function Results({
  result,
  onNavigate,
}: {
  result: Result
  onNavigate: (path: string) => void
}) {
  if (result.kind === "error") {
    return (
      <p role="alert" className="text-sm text-destructive">
        {result.error}
      </p>
    )
  }
  if (result.diagnostics.length === 0) {
    return (
      <p className="flex items-center gap-1.5 text-sm text-emerald-600 dark:text-emerald-500">
        <CheckCircleIcon className="size-4 shrink-0" aria-hidden />
        No violations — the instance conforms to this MIG.
      </p>
    )
  }
  const n = result.diagnostics.length
  return (
    <Alert
      variant="warning"
      // A region, not an alert: the dialog has already moved focus here, and the
      // count is announced by the surrounding flow rather than by interrupting.
      role="region"
      aria-label="Validation results"
      className="gap-0 p-0"
    >
      <p className="flex items-center gap-2 px-3 py-2 text-sm font-medium">
        <WarningIcon className="size-4 shrink-0" aria-hidden />
        {n} {n === 1 ? "violation" : "violations"}
      </p>
      <ul
        aria-label="Violations"
        className="flex flex-col border-t border-warning/30 py-1"
      >
        {result.diagnostics.map((d, i) => (
          <li key={`${d.path}-${i}`}>
            <button
              type="button"
              onClick={() => onNavigate(d.path)}
              title={`Go to ${d.path}`}
              className="w-full rounded-sm px-3 py-1 text-left text-xs outline-none hover:bg-warning/15 focus-visible:ring-2 focus-visible:ring-ring/30"
            >
              <span className="font-medium">{d.elementName}</span>
              {d.kind === "constraint" && (
                <span className="ml-1.5 rounded-sm bg-warning/20 px-1 py-px text-[0.5625rem] font-semibold tracking-wide uppercase">
                  Constraint
                </span>
              )}
              <span className="block text-warning/90">{d.message}</span>
              <code className="text-[0.625rem] text-warning/60">{d.path}</code>
            </button>
          </li>
        ))}
      </ul>
    </Alert>
  )
}
