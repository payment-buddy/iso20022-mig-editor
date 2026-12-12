import { useEffect, useRef, useState, type ReactNode } from "react"
import {
  ArrowClockwiseIcon,
  DesktopIcon,
  GithubLogoIcon,
  HouseIcon,
  MoonIcon,
  SunIcon,
} from "@phosphor-icons/react"
import { Button, buttonVariants } from "@/components/ui/button"
import { Toaster } from "@/components/ui/toast"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useTheme } from "@/components/theme-provider"
import { reloadPage } from "@/lib/reload"
import { cn } from "@/lib/utils"
import { watchForUpdate } from "./appUpdate"
import { hashFor, type Route } from "./routes"
import { ShortcutOverlay } from "./ShortcutOverlay"

/** Project source — opened from the header GitHub link. */
const GITHUB_URL = "https://github.com/payment-buddy/iso20022-mig-editor"

/**
 * The two places everything else hangs off. Each owns a section: the routes
 * listed are the screens reached from it, so the header always says which half
 * of the app you are in, and its link is the way back to that half's top.
 */
const SECTIONS: {
  label: string
  top: Route
  routes: readonly Route["name"][]
}[] = [
  {
    label: "MIGs",
    top: { name: "home" },
    routes: ["home", "mig", "history", "compare", "merge", "trash"],
  },
  {
    label: "e-Repository",
    top: { name: "browse" },
    routes: ["browse", "message"],
  },
]

export function AppShell({
  children,
  headerExtra,
  route,
}: {
  children: ReactNode
  /** The control at the centre of the header (global search). */
  headerExtra?: ReactNode
  /** The current route — marks the primary nav. */
  route?: Route | undefined
}) {
  const mainRef = useRef<HTMLElement>(null)

  return (
    // `Toaster` mounts the toast provider plus a portalled viewport, so any
    // screen under the shell can raise a toast without wiring one up itself.
    // `TooltipProvider` does the same for hover hints: one shared open delay for
    // the whole app, long enough not to fire on a pointer merely crossing a
    // control, short enough to beat the browser's own ~1s `title` popup.
    <Toaster>
      <TooltipProvider delay={350}>
        <div className="flex min-h-svh flex-col">
          {/* Keyboard users can jump past the header to the page content. */}
          {/* A button, not an `href="#main-content"` link: the hash is the
              router's, and a fragment link would navigate to a route named
              "main-content" instead of moving focus. */}
          <button
            type="button"
            onClick={() => mainRef.current?.focus()}
            className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:border focus:border-border focus:bg-background focus:px-3 focus:py-1.5 focus:text-sm focus:shadow-lg focus:ring-2 focus:ring-ring/40"
          >
            Skip to main content
          </button>
          {/* Three columns, the outer two equal (`1fr`), so the middle one —
              global search — sits at the true centre of the bar whatever the
              two clusters weigh. When the bar is too narrow for that, `1fr`
              still never shrinks below its content: the search slides off
              centre rather than under the nav. */}
          <header className="sticky top-0 z-10 grid h-12 grid-cols-[1fr_auto_1fr] items-center gap-2 border-b border-border bg-background px-4 sm:gap-3">
            {/* `nowrap`, or the grid would take the name's wrapped width as
                this column's minimum and break it over several lines. */}
            <div className="flex items-center gap-2 whitespace-nowrap sm:gap-3">
              <a
                href={hashFor({ name: "home" })}
                className="flex items-center gap-2 font-semibold tracking-tight outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
              >
                <HouseIcon
                  className="size-4 text-muted-foreground"
                  aria-hidden
                />
                {/* The name shows only where the bar has room for it *and* a
                    centred search (`lg`); below that the icon stands alone. */}
                <span className="max-lg:sr-only">ISO 20022 MIG Editor</span>
              </a>

              <nav aria-label="Primary" className="flex items-center gap-1">
                {SECTIONS.map(({ label, top, routes }) => {
                  const inSection = !!route && routes.includes(route.name)
                  // "page" only on the section's own top screen; deeper screens
                  // mark the section they belong to without claiming to be it.
                  const current =
                    route?.name === top.name ? "page" : inSection || undefined
                  return (
                    <a
                      key={label}
                      href={hashFor(top)}
                      aria-current={current}
                      className="rounded-md px-2 py-1 text-sm text-muted-foreground no-underline outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/30 aria-[current]:bg-muted aria-[current]:font-medium aria-[current]:text-foreground"
                    >
                      {label}
                    </a>
                  )
                })}
              </nav>
            </div>

            <div className="flex items-center justify-center">
              {headerExtra}
            </div>

            <div className="flex items-center justify-end gap-2">
              <UpdateButton />
              <Tooltip>
                <TooltipTrigger
                  render={
                    <a
                      href={GITHUB_URL}
                      target="_blank"
                      rel="noreferrer"
                      aria-label="View source on GitHub"
                      className={cn(
                        buttonVariants({ variant: "ghost", size: "icon" })
                      )}
                    >
                      <GithubLogoIcon aria-hidden />
                    </a>
                  }
                />
                <TooltipContent>View source on GitHub</TooltipContent>
              </Tooltip>
              <ThemeToggle />
            </div>
          </header>

          <main
            ref={mainRef}
            id="main-content"
            tabIndex={-1}
            className="min-h-0 flex-1 outline-none"
          >
            {children}
          </main>

          {/* `?` opens the shortcut reference anywhere in the app. */}
          <ShortcutOverlay />
        </div>
      </TooltipProvider>
    </Toaster>
  )
}

/**
 * Appears once a newer build of the app is being served than the one this tab
 * runs, and reloads into it. Nothing is lost by pressing it — edits are saved
 * as they are made — and nothing breaks by ignoring it.
 */
function UpdateButton() {
  const [available, setAvailable] = useState(false)
  useEffect(() => watchForUpdate(() => setAvailable(true)), [])

  if (!available) return null
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            onClick={reloadPage}
            aria-label="Reload to update"
          >
            <ArrowClockwiseIcon data-icon="inline-start" aria-hidden />
            {/* The icon alone where the bar is narrow. */}
            <span className="max-sm:sr-only">Update</span>
          </Button>
        }
      />
      <TooltipContent>
        A new version is available — reload to update
      </TooltipContent>
    </Tooltip>
  )
}

function ThemeToggle() {
  const { theme, setTheme } = useTheme()
  const next =
    theme === "system" ? "light" : theme === "light" ? "dark" : "system"
  const Icon =
    theme === "system" ? DesktopIcon : theme === "light" ? SunIcon : MoonIcon

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setTheme(next)}
            aria-label={`Theme: ${theme}. Switch to ${next}.`}
          >
            <Icon aria-hidden />
          </Button>
        }
      />
      <TooltipContent>
        Theme: {theme} — click for {next}
      </TooltipContent>
    </Tooltip>
  )
}
