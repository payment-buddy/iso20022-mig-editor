import { Component, type ErrorInfo, type ReactNode } from "react"
import {
  ArrowClockwiseIcon,
  HouseIcon,
  WarningIcon,
} from "@phosphor-icons/react"
import { Button } from "@/components/ui/button"
import { reloadPage } from "@/lib/reload"
import { hashFor, ROUTE_REPLACED_EVENT } from "./routes"

/**
 * Catches a render error below it and shows a way out instead of a blank page.
 * Same layout as the recovery screen, but nothing here suggests the stored data
 * is at fault — a screen threw, so the offer is to leave it.
 *
 * Leaving the route clears the error (Back works too), so one broken screen
 * doesn't take the rest of the app with it.
 */
export class ErrorBoundary extends Component<
  { children: ReactNode },
  { error: unknown }
> {
  state: { error: unknown } = { error: null }

  static getDerivedStateFromError(error: unknown) {
    return { error }
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error("Unhandled error while rendering:", error, info)
  }

  componentDidMount() {
    window.addEventListener("hashchange", this.reset)
    window.addEventListener(ROUTE_REPLACED_EVENT, this.reset)
  }

  componentWillUnmount() {
    window.removeEventListener("hashchange", this.reset)
    window.removeEventListener(ROUTE_REPLACED_EVENT, this.reset)
  }

  reset = () => {
    if (this.state.error !== null) this.setState({ error: null })
  }

  goHome = () => {
    const home = hashFor({ name: "home" })
    // Already home: no `hashchange` will come, so retry the render directly.
    if ((window.location.hash || "#") === home) this.reset()
    else window.location.hash = home
  }

  render() {
    const { error } = this.state
    if (error === null) return this.props.children

    const message = error instanceof Error ? error.message : String(error)
    return (
      <div className="mx-auto flex min-h-[60svh] max-w-lg flex-col justify-center gap-4 p-6">
        <h1 className="flex items-center gap-2 text-base font-semibold tracking-tight">
          <WarningIcon
            className="size-5 shrink-0 text-destructive"
            aria-hidden
          />
          Something went wrong
        </h1>
        <p className="text-sm text-muted-foreground">
          This screen hit an unexpected error and couldn’t be shown. Your MIGs
          are saved as you edit, so nothing stored was lost.
        </p>
        {message && (
          <p className="rounded-md border border-border bg-muted/40 px-3 py-2 font-mono text-xs break-words text-muted-foreground">
            {message}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={this.goHome}>
            <HouseIcon data-icon="inline-start" aria-hidden />
            Go home
          </Button>
          <Button variant="outline" size="sm" onClick={reloadPage}>
            <ArrowClockwiseIcon data-icon="inline-start" aria-hidden />
            Reload
          </Button>
        </div>
      </div>
    )
  }
}
