import { useId, useState, type SyntheticEvent } from "react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { getMigKey, newMigId } from "@/core/mig/migKey"
import { loadAllMigs, saveMig } from "@/core/storage/migStore"
import { navigate } from "@/app/routes"

const inputClass =
  "h-8 rounded-md border border-border bg-transparent px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"

/**
 * Create an empty MIG for a message. Defaults Name to `MIG-<shortCode>` (e.g.
 * `MIG-pacs.008`) and Version to `1.0-DRAFT`; on save persists (storing the exact
 * `messageIdentifier`) and navigates to the new MIG's editor.
 */
export function CreateMigDialog({
  open,
  onOpenChange,
  messageIdentifier,
  shortCode,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  messageIdentifier: string
  /** Message family code (e.g. `pacs.008`) used for the default MIG name. */
  shortCode: string
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New Message Implementation Guide</DialogTitle>
          <DialogDescription>
            For <code>{messageIdentifier}</code>
          </DialogDescription>
        </DialogHeader>
        {/* Content unmounts on close, so the form seeds fresh defaults each open. */}
        <CreateMigForm
          messageIdentifier={messageIdentifier}
          shortCode={shortCode}
          onClose={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  )
}

function CreateMigForm({
  messageIdentifier,
  shortCode,
  onClose,
}: {
  messageIdentifier: string
  shortCode: string
  onClose: () => void
}) {
  const [name, setName] = useState(`MIG-${shortCode}`)
  const [version, setVersion] = useState("1.0-DRAFT")
  const [error, setError] = useState<string | null>(null)
  const nameId = useId()
  const versionId = useId()

  async function handleSubmit(e: SyntheticEvent) {
    e.preventDefault()
    const trimmedName = name.trim()
    const trimmedVersion = version.trim()
    if (!trimmedName || !trimmedVersion) {
      setError("Name and version are both required.")
      return
    }
    const key = getMigKey({ name: trimmedName, version: trimmedVersion })
    const existing = await loadAllMigs()
    if (existing.some((m) => getMigKey(m) === key)) {
      setError(`A MIG "${key}" already exists.`)
      return
    }
    await saveMig({
      id: newMigId(),
      name: trimmedName,
      messageIdentifier,
      version: trimmedVersion,
      elementOverrides: {},
    })
    onClose()
    navigate({ name: "mig", key })
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <label htmlFor={nameId} className="text-xs font-medium">
          Name
        </label>
        <input
          id={nameId}
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoFocus
          className={inputClass}
        />
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={versionId} className="text-xs font-medium">
          Version
        </label>
        <input
          id={versionId}
          value={version}
          onChange={(e) => setVersion(e.target.value)}
          className={inputClass}
        />
      </div>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      <DialogFooter className="mt-2">
        <DialogClose render={<Button variant="outline" size="sm" />}>
          Cancel
        </DialogClose>
        <Button type="submit" size="sm">
          Create
        </Button>
      </DialogFooter>
    </form>
  )
}
