import { readFile } from "node:fs/promises"
import type { Page } from "@playwright/test"
import {
  details,
  expect,
  importMig,
  MESSAGE,
  migYaml,
  MSG_ID,
  openApp,
  selectMsgId,
  test,
  uploadMig,
} from "./app"

/**
 * A field's value as the detail panel shows it: the text beside its Edit
 * button. (Label and value are separate elements with nothing tying them
 * together but that button's name.)
 */
const value = (page: Page, label: string) =>
  details(page)
    .getByRole("button", { name: `Edit ${label}`, exact: true })
    .locator("..")

const overridden = (page: Page, label: string) =>
  details(page).getByRole("button", { name: `${label} provenance: Overridden` })

/**
 * Undo or redo the way this viewport offers it. The header's buttons are
 * hidden at phone width, where the registered shortcut is all there is.
 */
async function history(page: Page, action: "Undo" | "Redo"): Promise<void> {
  const button = page.getByRole("button", { name: action, exact: true })
  if (await button.isVisible()) {
    await button.click()
    return
  }
  // Out of any text field first: there, the keys belong to the browser.
  await page.getByRole("tree").getByRole("treeitem", { selected: true }).focus()
  await page.keyboard.press(action === "Undo" ? "Control+z" : "Control+Shift+z")
}

test.beforeEach(async ({ page }) => {
  await openApp(page)
})

test("a MIG is created, edited, undone, exported and still there after a reload", async ({
  page,
}) => {
  // Create.
  await page.getByRole("button", { name: "New MIG" }).first().click()
  const dialog = page.getByRole("dialog", {
    name: "New Message Implementation Guide",
  })
  await dialog.getByRole("option", { name: MESSAGE }).click()
  await dialog.getByLabel("Name").fill("Scheme")
  await dialog.getByLabel("Version").fill("1.0")
  await dialog.getByRole("button", { name: "Create" }).click()
  await expect(page).toHaveURL(/#mig\/Scheme%3A1\.0$/)

  // Edit: tighten MsgId from 35 to 20 characters.
  await selectMsgId(page)
  await expect(value(page, "Max length")).toHaveText("35")
  await details(page).getByRole("button", { name: "Edit Max length" }).click()
  await details(page).getByRole("spinbutton", { name: "Max length" }).fill("20")
  await page.keyboard.press("Enter")
  await expect(overridden(page, "Max length")).toBeVisible()
  await expect(page.getByText(/^Saved at /)).toBeVisible()

  // The Changes panel accounts for the edit.
  await page.getByRole("button", { name: "Changes", exact: true }).click()
  const changes = page.getByRole("dialog", { name: "Changes (1)" })
  await expect(
    changes.getByRole("button", { name: "Max length 35 becomes 20" })
  ).toBeVisible()
  await changes.getByRole("button", { name: "Close changes panel" }).click()

  // Undo takes the override away; redo puts it back.
  await history(page, "Undo")
  await expect(value(page, "Max length")).toHaveText("35")
  await expect(overridden(page, "Max length")).toBeHidden()
  await history(page, "Redo")
  await expect(overridden(page, "Max length")).toBeVisible()

  // Export: the file is the canonical YAML of exactly this MIG.
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download", exact: true }).click(),
  ])
  expect(download.suggestedFilename()).toBe("Scheme-1.0.yaml")
  expect(await readFile(await download.path(), "utf8")).toBe(
    migYaml("Scheme", "1.0", { maxLength: 20 })
  )

  // A reload finds the repository and the MIG in IndexedDB.
  await page.reload()
  await selectMsgId(page)
  await expect(overridden(page, "Max length")).toBeVisible()
  await page.getByRole("link", { name: "Back to MIGs" }).click()
  await expect(
    page.getByRole("grid", { name: "Stored MIGs" }).getByRole("row", {
      name: /Scheme 1\.0/,
    })
  ).toBeVisible()
})

test("an override leaves its field in line with the one beside it", async ({
  page,
}) => {
  // Max length is overridden, Min length beside it is not: only one of the
  // two carries a provenance chip and a Reset.
  await uploadMig(page, migYaml("Scheme", "1.0", { maxLength: 20 }))
  await selectMsgId(page)
  await expect(overridden(page, "Max length")).toBeVisible()

  const top = async (label: string) =>
    (await value(page, label).boundingBox())?.y
  expect(await top("Max length")).toBe(await top("Min length"))
})

