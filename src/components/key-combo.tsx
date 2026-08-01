import { Fragment } from "react"
import { Kbd, KbdGroup } from "@/components/ui/kbd"
import { comboKeys } from "@/app/keymap"

/**
 * A key combo as one boxed key per keystroke, joined by "+": "Ctrl + Shift + Z"
 * on Windows, "⌘ + ⇧ + Z" on a Mac (`comboKeys` picks the platform's names).
 * The separators are decorative, so a screen reader hears just the keys.
 */
export function KeyCombo({
  combo,
  className,
}: {
  combo: string
  className?: string
}) {
  return (
    <KbdGroup className={className}>
      {comboKeys(combo).map((key, i) => (
        // Keys repeat ("mod++" → Ctrl, +), so index the React key.
        <Fragment key={`${key}-${i}`}>
          {i > 0 && (
            // On a tooltip's inverted surface the muted grey would all but
            // vanish, so the separator follows the popup's own text colour.
            <span
              aria-hidden
              className="text-[0.625rem] text-muted-foreground in-data-[slot=tooltip-content]:text-background/60"
            >
              +
            </span>
          )}
          <Kbd>{key}</Kbd>
        </Fragment>
      ))}
    </KbdGroup>
  )
}
