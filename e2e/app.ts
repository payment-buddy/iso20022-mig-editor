// What the smoke specs share: a `test` that fails on any error the page
// reports, and the few steps every journey starts with. Everything is found the
// way a user (or a screen reader) finds it — by role and accessible name — so
// a spec also breaks when a control loses its name.

import path from "node:path"
import { expect, test as base, type Locator, type Page } from "@playwright/test"

const REPOSITORY = path.join(
  import.meta.dirname,
  "fixtures",
  "repository.iso20022"
)

/** The one message the fixture MIGs are written against. */
export const MESSAGE = "pacs.008.001.08"

/** Element paths in the fixture repository's pacs.008. */
export const MSG_ID = "/FIToFICstmrCdtTrf/GrpHdr/MsgId"

export const test = base.extend<{ failOnPageErrors: void }>({
  // An uncaught exception or a `console.error` is a failure even when every
  // assertion passed: the app logs one for each thing it could not do.
  failOnPageErrors: [
    async ({ page }, run) => {
      const errors: string[] = []
      page.on("pageerror", (error) => errors.push(error.message))
      page.on("console", (message) => {
        if (message.type() === "error") errors.push(message.text())
      })
      await run()
      expect(errors, "errors reported by the page").toEqual([])
    },
    { auto: true },
  ],
})

export { expect }

/** Open the app on a fresh profile and load the fixture e-Repository. */
export async function openApp(page: Page): Promise<void> {
  await page.goto("/")
  await page.getByLabel("e-Repository file").setInputFiles(REPOSITORY)
  await expect(
    page.getByRole("heading", { name: "Message Implementation Guides" })
  ).toBeVisible()
}

/** A MIG file for `MESSAGE`, with the given overrides of `MsgId`. */
export function migYaml(
  name: string,
  version: string,
  msgId: Record<string, number>
): string {
  const fields = Object.entries(msgId)
    .map(([key, value]) => `    ${key}: ${value}`)
    .join("\n")
  return `formatVersion: 1
name: ${name}
version: "${version}"
messageIdentifier: ${MESSAGE}
elementOverrides:
  ${MSG_ID}:
${fields}
`
}

/** Choose a YAML file in the MIG list's upload control. */
export async function uploadMig(page: Page, yaml: string): Promise<void> {
  await page.getByLabel("MIG YAML file").setInputFiles({
    name: "mig.yaml",
    mimeType: "application/yaml",
    buffer: Buffer.from(yaml),
  })
}

/**
 * Import a MIG that clashes with nothing. The app opens a single imported MIG
 * in its editor; this waits for that and returns to the list.
 */
export async function importMig(page: Page, yaml: string): Promise<void> {
  await uploadMig(page, yaml)
  await expect(page.getByRole("tree")).toBeVisible()
  await page.getByRole("link", { name: "Back to MIGs" }).click()
  await expect(page.getByRole("grid", { name: "Stored MIGs" })).toBeVisible()
}

/** The detail panel of the element selected in the tree. */
export function details(page: Page): Locator {
  return page.getByRole("region", { name: "Element details" })
}

/** Select `MsgId` in an open editor or explorer by walking the tree to it. */
export async function selectMsgId(page: Page): Promise<void> {
  const tree = page.getByRole("tree")
  await tree.getByRole("treeitem", { name: "GroupHeader" }).click()
  await page.keyboard.press("ArrowRight")
  await tree.getByRole("treeitem", { name: "MessageIdentification" }).click()
  await expect(details(page).getByText(MSG_ID)).toBeVisible()
}
