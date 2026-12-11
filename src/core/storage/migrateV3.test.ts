import "fake-indexeddb/auto"
import { afterEach, describe, expect, it } from "vitest"
import { closeDB, deleteDatabase, openDB } from "./db"
import { loadAllMigs, loadMigByKey } from "./migStore"
import { loadRevisions } from "./revisionStore"
import { loadTrash } from "./trashStore"

// A fixture dump of a real v2 database: MIGs keyed by `name:version`, a
// `Revision[]` per MIG under the same key, and trash entries likewise — with a
// parent named by key, which v3 has to turn into a link by id.

type LegacyMig = {
  name: string
  version: string
  messageIdentifier: string
  parentMIG?: string
  elementOverrides: Record<string, Record<string, unknown>>
}

const legacyMig = (
  name: string,
  version: string,
  extra: Partial<LegacyMig> = {}
): LegacyMig => ({
  name,
  version,
  messageIdentifier: "pacs.008.001.08",
  elementOverrides: {},
  ...extra,
})

const legacyRevision = (id: string, at: number, mig: LegacyMig) => ({
  id,
  at,
  mig,
  summary: "Initial",
})

/** One legacy record to plant: which store, under which `name:version` key. */
type Write = { store: string; key: string; value: unknown }

/**
 * Build a database exactly as schema v`version` wrote it (out-of-line keys,
 * no indexes), then close it — so the next `openDB()` runs the real upgrade.
 */
function seedLegacy(version: number, records: Write[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("iso20022", version)
    req.onupgradeneeded = () => {
      const db = req.result
      db.createObjectStore("eRepository")
      db.createObjectStore("mig")
      db.createObjectStore("revision")
      if (version >= 2) db.createObjectStore("trash")
    }
    req.onsuccess = () => {
      const db = req.result
      const stores = [...new Set(records.map((r) => r.store))]
      if (stores.length === 0) {
        db.close()
        resolve()
        return
      }
      const tx = db.transaction(stores, "readwrite")
      for (const { store, key, value } of records)
        tx.objectStore(store).put(value, key)
      tx.oncomplete = () => {
        db.close()
        resolve()
      }
      tx.onerror = () => reject(tx.error)
    }
    req.onerror = () => reject(req.error)
  })
}

const EPC = legacyMig("EPC", "2023", {
  elementOverrides: { "/Doc/Amt": { maxLength: 35 } },
})
const BANK = legacyMig("Bank", "1.0", {
  parentMIG: "EPC:2023",
  elementOverrides: { "/Doc/Amt": { maxLength: 20 } },
})
const GONE = legacyMig("Gone", "1.0", { parentMIG: "NotHere:9" })

afterEach(async () => {
  await deleteDatabase()
})

describe("v2 → v3 migration", () => {
  it("re-keys MIGs by a minted id and resolves parent links to it", async () => {
    await seedLegacy(2, [
      { store: "mig", key: "EPC:2023", value: EPC },
      { store: "mig", key: "Bank:1.0", value: BANK },
    ])

    const all = await loadAllMigs()
    expect(all).toHaveLength(2)
    const epc = await loadMigByKey("EPC:2023")
    const bank = await loadMigByKey("Bank:1.0")
    expect(epc?.id).toBeTruthy()
    expect(bank?.id).toBeTruthy()
    expect(epc!.id).not.toBe(bank!.id)
    // The key link became an id link pointing at the migrated parent.
    expect(bank?.parent).toEqual({ kind: "id", id: epc!.id })
    // Content is carried over untouched.
    expect(bank?.elementOverrides).toEqual({ "/Doc/Amt": { maxLength: 20 } })
  })

  it("keeps a parent it can't resolve as the key the file named", async () => {
    await seedLegacy(2, [{ store: "mig", key: "Gone:1.0", value: GONE }])
    expect((await loadMigByKey("Gone:1.0"))?.parent).toEqual({
      kind: "key",
      key: "NotHere:9",
    })
  })

  it("explodes each history into per-revision records under the MIG's id", async () => {
    await seedLegacy(2, [
      { store: "mig", key: "EPC:2023", value: EPC },
      {
        store: "revision",
        key: "EPC:2023",
        value: [
          legacyRevision("r0", 1000, EPC),
          legacyRevision("r1", 2000, EPC),
        ],
      },
    ])

    const epc = await loadMigByKey("EPC:2023")
    const revs = await loadRevisions(epc!.id)
    expect(revs.map((r) => r.id)).toEqual(["r0", "r1"])
    // A revision's MIG snapshot is adopted too, so reverting restores a record
    // with the right identity.
    expect(revs[0].mig.id).toBe(epc!.id)
  })

  it("migrates trash entries, history and all", async () => {
    await seedLegacy(2, [
      {
        store: "trash",
        key: "Old:1.0",
        value: {
          mig: legacyMig("Old", "1.0"),
          revisions: [legacyRevision("r0", 1000, legacyMig("Old", "1.0"))],
          deletedAt: 1700,
        },
      },
    ])

    const trash = await loadTrash()
    expect(trash).toHaveLength(1)
    expect(trash[0].mig).toMatchObject({ name: "Old", version: "1.0" })
    expect(trash[0].mig.id).toBeTruthy()
    expect(trash[0].revisions).toHaveLength(1)
    expect(trash[0].deletedAt).toBe(1700)
  })

  it("upgrades a v1 database (no trash store) too", async () => {
    await seedLegacy(1, [{ store: "mig", key: "EPC:2023", value: EPC }])
    expect(await loadMigByKey("EPC:2023")).toMatchObject({ name: "EPC" })
    expect(await loadTrash()).toEqual([])
  })

  it("is idempotent — reopening an already-migrated database changes nothing", async () => {
    await seedLegacy(2, [
      { store: "mig", key: "EPC:2023", value: EPC },
      {
        store: "revision",
        key: "EPC:2023",
        value: [legacyRevision("r0", 1000, EPC)],
      },
    ])
    const first = await loadMigByKey("EPC:2023")
    await closeDB()

    const again = await loadMigByKey("EPC:2023")
    expect(again?.id).toBe(first!.id)
    expect(await loadRevisions(first!.id)).toHaveLength(1)
  })

  it("leaves a v2 database as it was when the transform fails midway", async () => {
    // A history that is not a list: the transform throws while rewriting, after
    // it has already cleared the stores. The upgrade is one transaction, so the
    // throw aborts all of it — the schema bump and the clears included.
    await seedLegacy(2, [
      { store: "mig", key: "EPC:2023", value: EPC },
      { store: "mig", key: "Bank:1.0", value: BANK },
      { store: "revision", key: "EPC:2023", value: "not a history" },
    ])

    await expect(openDB()).rejects.toBeDefined()
    await closeDB()

    const { version, migs } = await new Promise<{
      version: number
      migs: unknown[]
    }>((resolve, reject) => {
      // No version: open whatever is there, without upgrading it.
      const req = indexedDB.open("iso20022")
      req.onerror = () => reject(req.error)
      req.onsuccess = () => {
        const db = req.result
        const all = db.transaction("mig").objectStore("mig").getAll()
        all.onsuccess = () => {
          db.close()
          resolve({ version: db.version, migs: all.result })
        }
        all.onerror = () => reject(all.error)
      }
    })
    expect(version).toBe(2)
    expect(migs).toEqual(expect.arrayContaining([EPC, BANK]))
    expect(migs).toHaveLength(2)
  })
})
