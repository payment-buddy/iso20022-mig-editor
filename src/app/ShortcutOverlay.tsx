import { useState } from "react"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { KeyCombo } from "@/components/key-combo"
import { Kbd } from "@/components/ui/kbd"
import { activeBindings, useKeymap } from "./keymap"

/**
 * The `?` shortcut reference (spec §3.10): a dialog listing every currently
 * registered key binding, grouped by scope. The list is a live snapshot of the
 * keymap registry, so screens contribute their own bindings automatically —
 * which is why the MIG list shows far less than the editor does.
 */
export function ShortcutOverlay() {
  const [open, setOpen] = useState(false)

  useKeymap([
    {
      combo: "?",
      description: "Show keyboard shortcuts",
      group: "Global",
      // Kept out of its own list: you are already looking at the dialog, and
      // on shortcut-poor screens it would be half the content.
      hidden: true,
      onTrigger: () => setOpen(true),
    },
  ])

  // Snapshot on render — the dialog opens on a fresh render, so this is the
  // registry as of opening (including this screen's bindings).
  const groups = new Map<string, { combo: string; description: string }[]>()
  if (open) {
    for (const b of activeBindings()) {
      const list = groups.get(b.group)
      const entry = { combo: b.combo, description: b.description }
      if (list) list.push(entry)
      else groups.set(b.group, [entry])
    }
  }
  // The tree's own navigation keys are documented statically (they live in
  // treeKeymap, not the registry) — so only mention them when a tree is up.
  const hasTree = groups.has("Tree")

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {/* Taller and wider than the default, and scrolls: the list grows with
          however many bindings the current screen registers. */}
      <DialogContent className="max-h-[80svh] max-w-md overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          {[...groups.entries()].map(([group, bindings]) => (
            <div key={group}>
              <h3 className="text-[0.625rem] font-medium tracking-wide text-muted-foreground uppercase">
                {group}
              </h3>
              <dl className="mt-1 flex flex-col gap-0.5">
                {bindings.map((b, i) => (
                  <div
                    key={`${b.combo}-${i}`}
                    className="flex items-baseline justify-between gap-4 text-sm"
                  >
                    <dt>{b.description}</dt>
                    <dd>
                      <KeyCombo combo={b.combo} />
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </div>
        {hasTree && (
          <p className="text-xs text-muted-foreground">
            Tree navigation: ↑/↓ move, ←/→ collapse/expand, Space toggle,{" "}
            <Kbd>*</Kbd> expand subtree, Home/End, PageUp/PageDown. Tab to the
            divider between the tree and the details, then ←/→ to resize.
          </p>
        )}
      </DialogContent>
    </Dialog>
  )
}
