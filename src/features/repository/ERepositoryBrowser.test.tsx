// @vitest-environment jsdom
import "fake-indexeddb/auto"
import "@testing-library/jest-dom/vitest"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { deleteDatabase } from "@/core/storage/db"
import { saveMig } from "@/core/storage/migStore"
import type { ComponentProps } from "react"
import type {
  BusinessArea,
  ERepository,
  MessageDefinition,
} from "@/core/types/types"
import { useRoute } from "@/app/useRoute"
import { ERepositoryBrowser } from "./ERepositoryBrowser"

function msg(
  name: string,
  shortCode: string,
  identifier: string
): MessageDefinition {
  return {
    name,
    shortCode,
    identifier,
    rootElement: {} as MessageDefinition["rootElement"],
  }
}

function area(
  name: string,
  code: string,
  messages: MessageDefinition[]
): BusinessArea {
  return { name, code, definition: "", messages }
}

const REPO: ERepository = {
  businessAreas: [
    area("Payments Clearing", "pacs", [
      msg("CreditTransferV08", "pacs.008", "pacs.008.001.08"),
      msg("CreditTransferV10", "pacs.008", "pacs.008.001.10"),
      msg("PaymentStatusV12", "pacs.002", "pacs.002.001.12"),
    ]),
    area("Cash Management", "camt", [
      msg("BankStatementV09", "camt.053", "camt.053.001.09"),
    ]),
  ],
  messageSets: [
    {
      name: "Credit Transfer Scheme",
      definition: "A scheme for credit transfers.",
      messageIdentifiers: ["pacs.008.001.08", "pacs.002.001.12"],
    },
    {
      name: "Reporting",
      definition: "",
      messageIdentifiers: ["camt.053.001.09"],
    },
  ],
}

/**
 * Mounted the way the app mounts it: the browser's tab, open group and filter
 * come from the route and are written back to it, so it needs a live one.
 */
function Browser(
  props: Omit<ComponentProps<typeof ERepositoryBrowser>, "route">
) {
  const route = useRoute()
  return (
    <ERepositoryBrowser
      {...props}
      route={route.name === "browse" ? route : { name: "browse" }}
    />
  )
}

/** Put the address bar somewhere before mounting — a link followed, or Back. */
function arriveAt(hash: string) {
  window.history.replaceState(null, "", hash)
}

afterEach(async () => {
  cleanup()
  arriveAt("#")
  await deleteDatabase()
})

