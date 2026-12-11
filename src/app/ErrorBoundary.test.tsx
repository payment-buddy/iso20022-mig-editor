// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { ErrorBoundary } from "./ErrorBoundary"
import { RouteView } from "./RouteView"
import { parseHash } from "./routes"
import { useRoute } from "./useRoute"

/** A screen that throws for as long as the hash says `#boom`. */
function Screen() {
  const route = useRoute()
  if (route.name === "notFound" && route.hash === "boom") {
    throw new Error("the screen broke")
  }
  return <p>fine at {window.location.hash || "#"}</p>
}

function renderGuarded() {
  return render(
    <ErrorBoundary>
      <Screen />
    </ErrorBoundary>
  )
}

beforeEach(() => {
  // React logs every caught render error; keep the run's output readable.
  vi.spyOn(console, "error").mockImplementation(() => {})
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  window.history.replaceState(null, "", "#")
})

describe("ErrorBoundary", () => {
  it("renders its children when nothing throws", () => {
    renderGuarded()
    expect(screen.getByText("fine at #")).toBeInTheDocument()
  })

  it("shows the error and a way out instead of a blank page", () => {
    window.history.replaceState(null, "", "#boom")
    renderGuarded()
    expect(
      screen.getByRole("heading", { name: /something went wrong/i })
    ).toBeInTheDocument()
    expect(screen.getByText("the screen broke")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /reload/i })).toBeInTheDocument()
  })

  it("Go home leaves the broken route and shows the app again", async () => {
    window.history.replaceState(null, "", "#boom")
    renderGuarded()

    await userEvent.click(screen.getByRole("button", { name: /go home/i }))

    expect(await screen.findByText("fine at #")).toBeInTheDocument()
    expect(
      screen.queryByRole("heading", { name: /something went wrong/i })
    ).not.toBeInTheDocument()
  })

  it("clears on any navigation, so Back works too", async () => {
    window.history.replaceState(null, "", "#boom")
    renderGuarded()
    expect(screen.getByRole("heading")).toHaveTextContent(/went wrong/i)

    window.location.hash = "#trash"
    expect(await screen.findByText("fine at #trash")).toBeInTheDocument()
  })
})

describe("a link that can't be decoded", () => {
  it("lands on Page not found rather than throwing", () => {
    // `#mig/100%` used to throw `URIError` out of the router, with nothing to
    // catch it. Rendered without a boundary: it must not need one.
    render(
      <RouteView
        route={parseHash("#mig/100%")}
        repo={{ businessAreas: [] }}
        onUpdateRepository={vi.fn()}
      />
    )
    expect(
      screen.getByRole("heading", { name: /page not found/i })
    ).toBeInTheDocument()
    expect(screen.getByText("#mig/100%")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "MIGs" })).toHaveAttribute(
      "href",
      "#"
    )
    expect(screen.getByRole("link", { name: "e-Repository" })).toHaveAttribute(
      "href",
      "#browse"
    )
    expect(document.title).toMatch(/^Page not found · /)
  })
})
