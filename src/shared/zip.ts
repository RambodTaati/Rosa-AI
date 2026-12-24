/** Minimal ZIP reader for DOCX, XLSX and PPTX. Stored and deflated entries only. */
import { inflateRawSync } from 'node:zlib'

export interface ZipEntry {
  name: string
  data: Buffer
}

const LOCAL = 0x04034b50
const CENTRAL = 0x02014b50
const EOCD = 0x06054b50

function u16(buf: Buffer, offset: number): number {
  return buf.readUInt16LE(offset)
}

function u32(buf: Buffer, offset: number): number {
  return buf.readUInt32LE(offset)
}

/** Read every file entry. Directory names ending in / are skipped. */
export function readZip(buf: Buffer): ZipEntry[] {
  let eocd = -1
  for (let i = buf.length - 22; i >= 0 && i >= buf.length - 22 - 0xffff; i--) {
    if (u32(buf, i) === EOCD) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error('Not a ZIP archive')
  const count = u16(buf, eocd + 10)
  let offset = u32(buf, eocd + 16)
  const out: ZipEntry[] = []
  for (let n = 0; n < count; n++) {
    if (u32(buf, offset) !== CENTRAL) throw new Error('ZIP central directory is damaged')
    const method = u16(buf, offset + 10)
    const compressed = u32(buf, offset + 20)
    const nameLen = u16(buf, offset + 28)
    const extraLen = u16(buf, offset + 30)
    const commentLen = u16(buf, offset + 32)
    const localOff = u32(buf, offset + 42)
    const name = buf.subarray(offset + 46, offset + 46 + nameLen).toString('utf8')
    offset += 46 + nameLen + extraLen + commentLen
    if (name.endsWith('/')) continue
    if (u32(buf, localOff) !== LOCAL) throw new Error(`ZIP entry ${name} is damaged`)
    const localName = u16(buf, localOff + 26)
    const localExtra = u16(buf, localOff + 28)
    const start = localOff + 30 + localName + localExtra
    const slice = buf.subarray(start, start + compressed)
    let data: Buffer
    if (method === 0) data = Buffer.from(slice)
    else if (method === 8) data = inflateRawSync(slice)
    else throw new Error(`ZIP entry ${name} uses unsupported compression ${method}`)
    out.push({ name: name.replace(/\\/g, '/'), data })
  }
  return out
}

export function zipText(entries: ZipEntry[], name: string): string {
  const hit = entries.find((entry) => entry.name === name)
  return hit ? hit.data.toString('utf8') : ''
}

/** Uncompressed ZIP, used by tests to build a tiny Office file. */
export function writeStoredZip(files: { name: string; data: string | Buffer }[]): Buffer {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  for (const file of files) {
    const name = Buffer.from(file.name, 'utf8')
    const data = Buffer.isBuffer(file.data) ? file.data : Buffer.from(file.data, 'utf8')
    const local = Buffer.alloc(30 + name.length)
    local.writeUInt32LE(LOCAL, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0, 8)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(name.length, 26)
    name.copy(local, 30)
    const central = Buffer.alloc(46 + name.length)
    central.writeUInt32LE(CENTRAL, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt32LE(data.length, 20)
    central.writeUInt32LE(data.length, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt32LE(offset, 42)
    name.copy(central, 46)
    locals.push(local, data)
    centrals.push(central)
    offset += local.length + data.length
  }
  const centralSize = centrals.reduce((n, part) => n + part.length, 0)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(EOCD, 0)
  eocd.writeUInt16LE(files.length, 8)
  eocd.writeUInt16LE(files.length, 10)
  eocd.writeUInt32LE(centralSize, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, ...centrals, eocd])
}