describe("ERepositoryBrowser", () => {
  it("lists business areas collapsed, then reveals messages on click", async () => {
    render(<Browser repo={REPO} onUpdateRepository={vi.fn()} />)

    expect(screen.getByText("Payments Clearing")).toBeInTheDocument()
    // pacs has two groups: pacs.002 and pacs.008
    const pacs = screen
      .getByText("Payments Clearing")
      .closest("[role=treeitem]")!
    expect(pacs).toHaveAttribute("aria-expanded", "false")

    await userEvent.click(screen.getByText("Payments Clearing"))
    expect(pacs).toHaveAttribute("aria-expanded", "true")
    expect(screen.getByRole("treeitem", { name: /pacs\.008/ })).toHaveAttribute(
      "href",
      "#pacs.008"
    )
  })

  it("keeps collapsed groups in the DOM with hidden='until-found' for native find", () => {
    const { container } = render(
      <Browser repo={REPO} onUpdateRepository={vi.fn()} />
    )
    const group = container.querySelector("ul[role=group]")!
    expect(group).toHaveAttribute("hidden", "until-found")
    // children present even while collapsed (so Ctrl-F can locate them)
    expect(
      within(group as HTMLElement).getByText("CreditTransfer")
    ).toBeInTheDocument()
  })

  it("filters to matching messages and force-expands their area", async () => {
    render(<Browser repo={REPO} onUpdateRepository={vi.fn()} />)
    await userEvent.type(screen.getByRole("searchbox"), "camt.053")

    expect(
      screen.getByRole("treeitem", { name: /camt\.053/ })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("treeitem", { name: /pacs\.008/ })
    ).not.toBeInTheDocument()
  })

  it("navigates the tree with arrow keys (roving tabindex)", async () => {
    render(<Browser repo={REPO} onUpdateRepository={vi.fn()} />)
    const user = userEvent.setup()

    const camt = screen
      .getByText("Cash Management")
      .closest("[role=treeitem]")! as HTMLElement
    camt.focus()
    expect(camt).toHaveFocus()

    // expand, then arrow into the first child
    await user.keyboard("{ArrowRight}{ArrowRight}")
    expect(screen.getByRole("treeitem", { name: /camt\.053/ })).toHaveFocus()

    // left returns to the parent area
    await user.keyboard("{ArrowLeft}")
    expect(camt).toHaveFocus()
  })

  it("shares the element tree's keys: + and - open and close, paging jumps", async () => {
    render(<Browser repo={REPO} onUpdateRepository={vi.fn()} />)
    const user = userEvent.setup()

    const camt = screen
      .getByText("Cash Management")
      .closest("[role=treeitem]")! as HTMLElement
    camt.focus()

    await user.keyboard("+")
    expect(camt).toHaveAttribute("aria-expanded", "true")
    await user.keyboard("-")
    expect(camt).toHaveAttribute("aria-expanded", "false")

    // Fewer rows than a page: PageDown lands on the last, PageUp on the first.
    const items = screen.getAllByRole("treeitem")
    await user.keyboard("{PageDown}")
    expect(items.at(-1)).toHaveFocus()
    await user.keyboard("{PageUp}")
    expect(items[0]).toHaveFocus()
  })

  it("flags groups that already have a MIG", async () => {
    render(
      <Browser
        repo={REPO}
        onUpdateRepository={vi.fn()}
        migMessageIds={new Set(["pacs.008.001.10"])}
      />
    )
    await userEvent.click(screen.getByText("Payments Clearing"))

    const pacs008 = screen.getByRole("treeitem", { name: /pacs\.008/ })
    expect(within(pacs008).getByText("MIG")).toBeInTheDocument()
  })

  it("loads MIG'd identifiers from storage and flags them when no prop is given", async () => {
    await saveMig({
      id: "epc",
      name: "EPC",
      version: "1.0",
      messageIdentifier: "pacs.008.001.10",
      elementOverrides: {},
    })

    render(<Browser repo={REPO} onUpdateRepository={vi.fn()} />)
    await userEvent.click(screen.getByText("Payments Clearing"))

    const pacs008 = screen.getByRole("treeitem", { name: /pacs\.008/ })
    expect(await within(pacs008).findByText("MIG")).toBeInTheDocument()
    // a group without a MIG is not flagged
    expect(
      within(screen.getByRole("treeitem", { name: /pacs\.002/ })).queryByText(
        "MIG"
      )
    ).not.toBeInTheDocument()
  })

  it("invokes onUpdateRepository from the page header action", async () => {
    const onUpdate = vi.fn()
    render(<Browser repo={REPO} onUpdateRepository={onUpdate} />)
    await userEvent.click(
      screen.getByRole("button", { name: /update e-repository/i })
    )
    expect(onUpdate).toHaveBeenCalledOnce()
  })
})

describe("ERepositoryBrowser — tabs", () => {
  const tab = (name: RegExp) => screen.getByRole("tab", { name })

  it("wires each tab to its panel", async () => {
    render(<Browser repo={REPO} onUpdateRepository={vi.fn()} />)

    const areas = tab(/business areas/i)
    expect(areas).toHaveAttribute("aria-selected", "true")
    expect(tab(/message sets/i)).toHaveAttribute("aria-selected", "false")

    // The selected tab controls the visible panel, which names itself by it.
    const panel = screen.getByRole("tabpanel")
    expect(areas).toHaveAttribute("aria-controls", panel.id)
    expect(panel).toHaveAttribute("aria-labelledby", areas.id)
    expect(within(panel).getByText("Payments Clearing")).toBeInTheDocument()
  })

  it("focuses the filter with / or f on either tab", async () => {
    render(<Browser repo={REPO} onUpdateRepository={vi.fn()} />)
    const user = userEvent.setup()

    for (const key of ["/", "f"]) {
      await user.keyboard(key)
      expect(screen.getByRole("searchbox")).toHaveFocus()
      await user.keyboard("{Escape}")
      ;(document.activeElement as HTMLElement).blur()
    }

    tab(/message sets/i).click()
    await user.keyboard("f")
    expect(screen.getByRole("searchbox")).toHaveFocus()
  })

  it("moves selection with arrow keys, Home and End, wrapping at the ends", async () => {
    render(<Browser repo={REPO} onUpdateRepository={vi.fn()} />)
    const user = userEvent.setup()

    tab(/business areas/i).focus()

    await user.keyboard("{ArrowRight}")
    expect(tab(/message sets/i)).toHaveFocus()
    expect(tab(/message sets/i)).toHaveAttribute("aria-selected", "true")

    // last → first
    await user.keyboard("{ArrowRight}")
    expect(tab(/business areas/i)).toHaveFocus()

    // first → last
    await user.keyboard("{ArrowLeft}")
    expect(tab(/message sets/i)).toHaveFocus()

    await user.keyboard("{Home}")
    expect(tab(/business areas/i)).toHaveFocus()
    await user.keyboard("{End}")
    expect(tab(/message sets/i)).toHaveFocus()
    expect(screen.getByText("Credit Transfer Scheme")).toBeInTheDocument()
  })

  it("keeps a single tab stop in the tab list", async () => {
    render(<Browser repo={REPO} onUpdateRepository={vi.fn()} />)
    expect(tab(/business areas/i)).toHaveAttribute("tabindex", "0")
    expect(tab(/message sets/i)).toHaveAttribute("tabindex", "-1")

    await userEvent.click(tab(/message sets/i))
    expect(tab(/business areas/i)).toHaveAttribute("tabindex", "-1")
    expect(tab(/message sets/i)).toHaveAttribute("tabindex", "0")
  })
})

