// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { act, cleanup, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { ThemeProvider } from "@/components/theme-provider"
import { reloadPage } from "@/lib/reload"
import { AppShell } from "./AppShell"
import { watchForUpdate } from "./appUpdate"
import type { Route } from "./routes"

vi.mock("./appUpdate", () => ({ watchForUpdate: vi.fn(() => () => {}) }))
vi.mock("@/lib/reload", () => ({ reloadPage: vi.fn() }))

// jsdom doesn't implement matchMedia, which ThemeProvider reads.
beforeAll(() => {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
})

function renderShell(route?: Route) {
  return render(
    <ThemeProvider>
      <AppShell route={route}>
        <div>content</div>
      </AppShell>
    </ThemeProvider>
  )
}

afterEach(() => {
  cleanup()
  window.location.hash = ""
})

describe("AppShell", () => {
  it("renders the header and content slot", () => {
    renderShell()
    expect(
      screen.getByRole("link", { name: /ISO 20022 MIG Editor/i })
    ).toHaveAttribute("href", "#")
    expect(screen.getByText("content")).toBeInTheDocument()
  })

  it("skips to the main landmark without touching the route", async () => {
    window.location.hash = "#trash"
    renderShell()
    const user = userEvent.setup()

    // The skip control is the first tab stop on the page.
    await user.tab()
    const skip = screen.getByRole("button", { name: /skip to main content/i })
    expect(skip).toHaveFocus()

    await user.keyboard("{Enter}")
    expect(screen.getByRole("main")).toHaveFocus()
    // The hash belongs to the router: skipping must not navigate.
    expect(window.location.hash).toBe("#trash")
  })

  it("offers the two top-level destinations as primary navigation", () => {
    renderShell({ name: "home" })
    const nav = screen.getByRole("navigation", { name: "Primary" })
    expect(within(nav).getByRole("link", { name: "MIGs" })).toHaveAttribute(
      "href",
      "#"
    )
    expect(
      within(nav).getByRole("link", { name: "e-Repository" })
    ).toHaveAttribute("href", "#browse")
  })

  it("marks the current destination as the page", () => {
    renderShell({ name: "browse", tab: "sets" })
    const nav = screen.getByRole("navigation", { name: "Primary" })
    expect(
      within(nav).getByRole("link", { name: "e-Repository" })
    ).toHaveAttribute("aria-current", "page")
    expect(within(nav).getByRole("link", { name: "MIGs" })).not.toHaveAttribute(
      "aria-current"
    )
  })

  it("marks the section a deeper screen belongs to, without calling it the page", () => {
    const nav = () => screen.getByRole("navigation", { name: "Primary" })

    const { unmount } = renderShell({ name: "history", key: "EPC:1.0" })
    expect(within(nav()).getByRole("link", { name: "MIGs" })).toHaveAttribute(
      "aria-current",
      "true"
    )
    unmount()

    renderShell({ name: "message", code: "pacs.008" })
    expect(
      within(nav()).getByRole("link", { name: "e-Repository" })
    ).toHaveAttribute("aria-current", "true")
    expect(
      within(nav()).getByRole("link", { name: "MIGs" })
    ).not.toHaveAttribute("aria-current")
  })

  it("marks neither destination on a page that belongs to no section", () => {
    renderShell({ name: "notFound", hash: "trsh" })
    const nav = screen.getByRole("navigation", { name: "Primary" })
    for (const link of within(nav).getAllByRole("link")) {
      expect(link).not.toHaveAttribute("aria-current")
    }
  })

  it("does not render the update-repository action (it lives on the browser page)", () => {
    renderShell()
    expect(
      screen.queryByRole("button", { name: /update e-repository/i })
    ).not.toBeInTheDocument()
  })

  it("links to the project source on GitHub, next to the theme toggle (new tab)", () => {
    renderShell()
    const link = screen.getByRole("link", { name: /view source on github/i })
    expect(link).toHaveAttribute(
      "href",
      "https://github.com/payment-buddy/iso20022-mig-editor"
    )
    expect(link).toHaveAttribute("target", "_blank")
    expect(link).toHaveAttribute("rel", "noreferrer")
  })

  it("cycles the theme toggle system → light", async () => {
    renderShell()
    const toggle = screen.getByRole("button", { name: /theme: system/i })
    await userEvent.click(toggle)
    expect(
      screen.getByRole("button", { name: /theme: light/i })
    ).toBeInTheDocument()
  })

  it("offers a reload only once a newer build is being served", async () => {
    renderShell()
    expect(
      screen.queryByRole("button", { name: "Reload to update" })
    ).toBeNull()

    const announce = vi.mocked(watchForUpdate).mock.lastCall![0]
    act(() => announce())

    await userEvent.click(
      screen.getByRole("button", { name: "Reload to update" })
    )
    expect(reloadPage).toHaveBeenCalledOnce()
  })
})
