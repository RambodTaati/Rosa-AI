/** Pure decisions for a resumable HTTP download. */

export type DownloadMode = 'append' | 'overwrite' | 'already-complete' | 'fail'

export function rangeRequestHeaders(existingBytes: number): Record<string, string> {
  if (existingBytes > 0) return { Range: `bytes=${existingBytes}-` }
  return {}
}

/**
 * How to treat the response given the bytes already on disk.
 * 206 continues a partial file. 200 means the server ignored Range, so start over.
 * 416 means the range is past the end — the partial file is already complete.
 */
export function interpretDownloadStatus(status: number, existingBytes: number): DownloadMode {
  if (status === 200) return 'overwrite'
  if (status === 206 && existingBytes > 0) return 'append'
  if (status === 206) return 'overwrite'
  if (status === 416 && existingBytes > 0) return 'already-complete'
  return 'fail'
}

/** Total size from Content-Range (`bytes start-end/total`) or Content-Length. */
export function totalBytesFromHeaders(
  status: number,
  contentRange: string | null,
  contentLength: string | null,
  existingBytes: number
): number {
  if (contentRange) {
    const m = /\/(\d+)\s*$/.exec(contentRange)
    if (m) return Number(m[1])
  }
  const len = Number(contentLength ?? 0)
  if (!Number.isFinite(len) || len <= 0) return 0
  if (status === 206) return existingBytes + len
  return len
}

/** GGUF files start with the ASCII magic "GGUF". */
export function looksLikeGguf(header: Uint8Array): boolean {
  return header.length >= 4 && header[0] === 0x47 && header[1] === 0x47 && header[2] === 0x55 && header[3] === 0x46
}
