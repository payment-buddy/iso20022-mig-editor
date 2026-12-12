import { useCallback, useRef, useState } from "react"
import {
  SpinnerGapIcon,
  UploadSimpleIcon,
  WarningIcon,
} from "@phosphor-icons/react"
import { Alert, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { requestPersistence } from "@/core/storage/persistence"
import type { ERepository } from "@/core/types/types"
import { cn } from "@/lib/utils"
import {
  isLoadCancelled,
  isSaveFailure,
  loadRepositoryFile,
  type LoadProgress,
} from "./repositoryLoader"

type Status = "idle" | "parsing" | "error"

/** Until the worker's first event: parsing, nothing read yet. */
const STARTING: LoadProgress = { stage: "parsing", percent: 0 }

const ACCEPT = ".iso20022,.zip"
const ISO_SOURCE_URL =
  "https://www.iso20022.org/iso20022-repository/e-repository"

function hasValidExtension(name: string): boolean {
  const lower = name.toLowerCase()
  return lower.endsWith(".iso20022") || lower.endsWith(".zip")
}

export function RepositoryUpload({
  onLoaded,
  onCancel,
}: {
  /** Called after the file is parsed and persisted. */
  onLoaded: (repo: ERepository) => void
  /** When provided, renders a "Cancel" affordance (used in re-upload mode). */
  onCancel?: (() => void) | undefined
}) {
  const [status, setStatus] = useState<Status>("idle")
  const [error, setError] = useState<string | null>(null)
  const [fileName, setFileName] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const [progress, setProgress] = useState<LoadProgress>(STARTING)
  const inputRef = useRef<HTMLInputElement>(null)
  // Cancels the load in flight; `null` when none is.
  const abortRef = useRef<AbortController | null>(null)

  const handleFile = useCallback(
    async (file: File) => {
      setFileName(file.name)
      if (!hasValidExtension(file.name)) {
        setStatus("error")
        setError(`"${file.name}" is not a .iso20022 or .zip file.`)
        return
      }
      setStatus("parsing")
      setError(null)
      setProgress(STARTING)
      const abort = new AbortController()
      abortRef.current = abort
      try {
        const repo = await loadRepositoryFile(file, {
          onProgress: setProgress,
          signal: abort.signal,
        })
        // The repository is the user's first stake in this browser's storage,
        // and their MIGs will follow: ask now for it not to be evicted. Not
        // awaited — the answer (which Firefox puts to the user) is shown
        // beside the backup hint on the MIG list, and nothing here turns on it.
        void requestPersistence()
        onLoaded(repo)
      } catch (err) {
        if (isLoadCancelled(err)) {
          setStatus("idle")
          return
        }
        console.error("Failed to load e-Repository:", err)
        setStatus("error")
        // Two different problems with two different remedies: a file that
        // can't be read wants another file; a store that can't be written
        // wants space, or the browser's permission.
        const what = isSaveFailure(err)
          ? "The file was read, but the repository could not be saved in this browser"
          : "Could not parse the file"
        setError(err instanceof Error ? `${what}: ${err.message}` : `${what}.`)
      } finally {
        abortRef.current = null
      }
    },
    [onLoaded]
  )

  const handleAbort = useCallback(() => abortRef.current?.abort(), [])

  const openPicker = () => inputRef.current?.click()

  const parsing = status === "parsing"
  const saving = progress.stage === "saving"
  // `null` while the total is unknown (or the single write is under way): the
  // bar is then indeterminate rather than stuck at a made-up number.
  const percent = progress.stage === "parsing" ? progress.percent : null

  return (
    <div className="mx-auto flex min-h-svh max-w-xl flex-col justify-center gap-6 p-6">
      <div className="space-y-1.5">
        <h1 className="text-lg font-semibold tracking-tight">
          ISO 20022 MIG Editor
        </h1>
        <p className="text-sm text-muted-foreground">
          Load an{" "}
          <a
            href={ISO_SOURCE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary underline-offset-4 hover:underline"
          >
            ISO 20022 e-Repository
          </a>{" "}
          file (<code className="text-xs">.iso20022</code> or{" "}
          <code className="text-xs">.zip</code>) to get started.
        </p>
      </div>

      <div
        onDragOver={(e) => {
          e.preventDefault()
          if (!parsing) setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragging(false)
          if (parsing) return
          const file = e.dataTransfer.files?.[0]
          if (file) void handleFile(file)
        }}
        className={cn(
          "flex flex-col items-center gap-3 rounded-lg border border-dashed px-6 py-10 text-center transition-colors",
          dragging ? "border-ring bg-input/50" : "border-border",
          parsing && "opacity-70"
        )}
      >
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT}
          aria-label="e-Repository file"
          className="sr-only"
          disabled={parsing}
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) void handleFile(file)
            // allow re-selecting the same file after an error
            e.target.value = ""
          }}
        />

        {parsing ? (
          <>
            <SpinnerGapIcon
              className="size-6 animate-spin text-muted-foreground"
              aria-hidden
            />
            {/* The live region names the stage only; the percentage belongs to
                the progress bar, so it isn't announced at every step. */}
            <p className="text-sm text-muted-foreground" role="status">
              {saving ? "Saving" : "Parsing"}{" "}
              {fileName ? (
                <span className="font-medium">{fileName}</span>
              ) : (
                "file"
              )}
              …
            </p>
            <div className="flex w-full max-w-xs items-center gap-2">
              <div
                role="progressbar"
                aria-label={saving ? "Saving" : "Parsing"}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={percent ?? undefined}
                className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted"
              >
                <div
                  className={cn(
                    "h-full rounded-full bg-primary",
                    percent === null && "animate-pulse"
                  )}
                  style={{ width: `${percent ?? 100}%` }}
                />
              </div>
              {percent !== null && (
                <span
                  className="w-9 text-right text-xs text-muted-foreground tabular-nums"
                  aria-hidden
                >
                  {percent}%
                </span>
              )}
            </div>
            {/* Once the write has started there is nothing left to cancel. */}
            <Button
              variant="ghost"
              size="sm"
              onClick={handleAbort}
              disabled={saving}
            >
              Stop
            </Button>
          </>
        ) : (
          <>
            <UploadSimpleIcon
              className="size-6 text-muted-foreground"
              aria-hidden
            />
            <p className="text-sm text-muted-foreground">
              Drag a file here, or
            </p>
            <Button size="lg" onClick={openPicker}>
              <UploadSimpleIcon data-icon="inline-start" aria-hidden />
              Choose file
            </Button>
          </>
        )}
      </div>

      {status === "error" && error && (
        <Alert variant="destructive">
          <WarningIcon aria-hidden />
          <AlertTitle>{error}</AlertTitle>
        </Alert>
      )}

      <p className="text-xs text-muted-foreground">
        The file is stored locally in your browser and persists across sessions.
        It is never uploaded anywhere. Export your MIGs as YAML regularly —
        clearing browser data deletes them.
      </p>

      {onCancel && !parsing && (
        <div>
          <Button variant="ghost" size="sm" onClick={onCancel}>
            Cancel
          </Button>
        </div>
      )}
    </div>
  )
}
