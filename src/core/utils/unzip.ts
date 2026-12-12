import { Unzip, UnzipInflate } from "fflate"

/** The repository's extension, in whatever letter case the archive has it. */
const isRepositoryEntry = (name: string) =>
  name.toLowerCase().endsWith(".iso20022")

/** Stream the `.iso20022` entry of a zip, inflated. */
export function unzipToStream(zipFile: File): ReadableStream<Uint8Array> {
  let controller!: ReadableStreamDefaultController<Uint8Array>
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c
    },
  })
  const unzipper = new Unzip()
  unzipper.register(UnzipInflate)
  let found = false

  unzipper.onfile = (entry) => {
    if (!isRepositoryEntry(entry.name)) return
    found = true
    entry.ondata = (err, data, final) => {
      if (err) {
        controller.error(err)
        return
      }
      controller.enqueue(data)
      if (final) controller.close()
    }
    entry.start()
  }
  void (async () => {
    const reader = zipFile.stream().getReader()
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) {
          unzipper.push(new Uint8Array(0), true)
          if (!found) controller.error(new Error(`*.iso20022 not found in ZIP`))
          break
        }
        unzipper.push(value)
      }
    } catch (err) {
      controller.error(err)
    }
  })()

  return stream
}

const END_OF_CENTRAL_DIRECTORY = 0x06054b50
const CENTRAL_DIRECTORY_ENTRY = 0x02014b50
/** The end record is 22 bytes plus a comment of at most 65535. */
const MAX_END_RECORD = 22 + 0xffff
/** A 32-bit field holding this defers to a ZIP64 record, which we don't read. */
const ZIP64 = 0xffffffff

/**
 * The uncompressed size of the zip's `.iso20022` entry, read from the central
 * directory at the end of the file — the one place every zip records it (a zip
 * written as a stream leaves it out of the entry's own header, which is all a
 * streaming inflate sees). `null` when it can't be told: not a zip, no such
 * entry, or a ZIP64 archive. Only ever a progress denominator, so it fails
 * soft rather than throwing.
 */
export async function zipEntrySize(zipFile: File): Promise<number | null> {
  const tailStart = Math.max(0, zipFile.size - MAX_END_RECORD)
  const tail = new DataView(await zipFile.slice(tailStart).arrayBuffer())
  let end = tail.byteLength - 22
  while (end >= 0 && tail.getUint32(end, true) !== END_OF_CENTRAL_DIRECTORY)
    end--
  if (end < 0) return null
  const size = tail.getUint32(end + 12, true)
  const offset = tail.getUint32(end + 16, true)
  if (size === ZIP64 || offset === ZIP64) return null

  const directory = new DataView(
    await zipFile.slice(offset, offset + size).arrayBuffer()
  )
  const decoder = new TextDecoder()
  let at = 0
  while (
    at + 46 <= directory.byteLength &&
    directory.getUint32(at, true) === CENTRAL_DIRECTORY_ENTRY
  ) {
    const nameLength = directory.getUint16(at + 28, true)
    const name = decoder.decode(
      new Uint8Array(directory.buffer, at + 46, nameLength)
    )
    if (isRepositoryEntry(name)) {
      const uncompressed = directory.getUint32(at + 24, true)
      return uncompressed === ZIP64 ? null : uncompressed
    }
    at +=
      46 +
      nameLength +
      directory.getUint16(at + 30, true) +
      directory.getUint16(at + 32, true)
  }
  return null
}
