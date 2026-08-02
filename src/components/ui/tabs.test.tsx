// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest"
import { afterEach, describe, expect, it } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./tabs"

afterEach(cleanup)

function Fixture(props: { orientation?: "horizontal" | "vertical" }) {
  return (
    <Tabs defaultValue="one" {...props}>
      <TabsList activateOnFocus>
        <TabsTrigger value="one">One</TabsTrigger>
        <TabsTrigger value="two">Two</TabsTrigger>
      </TabsList>
      <TabsContent value="one">First panel</TabsContent>
      <TabsContent value="two">Second panel</TabsContent>
    </Tabs>
  )
}

describe("Tabs", () => {
  it("forwards orientation to the primitive, not just to the style hook", async () => {
    render(<Fixture orientation="vertical" />)
    const user = userEvent.setup()

    // The wrapper used to destructure `orientation` away, leaving Base UI
    // horizontal: the data attribute said vertical while the keys disagreed.
    expect(screen.getByRole("tablist")).toHaveAttribute(
      "aria-orientation",
      "vertical"
    )

    screen.getByRole("tab", { name: "One" }).focus()
    await user.keyboard("{ArrowDown}")
    expect(screen.getByRole("tab", { name: "Two" })).toHaveFocus()
  })

  it("navigates a horizontal tab list with left/right", async () => {
    render(<Fixture />)
    const user = userEvent.setup()

    screen.getByRole("tab", { name: "One" }).focus()
    await user.keyboard("{ArrowRight}")
    expect(screen.getByRole("tab", { name: "Two" })).toHaveFocus()
    expect(screen.getByRole("tabpanel")).toHaveTextContent("Second panel")
  })

  it("keeps the open panel focusable, so its focus ring has to survive", async () => {
    render(<Fixture />)
    const user = userEvent.setup()

    // Base UI puts the open panel in the tab order; tabbing off the trigger
    // lands there rather than skipping to the next widget.
    screen.getByRole("tab", { name: "One" }).focus()
    await user.tab()

    const panel = screen.getByRole("tabpanel")
    expect(panel).toHaveAttribute("tabindex", "0")
    expect(panel).toHaveFocus()
    expect(panel.className).toMatch(/focus-visible:ring/)
  })
})
