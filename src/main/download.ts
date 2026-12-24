/**
 * Resumable file download. A `.part` sibling is appended when the server
 * honors Range, and renamed into place only after the write finishes.
 */
import { createWriteStream, promises as fsp } from 'node:fs'
import * as path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { interpretDownloadStatus, rangeRequestHeaders, totalBytesFromHeaders } from '../shared/download-plan'
import { replaceFileAtomic } from '../shared/atomic-write'

export interface DownloadOptions {
  url: string
  dest: string
  signal?: AbortSignal
  headers?: Record<string, string>
  onProgress?: (received: number, total: number, resumed: boolean) => void
}

export async function downloadToFile(opts: DownloadOptions): Promise<{ bytes: number; resumed: boolean }> {
  await fsp.mkdir(path.dirname(opts.dest), { recursive: true })
  const part = `${opts.dest}.part`
  let existing = 0
  try {
    const st = await fsp.stat(part)
    existing = st.size
  } catch {
    existing = 0
  }

  const res = await fetch(opts.url, {
    headers: { 'user-agent': 'Rosa', ...rangeRequestHeaders(existing), ...(opts.headers ?? {}) },
    redirect: 'follow',
    signal: opts.signal
  })
  const mode = interpretDownloadStatus(res.status, existing)
  if (mode === 'fail') {
    const detail = (await res.text().catch(() => '')).slice(0, 180)
    if (res.status === 401 || res.status === 403) {
      throw new Error(
        `Download failed: HTTP ${res.status}. This file may be gated. Add a Hugging Face token in Settings and accept the model license.`
      )
    }
    throw new Error(`Download failed: HTTP ${res.status} ${detail}`)
  }
  if (mode === 'already-complete') {
    await replaceFileAtomic(part, opts.dest)
    opts.onProgress?.(existing, existing, true)
    return { bytes: existing, resumed: true }
  }

  const resumed = mode === 'append'
  if (!resumed && existing > 0) {
    await fsp.rm(part, { force: true })
    existing = 0
  }
  if (!res.body) throw new Error('Download returned an empty body')

  const total = totalBytesFromHeaders(res.status, res.headers.get('content-range'), res.headers.get('content-length'), existing)
  let received = existing
  let lastEmit = 0
  const nodeStream = Readable.fromWeb(res.body as import('node:stream/web').ReadableStream<Uint8Array>)
  nodeStream.on('data', (chunk: Buffer) => {
    received += chunk.length
    const now = Date.now()
    if (now - lastEmit > 400) {
      lastEmit = now
      opts.onProgress?.(received, total, resumed)
    }
  })
  await pipeline(nodeStream, createWriteStream(part, { flags: resumed ? 'a' : 'w' }))
  await replaceFileAtomic(part, opts.dest)
  opts.onProgress?.(received, total || received, resumed)
  return { bytes: received, resumed }
}

export async function readFileHeader(file: string, n: number): Promise<Uint8Array> {
  const fh = await fsp.open(file, 'r')
  try {
    const buf = Buffer.alloc(n)
    const { bytesRead } = await fh.read(buf, 0, n, 0)
    return buf.subarray(0, bytesRead)
  } finally {
    await fh.close()
  }
}
