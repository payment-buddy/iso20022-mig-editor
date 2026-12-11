// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest"
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { projectMig } from "@/core/mig/projectMig"
import { el, messageOf } from "@/core/mig/__fixtures__/messageFixture"
import type { MessageImplementationGuide } from "@/core/types/types"
import { ChainBar } from "./ChainBar"

afterEach(cleanup)

const MESSAGE = messageOf(el("Doc"))

const PARENT: MessageImplementationGuide = {
  id: "parent",
  name: "EPC",
  version: "2023",
  messageIdentifier: "pacs.008.001.08",
  elementOverrides: {},
}

const LEAF: MessageImplementationGuide = {
  id: "leaf",
  name: "Bank",
  version: "1",
  messageIdentifier: "pacs.008.001.08",
  parent: { kind: "id", id: "parent" },
  elementOverrides: {},
}

describe("ChainBar", () => {
  it("renders ISO → ancestors → this MIG; ancestors link, hover highlights", async () => {
    const user = userEvent.setup()
    const onHighlight = vi.fn()
    render(
      <ChainBar
        projection={projectMig(MESSAGE, [PARENT, LEAF])}
        messageIdentifier="pacs.008.001.08"
        onHighlight={onHighlight}
      />
    )
    const bar = screen.getByRole("navigation", { name: /inheritance chain/i })
    expect(bar).toHaveTextContent("pacs.008.001.08")
    // The leaf is not named again — the page title already does that.
    expect(bar).toHaveTextContent("this MIG")
    expect(bar).not.toHaveTextContent("Bank 1")

    // The ISO segment shows the bare message code — the ⓪ chip says "baseline"
    // — but names itself "ISO …" for screen readers, and opens the read-only
    // definition.
    const iso = within(bar).getByRole("link", {
      name: /ISO pacs\.008\.001\.08/,
    })
    expect(iso).toHaveAttribute("href", "#pacs.008.001.08")

    // The ancestor segment is a link to that MIG's editor.
    const link = within(bar).getByRole("link", { name: /EPC 2023/ })
    expect(link).toHaveAttribute("href", "#mig/EPC%3A2023")

    // Hovering a segment highlights that layer's contributions in the tree.
    await user.hover(link)
    expect(onHighlight).toHaveBeenLastCalledWith(1)
    await user.unhover(link)
    expect(onHighlight).toHaveBeenLastCalledWith(null)

    // Keyboard focus highlights too — including the non-link leaf segment. ISO
    // is a tab stop but highlights nothing: no row is attributed to depth 0.
    onHighlight.mockClear()
    await user.tab()
    expect(iso).toHaveFocus()
    expect(onHighlight).not.toHaveBeenCalled()
    await user.tab()
    expect(onHighlight).toHaveBeenLastCalledWith(1)
    await user.tab()
    expect(onHighlight).toHaveBeenLastCalledWith(2)
    await user.tab()
    expect(onHighlight).toHaveBeenLastCalledWith(null)
  })

  it("renders an unresolvable parent as a warning chip above ISO", () => {
    render(
      <ChainBar
        projection={projectMig(MESSAGE, [LEAF], {
          kind: "key",
          key: "EPC:2023",
        })}
        messageIdentifier="pacs.008.001.08"
        onHighlight={() => {}}
      />
    )
    const bar = screen.getByRole("navigation", { name: /inheritance chain/i })
    // The chip sits where the missing layer would be: above ISO, below the
    // layers that still resolved.
    expect(bar.textContent).toMatch(
      /pacs\.008\.001\.08.*EPC:2023 \(missing\).*this MIG/
    )
  })
})