test("the repository browser leads to a read-only message", async ({
  page,
}) => {
  await page
    .getByRole("navigation", { name: "Primary" })
    .getByRole("link", { name: "e-Repository" })
    .click()
  const areas = page.getByRole("tree", { name: "e-Repository" })
  await areas.getByRole("treeitem", { name: /pacs 2 messages/ }).click()
  await areas.getByRole("treeitem", { name: /pacs\.008/ }).click()

  await expect(
    page.getByRole("heading", { name: "FIToFICustomerCreditTransferV08" })
  ).toBeVisible()
  await selectMsgId(page)
  await expect(details(page).getByText("Max35Text")).toBeVisible()
  // The standard is not editable here.
  await expect(
    details(page).getByRole("button", { name: /^Edit / })
  ).toHaveCount(0)

  // The message-sets view lists the same message under its set.
  await page.goBack()
  await page.getByRole("tab", { name: "Message Sets" }).click()
  await expect(
    page.getByRole("tabpanel").getByText("Credit Transfer Scheme")
  ).toBeVisible()
})

test("Compare shows where two MIGs differ and copies a value across", async ({
  page,
}) => {
  await importMig(page, migYaml("Scheme", "1.0", { maxLength: 20 }))
  await importMig(page, migYaml("Scheme", "2.0", { maxLength: 16 }))

  await page.getByLabel("Select Scheme 1.0").check()
  await page.getByLabel("Select Scheme 2.0").check()
  await page.getByRole("button", { name: "Compare" }).click()

  await expect(
    page.getByRole("heading", { name: "Compare MIGs" })
  ).toBeVisible()
  await expect(page.getByText("1 element differs")).toBeVisible()
  const element = page.getByRole("region", { name: "MessageIdentification" })
  await expect(element.getByText(MSG_ID)).toBeVisible()
  await expect(element.getByText("20", { exact: true })).toBeVisible()
  await expect(element.getByText("16", { exact: true })).toBeVisible()

  // Copy 1.0's value into 2.0 and save: nothing differs any more.
  await element
    .getByRole("button", { name: "Copy Max length to Scheme 2.0" })
    .click({ force: true }) // revealed on hover; there is none on a phone
  await page.getByRole("button", { name: "Save" }).click()
  await expect(page.getByText("1 element differs")).toBeHidden()

  // …and 2.0 really holds it.
  await page.goto("/#mig/Scheme%3A2.0")
  await selectMsgId(page)
  await expect(value(page, "Max length")).toHaveText("20")
})

test("an upload that clashes with a stored MIG can be merged into it", async ({
  page,
}) => {
  await importMig(page, migYaml("Scheme", "1.0", { maxLength: 20 }))

  await uploadMig(
    page,
    migYaml("Scheme", "1.0", { minLength: 5, maxLength: 12 })
  )
  const clash = page.getByRole("alertdialog", { name: "A MIG already exists" })
  await expect(clash.getByText("Scheme 1.0")).toBeVisible()
  await clash.getByRole("button", { name: "Merge…" }).click()

  await expect(
    page.getByRole("heading", { name: "Merge Scheme 1.0" })
  ).toBeVisible()
  const element = page.getByRole("region", { name: "MessageIdentification" })
  await expect(
    element.getByRole("button", { name: "Take incoming Min length" })
  ).toBeVisible()

  // Take one of the two incoming values; leave the other as it is stored.
  await element
    .getByRole("button", { name: "Take incoming Max length" })
    .click({ force: true }) // revealed on hover; there is none on a phone
  await expect(page.getByText("Unsaved merge")).toBeVisible()
  await page.getByRole("button", { name: "Save" }).click()

  // Saving lands in the editor, on the merged MIG.
  await expect(page).toHaveURL(/#mig\/Scheme%3A1\.0$/)
  await selectMsgId(page)
  await expect(value(page, "Max length")).toHaveText("12")
  await expect(overridden(page, "Max length")).toBeVisible()
  await expect(value(page, "Min length")).toHaveText("1")
  await expect(overridden(page, "Min length")).toBeHidden()
})
