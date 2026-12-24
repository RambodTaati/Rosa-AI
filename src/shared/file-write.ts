/** Large workspace writes. Content is written in chunks so one big string does not fail as a single disk write. */
import { promises as fs } from 'node:fs'
import * as path from 'node:path'

/** Per call. Larger files are written with append chunks. */
export const MAX_WRITE_BYTES = 32 * 1024 * 1024
export const WRITE_CHUNK_BYTES = 256 * 1024

export async function writeTextFile(abs: string, content: string, append = false): Promise<number> {
  const bytes = Buffer.byteLength(content, 'utf8')
  if (bytes > MAX_WRITE_BYTES) {
    throw new Error('محتوا از سقف ۳۲ مگابایت این نوشتن بیشتر است. بقیه را با append بنویس.')
  }
  await fs.mkdir(path.dirname(abs), { recursive: true })
  const buf = Buffer.from(content, 'utf8')
  const handle = await fs.open(abs, append ? 'a' : 'w')
  try {
    for (let offset = 0; offset < buf.length; offset += WRITE_CHUNK_BYTES) {
      const end = Math.min(offset + WRITE_CHUNK_BYTES, buf.length)
      await handle.write(buf, offset, end - offset)
    }
  } finally {
    await handle.close()
  }
  return content.length
}
