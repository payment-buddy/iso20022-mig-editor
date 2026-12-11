import type { DuplicateResolution } from "@/core/mig/importDuplicates"
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"

/**
 * Resolution prompt for a MIG import that collides with existing MIGs.
 * Lists the duplicates and offers Skip / Upload as new /
 * Overwrite; Esc or Cancel aborts the whole import. `duplicates` are display
 * labels (e.g. "EPC 1.0").
 */
export function ImportDuplicateDialog({
  open,
  onOpenChange,
  duplicates,
  onResolve,
  onMerge,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  duplicates: string[]
  onResolve: (resolution: DuplicateResolution) => void
  /** Provided only when a single same-family duplicate can be merged. */
  onMerge?: (() => void) | undefined
}) {
  const n = duplicates.length
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      {/* Wider than the default — it lists the colliding MIGs and carries five
          buttons. The width has to be overridden on the component's own
          `data-[size=default]:` selectors: a plain `max-w-md` neither wins on
          specificity nor is merged away by tailwind-merge. */}
      <AlertDialogContent className="data-[size=default]:max-w-md data-[size=default]:sm:max-w-md">
        <AlertDialogHeader>
          <AlertDialogTitle>
            {n === 1 ? "A MIG already exists" : `${n} MIGs already exist`}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {n === 1
              ? "This MIG is already stored:"
              : "These MIGs are already stored:"}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <ul className="max-h-40 list-disc overflow-auto pl-5 text-xs/relaxed">
          {duplicates.map((label) => (
            <li key={label}>{label}</li>
          ))}
        </ul>
        <p className="text-xs/relaxed text-muted-foreground">
          {onMerge
            ? "Skip them, merge changes, upload as a new version, or overwrite?"
            : null}
          {!onMerge
            ? "Skip them, upload as a new version, or overwrite the stored ones?"
            : null}
        </p>

        {/* Every button here dismisses the dialog, so all of them are
            `AlertDialogCancel` — the wrapper around Base UI's `Close`, which is
            what makes the choice dismiss. (`AlertDialogAction` is a plain
            button and would leave the dialog open.) Only Overwrite is
            variant-marked: which resolution is right depends on what the user
            meant by the import, so none of the others is recommended over the
            rest — but one of them destroys stored work. */}
        <AlertDialogFooter className="flex-wrap">
          <AlertDialogCancel variant="ghost" size="sm">
            Cancel
          </AlertDialogCancel>
          <AlertDialogCancel
            variant="outline"
            size="sm"
            onClick={() => onResolve("skip")}
          >
            {/* "Skip existing", not "Skip": next to Cancel, a bare "Skip"
                reads as skipping the import, when it in fact proceeds with
                everything that *isn't* a duplicate. */}
            Skip existing
          </AlertDialogCancel>
          {onMerge && (
            <AlertDialogCancel variant="outline" size="sm" onClick={onMerge}>
              Merge…
            </AlertDialogCancel>
          )}
          <AlertDialogCancel
            variant="outline"
            size="sm"
            onClick={() => onResolve("new")}
          >
            Upload as new
          </AlertDialogCancel>
          <AlertDialogCancel
            variant="destructive"
            size="sm"
            onClick={() => onResolve("overwrite")}
          >
            Overwrite
          </AlertDialogCancel>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
