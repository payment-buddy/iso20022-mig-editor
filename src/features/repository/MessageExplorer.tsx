import { useEffect, useMemo, useRef, useState } from "react"
import {
  CheckIcon,
  ExportIcon,
  FileDashedIcon,
  PlusIcon,
} from "@phosphor-icons/react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { CreateMigDialog } from "@/features/mig/CreateMigDialog"
import {
  resolveMessage,
  type ResolvedMessage,
} from "@/core/erepository/resolveMessage"
import type {
  Constraint,
  ERepository,
  MessageElement,
} from "@/core/types/types"
import { projectMig } from "@/core/mig/projectMig"
import { parseNodeRef } from "@/core/model/path"
import { hashFor } from "@/app/routes"
import { cn } from "@/lib/utils"
import { DetailPanel, Field } from "@/components/ui/detail-panel"
import { TreeView, type TreeViewHandle } from "@/features/tree/TreeView"
import { downloadMessageYaml } from "./downloadMessage"

/** Read-only message explorer (bare minimum) with a detail panel. */
export function MessageExplorer({
  repo,
  code,
  selectPath,
}: {
  repo: ERepository
  code: string
  /** xmlPath to select on mount — a deep link from global search. */
  selectPath?: string
}) {
  const resolved = resolveMessage(repo, code)

  if (!resolved) {
    return (
      <div className="mx-auto flex max-w-3xl flex-col gap-2 p-6 xl:max-w-4xl">
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FileDashedIcon aria-hidden />
            </EmptyMedia>
            {/* `EmptyTitle` renders a div; this is the route's only heading,
                so keep it one for screen readers. */}
            <EmptyTitle role="heading" aria-level={1}>
              Message not found
            </EmptyTitle>
            <EmptyDescription>
              No message matches “{code}”. Try the{" "}
              <a href={hashFor({ name: "browse" })}>e-Repository browser</a>.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </div>
    )
  }

  // Keyed by identifier so navigating to another message/version resets the tree.
  return (
    <MessageView
      key={resolved.current.identifier}
      resolved={resolved}
      selectPath={selectPath}
    />
  )
}

function MessageView({
  resolved,
  selectPath,
}: {
  resolved: ResolvedMessage
  selectPath?: string
}) {
  const { area, current, versions } = resolved
  // The explorer is a zero-layer projection — same tree as the MIG editor,
  // with no overlay in force.
  const projection = useMemo(() => projectMig(current, []), [current])
  const [createOpen, setCreateOpen] = useState(false)
  const treeRef = useRef<TreeViewHandle>(null)

  // Select the deep-linked element once the tree is mounted, and whenever the
  // target path changes (e.g. clicking another result for the same message).
  useEffect(() => {
    if (selectPath) treeRef.current?.select(selectPath)
  }, [selectPath])

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4 p-6 xl:max-w-6xl">
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-0.5">
          <p className="text-[0.625rem] font-medium tracking-wide text-muted-foreground uppercase">
            Message Definition
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-base font-semibold tracking-tight">
              {current.name}
            </h1>
            <Badge variant="muted" render={<code />}>
              {current.identifier}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">{area.name}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void downloadMessageYaml(current)}
          >
            <ExportIcon data-icon="inline-start" aria-hidden />
            Export YAML
          </Button>
          <Button size="sm" onClick={() => setCreateOpen(true)}>
            <PlusIcon data-icon="inline-start" aria-hidden />
            Create MIG
          </Button>
        </div>
      </div>

      <CreateMigDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        messageIdentifier={current.identifier}
        shortCode={current.shortCode}
      />

      {versions.length > 1 && (
        <div
          className="flex flex-wrap items-center gap-1"
          aria-label="Versions"
        >
          {versions.map((v) => {
            const isCurrent = v.identifier === current.identifier
            return (
              <a
                key={v.identifier}
                href={hashFor({ name: "message", code: v.identifier })}
                aria-current={isCurrent ? "page" : undefined}
                title={v.identifier}
                className={cn(
                  "rounded-md border px-2 py-0.5 text-xs no-underline outline-none focus-visible:ring-2 focus-visible:ring-ring/30",
                  isCurrent
                    ? "border-primary bg-primary/10 font-medium text-primary"
                    : "border-border text-muted-foreground hover:bg-muted"
                )}
              >
                {v.identifier.split(".").pop()}
              </a>
            )
          })}
        </div>
      )}

      <TreeView
        ref={treeRef}
        projection={projection}
        ariaLabel={`${current.name} structure`}
        renderDetail={(sel) =>
          sel?.kind === "constraint" ? (
            <ConstraintDetail constraint={sel.constraint} path={sel.path} />
          ) : sel ? (
            <ElementDetail element={sel.element} path={sel.path} />
          ) : null
        }
      />
    </div>
  )
}

