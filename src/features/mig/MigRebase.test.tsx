// @vitest-environment jsdom
import "fake-indexeddb/auto"
import "@testing-library/jest-dom/vitest"
import { afterEach, describe, expect, it } from "vitest"
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { deleteDatabase } from "@/core/storage/db"
import { loadMigByKey, saveMig } from "@/core/storage/migStore"
import { getMigKey } from "@/core/mig/migKey"
import { el, messageOf } from "@/core/mig/__fixtures__/messageFixture"
import type {
  ERepository,
  MessageImplementationGuide,
} from "@/core/types/types"
import { MigRebase } from "./MigRebase"

const V08 = messageOf(
  el("Doc", {}, [
    el("Amt", { baseType: "Text", maxLength: 35 }),
    el("Legacy", { baseType: "Text", maxLength: 10 }),
  ]),
  "pacs.008.001.08"
)
const V10 = messageOf(
  el("Doc", {}, [el("Amt", { baseType: "Text", maxLength: 140 })]),
  "pacs.008.001.10"
)

const REPO: ERepository = {
  businessAreas: [
    { name: "Payments", code: "pacs", definition: "", messages: [V08, V10] },
  ],
}

const ONE_VERSION: ERepository = {
  businessAreas: [
    { name: "Payments", code: "pacs", definition: "", messages: [V08] },
  ],
}

const mig = (
  elementOverrides: MessageImplementationGuide["elementOverrides"] = {}
): MessageImplementationGuide => ({
  id: "leaf",
  name: "Bank",
  version: "1.0",
  messageIdentifier: "pacs.008.001.08",
  elementOverrides,
})

async function renderRebase(
  m: MessageImplementationGuide,
  repo: ERepository = REPO
) {
  await saveMig(m)
  render(<MigRebase migKey={getMigKey(m)} repo={repo} />)
  return m
}

afterEach(async () => {
  cleanup()
  window.location.hash = ""
  await deleteDatabase()
})

describe("MigRebase", () => {
  it("lists the affected paths with their default resolutions", async () => {
    await renderRebase(
      mig({ "/Doc/Amt": { maxLength: 20 }, "/Doc/Legacy": { maxLength: 5 } })
    )
    await screen.findByLabelText("Target message version")

    // The orphan defaults to drop, the shifted baseline to keep.
    const legacy = screen.getByRole("group", { name: /\/Doc\/Legacy/ })
    expect(within(legacy).getByRole("radio", { name: "Drop" })).toBeChecked()
    const amt = screen.getByRole("group", { name: /\/Doc\/Amt/ })
    expect(within(amt).getByRole("radio", { name: "Keep" })).toBeChecked()

    expect(screen.getByText("not in target")).toBeInTheDocument()
    expect(screen.getByText("baseline moved")).toBeInTheDocument()
    // The shift itself is spelled out against the MIG's own value.
    expect(screen.getByText(/ISO 35 → 140/)).toBeInTheDocument()
    expect(screen.getByText(/this MIG sets 20/)).toBeInTheDocument()
  })

  it("re-bases, honouring an overridden resolution, and opens the moved MIG", async () => {
    const source = await renderRebase(
      mig({ "/Doc/Amt": { maxLength: 20 }, "/Doc/Legacy": { maxLength: 5 } })
    )
    await screen.findByLabelText("Target message version")

    // Keep the orphan instead of dropping it.
    const legacy = screen.getByRole("group", { name: /\/Doc\/Legacy/ })
    await userEvent.click(within(legacy).getByRole("radio", { name: "Keep" }))
    await userEvent.click(screen.getByRole("button", { name: /^re-base$/i }))

    await waitFor(async () => {
      const saved = await loadMigByKey(getMigKey(source))
      expect(saved?.messageIdentifier).toBe("pacs.008.001.10")
      expect(saved?.elementOverrides).toEqual({
        "/Doc/Amt": { maxLength: 20 },
        "/Doc/Legacy": { maxLength: 5 },
      })
    })
    expect(window.location.hash).toBe("#mig/Bank%3A1.0")
  })

  it("says so when nothing needs resolving", async () => {
    await renderRebase(mig({ "/Doc/Amt": { minOccurs: 0 } }))
    expect(await screen.findByText(/nothing to resolve/i)).toBeInTheDocument()
  })

  it("has nothing to offer when the family has a single version", async () => {
    await renderRebase(mig(), ONE_VERSION)
    expect(await screen.findByText(/only one version of/i)).toBeInTheDocument()
  })
})
