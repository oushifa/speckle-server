import { deflateRawSync, inflateRawSync } from 'node:zlib'

export type ZipEntry = {
  name: string
  data: Buffer
  compressionMethod?: number
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[i] = c >>> 0
  }
  return table
})()

const crc32 = (buf: Buffer): number => {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

/**
 * Parse a standard ZIP archive (e.g. .docx) into its entries using Node built-in zlib.
 */
export const readZipEntries = (zipBuffer: Buffer): Map<string, ZipEntry> => {
  // Locate End of Central Directory (EOCD) signature 0x06054b50 from end of buffer
  const minEocdPos = Math.max(0, zipBuffer.length - 65557)
  let eocdPos = -1
  for (let i = zipBuffer.length - 22; i >= minEocdPos; i--) {
    if (zipBuffer.readUInt32LE(i) === 0x06054b50) {
      eocdPos = i
      break
    }
  }
  if (eocdPos < 0) {
    throw new Error('Invalid ZIP archive: EOCD record not found')
  }

  const totalEntries = zipBuffer.readUInt16LE(eocdPos + 10)
  const centralDirOffset = zipBuffer.readUInt32LE(eocdPos + 16)

  const entries = new Map<string, ZipEntry>()
  let offset = centralDirOffset

  for (let i = 0; i < totalEntries; i++) {
    if (zipBuffer.readUInt32LE(offset) !== 0x02014b50) {
      throw new Error(`Invalid ZIP central directory header at offset ${offset}`)
    }
    const compressionMethod = zipBuffer.readUInt16LE(offset + 10)
    const compressedSize = zipBuffer.readUInt32LE(offset + 20)
    const fileNameLen = zipBuffer.readUInt16LE(offset + 28)
    const extraLen = zipBuffer.readUInt16LE(offset + 30)
    const commentLen = zipBuffer.readUInt16LE(offset + 32)
    const localHeaderOffset = zipBuffer.readUInt32LE(offset + 42)

    const name = zipBuffer.toString('utf8', offset + 46, offset + 46 + fileNameLen)
    offset += 46 + fileNameLen + extraLen + commentLen

    // Read local file header to find exact start of compressed data
    if (zipBuffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error(`Invalid ZIP local file header for entry ${name}`)
    }
    const localNameLen = zipBuffer.readUInt16LE(localHeaderOffset + 26)
    const localExtraLen = zipBuffer.readUInt16LE(localHeaderOffset + 28)
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen
    const compressedSlice = zipBuffer.subarray(dataStart, dataStart + compressedSize)

    let data: Buffer
    if (compressionMethod === 0) {
      data = Buffer.from(compressedSlice)
    } else if (compressionMethod === 8) {
      data = inflateRawSync(compressedSlice)
    } else {
      throw new Error(
        `Unsupported ZIP compression method ${compressionMethod} for ${name}`
      )
    }

    entries.set(name, { name, data, compressionMethod })
  }

  return entries
}

/**
 * Write entries into a valid standard ZIP archive buffer (UTF-8 filenames enabled).
 */
export const writeZipEntries = (entries: ZipEntry[]): Buffer => {
  const localParts: Buffer[] = []
  const centralParts: Buffer[] = []
  let offset = 0

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8')
    const isDir = entry.name.endsWith('/')
    const rawData = isDir ? Buffer.alloc(0) : entry.data
    const method = isDir ? 0 : entry.compressionMethod ?? 8
    const compressed = method === 8 ? deflateRawSync(rawData) : rawData
    const crc = crc32(rawData)
    const flags = 0x0800 // UTF-8 filename encoding

    // Local file header (30 bytes + name)
    const localHeader = Buffer.alloc(30)
    localHeader.writeUInt32LE(0x04034b50, 0)
    localHeader.writeUInt16LE(20, 4) // version needed
    localHeader.writeUInt16LE(flags, 6)
    localHeader.writeUInt16LE(method, 8)
    localHeader.writeUInt16LE(0, 10) // mod time
    localHeader.writeUInt16LE(0x21, 12) // mod date
    localHeader.writeUInt32LE(crc, 14)
    localHeader.writeUInt32LE(compressed.length, 18)
    localHeader.writeUInt32LE(rawData.length, 22)
    localHeader.writeUInt16LE(nameBuf.length, 26)
    localHeader.writeUInt16LE(0, 28) // extra len

    localParts.push(localHeader, nameBuf, compressed)

    // Central directory header (46 bytes + name)
    const centralHeader = Buffer.alloc(46)
    centralHeader.writeUInt32LE(0x02014b50, 0)
    centralHeader.writeUInt16LE(20, 4) // version made by
    centralHeader.writeUInt16LE(20, 6) // version needed
    centralHeader.writeUInt16LE(flags, 8)
    centralHeader.writeUInt16LE(method, 10)
    centralHeader.writeUInt16LE(0, 12)
    centralHeader.writeUInt16LE(0x21, 14)
    centralHeader.writeUInt32LE(crc, 16)
    centralHeader.writeUInt32LE(compressed.length, 20)
    centralHeader.writeUInt32LE(rawData.length, 24)
    centralHeader.writeUInt16LE(nameBuf.length, 28)
    centralHeader.writeUInt16LE(0, 30) // extra len
    centralHeader.writeUInt16LE(0, 32) // comment len
    centralHeader.writeUInt16LE(0, 34) // disk number
    centralHeader.writeUInt16LE(0, 36) // internal attrs
    centralHeader.writeUInt32LE(isDir ? 0x10 : 0, 38) // external attrs
    centralHeader.writeUInt32LE(offset, 42)

    centralParts.push(centralHeader, nameBuf)
    offset += localHeader.length + nameBuf.length + compressed.length
  }

  const centralDirBuf = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralDirBuf.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)

  return Buffer.concat([...localParts, centralDirBuf, eocd])
}
