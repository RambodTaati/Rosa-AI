/** Locate a GGUF and every shard of a split set, including the Strata Qwen4 path. */
import { splitShard } from './shards'

export const STRATA_QWEN4_Q6 =
  'C:\\Strata\\models\\models\\qwen4-35b-a3b\\Qwen4-35B-A3B-UD-Q6_K_XL-00001-of-00002.gguf'

export function shardSiblings(fileName: string, names: string[]): string[] {
  const base = fileName.split(/[/\\]/).pop() ?? fileName
  const split = splitShard(base)
  if (!split) return [base]
  const prefix = base.replace(/-\d{5}-of-\d{5}\.gguf$/i, '')
  const found = names
    .filter((name) => {
      const other = splitShard(name)
      return !!other && other.total === split.total && name.toLowerCase().startsWith(prefix.toLowerCase())
    })
    .sort((a, b) => (splitShard(a)?.index ?? 0) - (splitShard(b)?.index ?? 0))
  if (found.length !== split.total) {
    throw new Error(`Split GGUF is incomplete: found ${found.length} of ${split.total} shards`)
  }
  return found
}

export function leadShardName(fileName: string): string {
  const base = fileName.split(/[/\\]/).pop() ?? fileName
  const split = splitShard(base)
  if (!split) return base
  return base.replace(/-\d{5}-of-/, '-00001-of-')
}

export function guessCatalogId(fileName: string): string {
  return /qwen4-35b-a3b/i.test(fileName) ? 'qwen4-35b-a3b' : ''
}

export function guessPackId(fileName: string): string {
  const base = (fileName.split(/[/\\]/).pop() ?? fileName).toLowerCase()
  if (base.includes('ud-q6_k_xl')) return 'imported-ud-q6-k-xl'
  if (base.includes('ud-q6_k')) return 'ud-q6-k'
  if (base.includes('ud-q4_k_xl')) return 'ud-q4-k-xl'
  if (base.includes('ud-q4_k_m')) return 'ud-q4-k-m'
  if (base.includes('ud-iq3_xxs')) return 'ud-iq3-xxs'
  if (base.includes('ud-q3_k_xl')) return 'ud-q3-k-xl'
  if (base.includes('ud-q2_k_xl')) return 'ud-q2-k-xl'
  if (base.includes('ud-iq1_s')) return 'ud-iq1-s'
  if (base.includes('q8_0')) return base.includes('ud-') ? 'q8-0' : 'ggml-q8-0'
  return 'imported'
}
