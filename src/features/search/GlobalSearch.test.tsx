// @vitest-environment jsdom
import "fake-indexeddb/auto"
import "@testing-library/jest-dom/vitest"
import { afterEach, describe, expect, it } from "vitest"
import { cleanup, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { deleteDatabase } from "@/core/storage/db"
import { saveMig } from "@/core/storage/migStore"
import { el, messageOf } from "@/core/mig/__fixtures__/messageFixture"
import type {
  ERepository,
  MessageImplementationGuide,
} from "@/core/types/types"
import { GlobalSearch } from "./GlobalSearch"

const MESSAGE = messageOf(
  el("Document", { name: "Document" }, [
    el("Dbtr", { name: "Debtor", baseType: "Text", maxLength: 140 }),
  ])
)

const REPO: ERepository = {
  businessAreas: [
    { name: "Payments", code: "pacs", definition: "", messages: [MESSAGE] },
  ],
}

const MIG: MessageImplementationGuide = {
  id: "epc",
  name: "EPC",
  version: "1.0",
  messageIdentifier: "pacs.008.001.08",
  elementOverrides: { "/Document/Dbtr": { maxLength: 70 } },
}

afterEach(async () => {
  cleanup()
  window.location.hash = ""
  await deleteDatabase()
})

describe("GlobalSearch — override-state scope (spec §3.9)", () => {
  const openOverrides = async () => {
    const user = userEvent.setup()
    render(<GlobalSearch repo={REPO} />)
    await user.click(screen.getByRole("button", { name: /search migs/i }))
    await user.click(await screen.findByRole("radio", { name: "Overrides" }))
    return user
  }

  it("finds an element by an overridden field no text search could match", async () => {
    await saveMig(MIG)
    const user = await openOverrides()
    // "70" appears nowhere as searchable text — the match is on the state.
    await user.type(screen.getByLabelText("Search query"), "max length")

    const option = await screen.findByRole("option")
    expect(within(option).getByText("Debtor")).toBeInTheDocument()
    expect(within(option).getByText("Max length")).toBeInTheDocument()
    expect(option).toHaveTextContent("ISO 140 → 70")
    expect(option).toHaveTextContent("EPC 1.0")
  })

  it("deep-links to the overriding MIG's element", async () => {
    await saveMig(MIG)
    const user = await openOverrides()
    await user.type(screen.getByLabelText("Search query"), "max length")
    await user.click(await screen.findByRole("option"))

    expect(window.location.hash).toBe("#mig/EPC%3A1.0?path=%2FDocument%2FDbtr")
  })

  it("reports no matches when nothing overrides the named field", async () => {
    await saveMig(MIG)
    const user = await openOverrides()
    await user.type(screen.getByLabelText("Search query"), "pattern")
    expect(await screen.findByText(/no matches/i)).toBeInTheDocument()
  })
})
