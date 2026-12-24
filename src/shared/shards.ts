import type { CatalogPack } from './types'

export interface ShardFile {
  fileName: string
  url: string
  sizeGb: number
  sha256?: string
}

const SPLIT = /-(\d{5})-of-(\d{5})\.gguf$/i

/** llama.cpp split name, for example `model-00001-of-00002.gguf`. */
export function splitShard(fileName: string): { index: number; total: number } | null {
  const base = fileName.split(/[/\\]/).pop() ?? fileName
  const match = SPLIT.exec(base)
  if (!match) return null
  const index = Number(match[1])
  const total = Number(match[2])
  if (!index || !total || index > total) return null
  return { index, total }
}

/** Files to download. A pack with no `files` list is a single GGUF. */
export function packShards(pack: Pick<CatalogPack, 'url' | 'sizeGb' | 'files'>): ShardFile[] {
  if (pack.files && pack.files.length > 0) {
    return [...pack.files].sort((a, b) => a.fileName.localeCompare(b.fileName))
  }
  const fileName = decodeURIComponent(pack.url.split('/').pop() ?? 'model.gguf')
  return [{ fileName, url: pack.url, sizeGb: pack.sizeGb }]
}

/** The shard llama-server must be pointed at. It finds the siblings itself. */
export function firstShard(files: ShardFile[]): ShardFile {
  const ranked = [...files].sort((a, b) => {
    const as = splitShard(a.fileName)
    const bs = splitShard(b.fileName)
    if (as && bs) return as.index - bs.index
    if (as) return -1
    if (bs) return 1
    return a.fileName.localeCompare(b.fileName)
  })
  const first = ranked[0]
  if (!first) throw new Error('A model pack has no files')
  return first
}