describe("ERepositoryBrowser — Message Sets tab", () => {
  const openSetsTab = async () => {
    render(<Browser repo={REPO} onUpdateRepository={vi.fn()} />)
    await userEvent.click(screen.getByRole("tab", { name: /message sets/i }))
  }

  it("lists sets when the tab is selected", async () => {
    render(<Browser repo={REPO} onUpdateRepository={vi.fn()} />)
    // Business Areas is the default tab.
    expect(screen.getByText("Payments Clearing")).toBeInTheDocument()

    await userEvent.click(screen.getByRole("tab", { name: "Message Sets" }))
    expect(screen.getByText("Credit Transfer Scheme")).toBeInTheDocument()
    expect(screen.getByText("Reporting")).toBeInTheDocument()
    // The business-area tree is no longer rendered.
    expect(screen.queryByText("Payments Clearing")).not.toBeInTheDocument()
  })

  it("expands a set to reveal its member message links", async () => {
    await openSetsTab()
    await userEvent.click(
      screen.getByRole("button", { name: /credit transfer scheme/i })
    )
    expect(
      screen.getByRole("link", { name: /pacs\.008\.001\.08/ })
    ).toHaveAttribute("href", "#pacs.008.001.08")
    expect(
      screen.getByRole("link", { name: /pacs\.002\.001\.12/ })
    ).toBeInTheDocument()
  })

  it("filters sets by a member identifier and auto-expands them", async () => {
    await openSetsTab()
    await userEvent.type(screen.getByRole("searchbox"), "camt.053")
    // Only the Reporting set matches, already expanded to show its member.
    expect(screen.getByText("Reporting")).toBeInTheDocument()
    expect(screen.queryByText("Credit Transfer Scheme")).not.toBeInTheDocument()
    expect(
      screen.getByRole("link", { name: /camt\.053\.001\.09/ })
    ).toBeInTheDocument()
  })

  it("flags set members that already have a MIG", async () => {
    render(
      <Browser
        repo={REPO}
        onUpdateRepository={vi.fn()}
        migMessageIds={new Set(["pacs.008.001.08"])}
      />
    )
    await userEvent.click(screen.getByRole("tab", { name: /message sets/i }))
    await userEvent.click(
      screen.getByRole("button", { name: /credit transfer scheme/i })
    )
    const member = screen.getByRole("link", { name: /pacs\.008\.001\.08/ })
    expect(within(member).getByText("MIG")).toBeInTheDocument()
  })
})

