import { SignpostIcon } from "@phosphor-icons/react"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { hashFor } from "./routes"

/**
 * An address that is no route at all — a mistyped one, or a link cut off
 * mid-escape. Distinct from "Message not found", which is a well-formed message
 * code the loaded e-Repository happens not to hold.
 */
export function NotFoundScreen({ hash }: { hash: string }) {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-2 p-6 xl:max-w-4xl">
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <SignpostIcon aria-hidden />
          </EmptyMedia>
          {/* `EmptyTitle` renders a div; this is the route's only heading. */}
          <EmptyTitle role="heading" aria-level={1}>
            Page not found
          </EmptyTitle>
          <EmptyDescription>
            Nothing lives at <code className="break-all">#{hash}</code>. Go to
            your <a href={hashFor({ name: "home" })}>MIGs</a> or the{" "}
            <a href={hashFor({ name: "browse" })}>e-Repository</a>.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    </div>
  )
}
