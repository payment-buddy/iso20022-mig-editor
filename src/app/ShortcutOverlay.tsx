import { useState } from "react"
import { Dialog } from "radix-ui"
import { activeBindings, formatCombo, useKeymap } from "./keymap"

/**
 * The `?` shortcut reference (spec §3.10): a dialog listing every currently
 * registered key binding, grouped by scope. The list is a live snapshot of the
 * keymap registry, so screens contribute their own bindings automatically.
 */
export function ShortcutOverlay() {
  const [open, setOpen] = useState(false)

  useKeymap([
    {
      combo: "?",
      description: "Show keyboard shortcuts",
      group: "Global",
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

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed top-1/2 left-1/2 z-50 max-h-[80svh] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg border border-border bg-background p-4 shadow-lg outline-none"
        >
          <Dialog.Title className="text-sm font-semibold">
            Keyboard shortcuts
          </Dialog.Title>
          <div className="mt-3 flex flex-col gap-3">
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
                        <kbd className="rounded-sm border border-border bg-muted px-1.5 py-0.5 font-sans text-xs">
                          {formatCombo(b.combo)}
                        </kbd>
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            ))}
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            Tree navigation: ↑/↓ move, ←/→ collapse/expand, Space toggle,{" "}
            <kbd>*</kbd> expand subtree, Home/End, PageUp/PageDown.
          </p>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
