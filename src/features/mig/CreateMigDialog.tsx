import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type SyntheticEvent,
} from "react"
import { CodeBadge } from "@/components/badges"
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
import { getMigKey, migNameProblem, newMigId } from "@/core/mig/migKey"
import { findMessages } from "@/core/search/findMessages"
import { loadAllMigs, saveMig } from "@/core/storage/migStore"
import type { ERepository, MessageDefinition } from "@/core/types/types"
import { navigate } from "@/app/routes"

const inputClass =
  "h-8 rounded-md border border-border bg-transparent px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"

/** The message version a new MIG implements. */
interface Target {
  messageIdentifier: string
  /** Message family code (e.g. `pacs.008`) used for the default MIG name. */
  shortCode: string
}

/**
 * Create an empty MIG for a message. Defaults Name to `MIG-<shortCode>` (e.g.
 * `MIG-pacs.008`) and Version to `1.0-DRAFT`; on save persists (storing the exact
 * `messageIdentifier`) and navigates to the new MIG's editor.
 *
 * Opened from a message page the message is given. Opened from the MIG list it
 * isn't, so the dialog starts on a picker over `repo` instead — creating a MIG
 * shouldn't require knowing to browse to its message first.
 */
export function CreateMigDialog({
  open,
  onOpenChange,
  ...source
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
} & (Target | { repo: ERepository })) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* Wide enough for the picker's rows: a message name, its identifier
          and its business area side by side, without truncating the name. */}
      <DialogContent className="sm:max-w-2xl">
        {/* Content unmounts on close, so each open starts from fresh defaults
            (and, without a given message, back on the picker). */}
        <CreateMigBody source={source} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}

function CreateMigBody({
  source,
  onClose,
}: {
  source: Target | { repo: ERepository }
  onClose: () => void
}) {
  const repo = "repo" in source ? source.repo : null
  const [target, setTarget] = useState<Target | null>(
    "repo" in source ? null : source
  )

  return (
    <>
      <DialogHeader>
        <DialogTitle>New Message Implementation Guide</DialogTitle>
        <DialogDescription>
          {target ? (
            <>
              For <code>{target.messageIdentifier}</code>
              {repo && (
                <>
                  {" · "}
                  <button
                    type="button"
                    onClick={() => setTarget(null)}
                    className="rounded-sm text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/30"
                  >
                    Change message
                  </button>
                </>
              )}
            </>
          ) : (
            "Choose the message this MIG implements."
          )}
        </DialogDescription>
      </DialogHeader>
      {target ? (
        <CreateMigForm
          messageIdentifier={target.messageIdentifier}
          shortCode={target.shortCode}
          onClose={onClose}
        />
      ) : (
        repo && (
          <MessagePicker
            repo={repo}
            onPick={(message) =>
              setTarget({
                messageIdentifier: message.identifier,
                shortCode: message.shortCode,
              })
            }
          />
        )
      )}
    </>
  )
}

/** How many matches the picker lists at first… */
const PICKER_INITIAL = 50
/** …and how many each "Show more" adds. */
const PICKER_STEP = 100

/**
 * A filter box over every message version (the combobox-with-listbox pattern:
 * focus stays in the input, arrows move the active option, Enter takes it).
 */
function MessagePicker({
  repo,
  onPick,
}: {
  repo: ERepository
  onPick: (message: MessageDefinition) => void
}) {
  const [query, setQuery] = useState("")
  const [active, setActive] = useState(0)
  const [limit, setLimit] = useState(PICKER_INITIAL)
  const inputRef = useRef<HTMLInputElement>(null)
  const inputId = useId()
  const listId = useId()
  const optionId = (i: number) => `${listId}-${i}`

  // One more than is shown, which is how the picker knows there is more.
  const found = useMemo(
    () => findMessages(repo, query, limit + 1),
    [repo, query, limit]
  )
  const hasMore = found.length > limit
  const choices = hasMore ? found.slice(0, limit) : found

  const showMore = () => setLimit((n) => n + PICKER_STEP)

  const moveTo = (i: number) => {
    // Arrowing past the last row shown loads the next page and lands on its
    // first row, so the list never dead-ends under the keyboard.
    if (i >= choices.length && hasMore) showMore()
    else i = Math.min(choices.length - 1, i)
    setActive(Math.max(0, i))
    followActive.current = true
  }

  // Keep the row the keyboard moved to in view. An effect, not a call in
  // `moveTo`: that row may only exist once the next page has rendered. Hover
  // moves the active row too, and must not scroll the list under the pointer.
  const followActive = useRef(false)
  const activeId = `${listId}-${active}`
  useEffect(() => {
    if (!followActive.current) return
    followActive.current = false
    // Optional call: jsdom has no layout, and so no `scrollIntoView`.
    document.getElementById(activeId)?.scrollIntoView?.({ block: "nearest" })
  }, [activeId, choices.length])

  const handleKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault()
        moveTo(active + 1)
        break
      case "ArrowUp":
        e.preventDefault()
        moveTo(active - 1)
        break
      case "Enter":
        e.preventDefault()
        if (choices[active]) onPick(choices[active].message)
        break
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-col gap-1">
        <label htmlFor={inputId} className="text-xs font-medium">
          Message
        </label>
        <input
          id={inputId}
          ref={inputRef}
          role="combobox"
          aria-expanded
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={choices[active] ? optionId(active) : undefined}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setActive(0)
            setLimit(PICKER_INITIAL)
          }}
          onKeyDown={handleKeyDown}
          placeholder="Name or code, e.g. pacs.008"
          autoComplete="off"
          autoFocus
          className={inputClass}
        />
      </div>
      {choices.length === 0 ? (
        <p className="py-4 text-center text-xs text-muted-foreground">
          No message matches “{query}”.
        </p>
      ) : (
        <ul
          id={listId}
          role="listbox"
          aria-label="Messages"
          className="max-h-80 overflow-y-auto rounded-md border border-border p-1"
        >
          {choices.map(({ message, areaName }, i) => (
            <li
              key={message.identifier}
              id={optionId(i)}
              role="option"
              aria-selected={i === active}
              onClick={() => onPick(message)}
              onPointerMove={() => setActive(i)}
              className="flex cursor-pointer items-center gap-1.5 rounded-sm px-1.5 py-1 aria-selected:bg-muted"
            >
              <span
                title={message.name}
                className="min-w-0 truncate font-mono text-xs"
              >
                {message.name}
              </span>
              <CodeBadge className="shrink-0">{message.identifier}</CodeBadge>
              <span className="ml-auto hidden shrink-0 text-xs text-muted-foreground sm:inline">
                {areaName}
              </span>
            </li>
          ))}
        </ul>
      )}
      {hasMore && (
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">
            Showing the first {choices.length} — type to narrow it down.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              showMore()
              // Back to the input, where the arrow keys live.
              inputRef.current?.focus()
            }}
          >
            Show more
          </Button>
        </div>
      )}
    </div>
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
    const problem = migNameProblem(trimmedName, trimmedVersion)
    if (problem) {
      setError(problem)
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
    <form
      onSubmit={(e) => void handleSubmit(e)}
      className="flex flex-col gap-3"
    >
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
