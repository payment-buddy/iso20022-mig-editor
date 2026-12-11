import { useCallback, useEffect, useState } from "react"
import { ArrowCounterClockwiseIcon, TrashIcon } from "@phosphor-icons/react"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { toast } from "@/components/ui/toast"
import { getMigKey } from "@/core/mig/migKey"
import { loadMigByKey } from "@/core/storage/migStore"
import {
  emptyTrash,
  loadTrash,
  purgeFromTrash,
  restoreFromTrash,
  trashMig,
  type TrashedMig,
} from "@/core/storage/trashStore"
import { subscribeStorage } from "@/core/storage/sync"
import { hashFor } from "@/app/routes"
import { PageBreadcrumb } from "@/components/page-breadcrumb"
import { formatLocalDateTime } from "@/lib/datetime"
import { undoToast } from "./undoToast"

/** A pending permanent-deletion confirmation: one MIG, or the whole trash. */
type Confirm = { kind: "purge"; id: string; label: string } | { kind: "empty" }

/**
 * The Trash (`#trash`): MIGs deleted from the home list land here (with their
 * revision history) until restored or permanently deleted. Retention is manual —
 * nothing is auto-purged.
 */
export function MigTrash() {
  const [items, setItems] = useState<TrashedMig[]>([])
  const [status, setStatus] = useState<"loading" | "ready">("loading")
  const [confirm, setConfirm] = useState<Confirm | null>(null)

  const refresh = useCallback(() => {
    loadTrash()
      .then((t) => {
        setItems(t)
        setStatus("ready")
      })
      .catch((err) => {
        console.error("Failed to load trash:", err)
        setStatus("ready")
      })
  }, [])

  useEffect(refresh, [refresh])

  // Another tab trashed, restored or purged something.
  useEffect(() => subscribeStorage(refresh), [refresh])

  // Undo a restore by trashing it again under its *original* deletion time, not
  // a fresh one: this table is ordered by when things were deleted, so stamping
  // "now" would file it back at the top instead of where it was.
  //
  // This re-trashes the MIG as it stands, not the snapshot the trash held: edit
  // it before undoing and the trashed copy carries the edit. Deliberate —
  // reversing that too would mean a store primitive that re-files an exact
  // snapshot, and nothing is lost either way (the edit is what gets trashed).
  const undoRestore = async (id: string, deletedAt: number) => {
    try {
      await trashMig(id, deletedAt)
    } catch (err) {
      console.error("Failed to move a MIG back to the trash:", err)
    }
    refresh()
  }

  // Unlike purging, a restore's result lands somewhere you aren't looking — the
  // row leaves this table and the MIG reappears on the home list — so say where
  // it went, and offer the way back for a misclick (Restore sits next to the
  // permanent-delete button).
  const restore = async ({ mig, deletedAt }: TrashedMig) => {
    const key = getMigKey(mig)
    let displaced: boolean
    try {
      // Restoring over an active MIG that has taken this `name:version` deletes
      // that one, history and all, inside the same transaction — so nothing can
      // put it back afterwards. Check before, and don't offer an Undo that would
      // only half-reverse: it would return this MIG to the trash and leave the
      // displaced one gone.
      const clash = await loadMigByKey(key)
      displaced = clash !== null && clash.id !== mig.id
      await restoreFromTrash(mig.id)
    } catch (err) {
      console.error("Failed to restore a MIG from the trash:", err)
      refresh()
      return
    }
    refresh()

    const title = `Restored ${mig.name} ${mig.version} to the home list`
    if (displaced) {
      toast.add({
        type: "warning",
        title,
        description: `It replaced the MIG that held ${key}, which is gone for good.`,
      })
      return
    }
    undoToast({
      title,
      onUndo: () => void undoRestore(mig.id, deletedAt),
    })
  }

  const runConfirm = async () => {
    if (!confirm) return
    if (confirm.kind === "purge") await purgeFromTrash(confirm.id)
    else await emptyTrash()
    setConfirm(null)
    refresh()
  }

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4 p-6 xl:max-w-4xl 2xl:max-w-5xl">
      <PageBreadcrumb
        crumbs={[
          { label: "MIGs", href: hashFor({ name: "home" }) },
          { label: "Trash" },
        ]}
      />
      <div className="-mt-3 flex flex-wrap items-center gap-2">
        <h1 className="mr-auto text-base font-semibold tracking-tight">
          Trash
        </h1>
        {items.length > 0 && (
          <Button
            variant="destructive"
            size="sm"
            onClick={() => setConfirm({ kind: "empty" })}
          >
            <TrashIcon data-icon="inline-start" aria-hidden />
            Empty trash
          </Button>
        )}
      </div>

      {status === "ready" && items.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <TrashIcon aria-hidden />
            </EmptyMedia>
            <EmptyTitle>Trash is empty</EmptyTitle>
            <EmptyDescription>
              MIGs you delete from the{" "}
              <a href={hashFor({ name: "home" })}>home list</a> land here, where
              you can restore or permanently delete them.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : items.length > 0 ? (
        <table
          className="w-full border-separate border-spacing-0 text-sm"
          aria-label="Trashed MIGs"
        >
          <thead>
            <tr className="text-left text-xs text-muted-foreground">
              <th
                scope="col"
                className="border-b border-border px-2 py-1.5 font-medium"
              >
                Name
              </th>
              <th
                scope="col"
                className="border-b border-border px-2 py-1.5 font-medium"
              >
                Version
              </th>
              <th
                scope="col"
                className="border-b border-border px-2 py-1.5 font-medium"
              >
                Message
              </th>
              <th
                scope="col"
                className="border-b border-border px-2 py-1.5 font-medium"
              >
                Deleted
              </th>
              <th
                scope="col"
                className="border-b border-border px-2 py-1.5 font-medium"
              >
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => {
              const { mig, deletedAt } = item
              return (
                <tr key={mig.id} className="hover:bg-muted">
                  <td className="border-b border-border px-2 py-1.5 font-medium">
                    {mig.name}
                  </td>
                  <td className="border-b border-border px-2 py-1.5">
                    {mig.version}
                  </td>
                  <td className="border-b border-border px-2 py-1.5 text-muted-foreground">
                    {mig.messageIdentifier}
                  </td>
                  <td className="border-b border-border px-2 py-1.5 whitespace-nowrap text-muted-foreground">
                    {formatLocalDateTime(deletedAt)}
                  </td>
                  <td className="border-b border-border px-2 py-1.5">
                    <div className="flex items-center justify-end gap-1">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void restore(item)}
                      >
                        <ArrowCounterClockwiseIcon
                          data-icon="inline-start"
                          aria-hidden
                        />
                        Restore
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Delete ${mig.name} ${mig.version} permanently`}
                        onClick={() =>
                          setConfirm({
                            kind: "purge",
                            id: mig.id,
                            label: `${mig.name} ${mig.version}`,
                          })
                        }
                      >
                        <TrashIcon aria-hidden />
                      </Button>
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      ) : null}

      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={
          confirm?.kind === "empty"
            ? `Empty the trash (${items.length})?`
            : "Delete this MIG permanently?"
        }
        description={
          confirm?.kind === "empty"
            ? "This permanently deletes every MIG in the trash. This cannot be undone."
            : `“${confirm?.kind === "purge" ? confirm.label : ""}” will be permanently deleted. This cannot be undone.`
        }
        confirmLabel="Delete permanently"
        destructive
        onConfirm={() => void runConfirm()}
      />
    </div>
  )
}