function ConstraintDetail({
  constraint,
  path,
}: {
  constraint: Constraint
  path: string
}) {
  return (
    <DetailPanel label="Constraint details">
      <div className="flex items-center gap-1.5 font-medium">
        <CheckIcon className="size-3.5 text-muted-foreground" aria-hidden />
        {constraint.name}
      </div>
      <Field label="Kind">Constraint (rule)</Field>
      <Field label="XML path">
        <code className="text-xs">{parseNodeRef(path).path}</code>
      </Field>
      {constraint.definition && (
        <Field label="Definition">
          <span className="whitespace-pre-wrap">{constraint.definition}</span>
        </Field>
      )}
      {constraint.expression && (
        <Field label="Expression">
          <code className="text-xs break-words whitespace-pre-wrap">
            {constraint.expression}
          </code>
        </Field>
      )}
      {constraint.isoExpression && (
        <Field label="ISO expression">
          <code className="text-xs break-all whitespace-pre-wrap text-muted-foreground">
            {constraint.isoExpression}
          </code>
        </Field>
      )}
    </DetailPanel>
  )
}

function ElementDetail({
  element,
  path,
}: {
  element: MessageElement
  path: string
}) {
  const e = element
  const range = (lo: number | null, hi: number | null) =>
    lo != null || hi != null ? `${lo ?? "*"} … ${hi ?? "*"}` : null
  const length =
    range(e.minLength, e.maxLength) ??
    (e.length != null ? String(e.length) : null)
  const inclusive = range(e.minInclusive, e.maxInclusive)
  const digits =
    e.totalDigits != null || e.fractionDigits != null
      ? `${e.totalDigits ?? "—"} total, ${e.fractionDigits ?? "—"} fraction`
      : null

  return (
    <DetailPanel label="Element details">
      <div className="font-medium">{e.name}</div>
      <Field label={e.isAttribute ? "XML attribute" : "XML tag"}>
        <code className="text-xs">{e.xmlTag}</code>
      </Field>
      <Field label="XML path">
        <code className="text-xs">{path}</code>
      </Field>
      <Field label="Type">
        {e.type}
        {e.baseType && (
          <span className="text-muted-foreground"> ({e.baseType})</span>
        )}
      </Field>
      <Field label="Multiplicity">
        [{e.minOccurs}..{e.maxOccurs ?? "unbounded"}]
      </Field>
      {e.definition && (
        <Field label="Definition">
          <span className="whitespace-pre-wrap">{e.definition}</span>
        </Field>
      )}
      {length && <Field label="Length">{length}</Field>}
      {inclusive && <Field label="Inclusive range">{inclusive}</Field>}
      {digits && <Field label="Digits">{digits}</Field>}
      {e.pattern && (
        <Field label="Pattern">
          <code className="text-xs break-all">{e.pattern}</code>
        </Field>
      )}
      {e.codes.length > 0 && (
        <Field label={`Allowed values (${e.codes.length})`}>
          <div className="flex flex-wrap gap-1">
            {e.codes.map((c) => (
              <code
                key={c.codeName}
                title={c.definition}
                className="rounded-sm bg-muted px-1 text-[0.625rem]"
              >
                {c.codeName}
              </code>
            ))}
          </div>
        </Field>
      )}
      {e.examples.length > 0 && (
        <Field label="Examples">{e.examples.join(", ")}</Field>
      )}
    </DetailPanel>
  )
}
