import type { ReactNode, Ref } from "react"
import { MagnifyingGlassIcon } from "@phosphor-icons/react"
import { AccentBadge } from "@/components/badges"

export function FilterInput({
  ref,
  value,
  onChange,
  label,
}: {
  ref: Ref<HTMLInputElement>
  value: string
  onChange: (v: string) => void
  label: string
}) {
  return (
    <div className="relative">
      <MagnifyingGlassIcon
        className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden
      />
      <input
        ref={ref}
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={`${label}…  ( / )`}
        aria-label={label}
        className="h-8 w-full rounded-md border border-border bg-transparent pr-2 pl-8 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
      />
    </div>
  )
}

/** "A MIG exists for this" — the one accent-coloured marker in the browser. */
export function MigBadge({ children = "MIG" }: { children?: ReactNode }) {
  return <AccentBadge>{children}</AccentBadge>
}
