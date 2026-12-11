import { zipSync } from "fflate"
import { describe, expect, it } from "vitest"
import { unzipToStream, zipEntrySize } from "./unzip"

const XML = new TextEncoder().encode("<model>" + "x".repeat(5000) + "</model>")

function zipOf(entries: Record<string, Uint8Array>, comment?: string): File {
  const bytes = zipSync(entries, comment === undefined ? {} : { comment })
  return new File([bytes.slice()], "repo.zip")
}

async function readAll(stream: ReadableStream<Uint8Array>): Promise<number> {
  const reader = stream.getReader()
  let total = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) return total
    total += value.byteLength
  }
}

describe("zipEntrySize", () => {
  it("reads the .iso20022 entry's uncompressed size", async () => {
    const file = zipOf({ "readme.txt": new Uint8Array(3), "r.iso20022": XML })
    expect(await zipEntrySize(file)).toBe(XML.byteLength)
  })

  it("finds the directory behind a trailing archive comment", async () => {
    const file = zipOf({ "r.iso20022": XML }, "exported 2025-04-24")
    expect(await zipEntrySize(file)).toBe(XML.byteLength)
  })

  it("agrees with what the stream then delivers", async () => {
    const file = zipOf({ "r.iso20022": XML })
    expect(await readAll(unzipToStream(file))).toBe(await zipEntrySize(file))
  })

  it("is null when the zip has no .iso20022 entry", async () => {
    expect(await zipEntrySize(zipOf({ "a.txt": XML }))).toBeNull()
  })

  it("is null for a file that isn't a zip", async () => {
    expect(await zipEntrySize(new File(["<model/>"], "x.zip"))).toBeNull()
  })
})