describe("ERepositoryBrowser — state in the URL", () => {
  const areaRow = (name: string) =>
    screen.getByText(name).closest("[role=treeitem]")!

  it("records the expanded area, so Back from a message can restore it", async () => {
    arriveAt("#browse")
    render(<Browser repo={REPO} onUpdateRepository={vi.fn()} />)

    await userEvent.click(screen.getByText("Cash Management"))
    expect(window.location.hash).toBe("#browse?area=camt")

    // Collapsing the only open area leaves nothing to name.
    await userEvent.click(screen.getByText("Cash Management"))
    expect(window.location.hash).toBe("#browse")
  })

  it("names the area last expanded, and falls back when it closes", async () => {
    arriveAt("#browse")
    render(<Browser repo={REPO} onUpdateRepository={vi.fn()} />)

    await userEvent.click(screen.getByText("Payments Clearing"))
    await userEvent.click(screen.getByText("Cash Management"))
    expect(window.location.hash).toBe("#browse?area=camt")
    // Both stay open — the URL only has room to name one.
    expect(areaRow("Payments Clearing")).toHaveAttribute(
      "aria-expanded",
      "true"
    )

    await userEvent.click(screen.getByText("Cash Management"))
    expect(window.location.hash).toBe("#browse?area=pacs")
  })

  it("rewrites the entry in place rather than adding history", async () => {
    arriveAt("#browse")
    const before = window.history.length
    render(<Browser repo={REPO} onUpdateRepository={vi.fn()} />)

    await userEvent.click(screen.getByText("Cash Management"))
    await userEvent.type(screen.getByRole("searchbox"), "camt")
    await userEvent.click(screen.getByRole("tab", { name: /message sets/i }))

    expect(window.history.length).toBe(before)
  })

  it("arrives with the named area open, focusable and scrolled to", () => {
    const scrolled: Element[] = []
    Element.prototype.scrollIntoView = function () {
      scrolled.push(this)
    }
    try {
      arriveAt("#browse?area=camt")
      render(<Browser repo={REPO} onUpdateRepository={vi.fn()} />)

      const camt = areaRow("Cash Management")
      expect(camt).toHaveAttribute("aria-expanded", "true")
      expect(areaRow("Payments Clearing")).toHaveAttribute(
        "aria-expanded",
        "false"
      )
      expect(camt).toHaveAttribute("tabindex", "0")
      expect(scrolled).toEqual([camt])
    } finally {
      // jsdom has no `scrollIntoView`; put it back that way.
      delete (Element.prototype as Partial<Element>).scrollIntoView
    }
  })

  it("keeps the filter in the URL and restores it on arrival", async () => {
    arriveAt("#browse")
    const { unmount } = render(
      <Browser repo={REPO} onUpdateRepository={vi.fn()} />
    )
    await userEvent.type(screen.getByRole("searchbox"), "camt.053")
    expect(window.location.hash).toBe("#browse?q=camt.053")

    // Leave and come back, as Back from a message does.
    unmount()
    render(<Browser repo={REPO} onUpdateRepository={vi.fn()} />)
    expect(screen.getByRole("searchbox")).toHaveValue("camt.053")
    expect(
      screen.queryByRole("treeitem", { name: /pacs\.008/ })
    ).not.toBeInTheDocument()
  })

  it("opens on the Message Sets tab with the named set expanded", () => {
    arriveAt("#browse/sets?set=Credit%20Transfer%20Scheme")
    render(<Browser repo={REPO} onUpdateRepository={vi.fn()} />)

    expect(screen.getByRole("tab", { name: /message sets/i })).toHaveAttribute(
      "aria-selected",
      "true"
    )
    expect(
      screen.getByRole("button", { name: /credit transfer scheme/i })
    ).toHaveAttribute("aria-expanded", "true")
    expect(
      screen.getByRole("link", { name: /pacs\.008\.001\.08/ })
    ).toBeInTheDocument()
  })

  it("records the tab and the expanded set", async () => {
    arriveAt("#browse?area=pacs&q=x")
    render(<Browser repo={REPO} onUpdateRepository={vi.fn()} />)

    // Switching tabs starts the other view clean.
    await userEvent.click(screen.getByRole("tab", { name: /message sets/i }))
    expect(window.location.hash).toBe("#browse/sets")

    await userEvent.click(screen.getByRole("button", { name: /reporting/i }))
    expect(window.location.hash).toBe("#browse/sets?set=Reporting")
  })

  it("follows the route when it changes under a mounted browser", async () => {
    arriveAt("#browse")
    render(<Browser repo={REPO} onUpdateRepository={vi.fn()} />)

    // A link to another area, followed while the browser is on screen.
    window.location.hash = "#browse?area=camt"
    await waitFor(() =>
      expect(areaRow("Cash Management")).toHaveAttribute(
        "aria-expanded",
        "true"
      )
    )
  })
})
