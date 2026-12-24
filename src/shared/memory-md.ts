/** Parse Rosa and Hermes MEMORY.md / USER.md into memory entries. */
import type { MemoryEntry } from './types'

export interface ParsedMemory {
  entries: { key: string; content: string; kind: MemoryEntry['kind'] }[]
  profile: string
}

const KINDS = new Set(['fact', 'preference', 'convention', 'lesson', 'other'])

export function parseMemoryMarkdown(text: string): ParsedMemory['entries'] {
  const raw = text.replace(/^\uFEFF/, '').trim()
  if (!raw || raw === '_Nothing saved yet._') return []
  const entries: ParsedMemory['entries'] = []
  const sections = raw.split(/^##\s+/m)
  if (sections.length > 1) {
    for (const section of sections.slice(1)) {
      const nl = section.indexOf('\n')
      const key = (nl < 0 ? section : section.slice(0, nl)).trim()
      let body = (nl < 0 ? '' : section.slice(nl + 1)).trim()
      let kind: MemoryEntry['kind'] = 'fact'
      const kindLine = /^_([a-z]+)_/m.exec(body)
      if (kindLine && KINDS.has(kindLine[1]!)) {
        kind = kindLine[1] as MemoryEntry['kind']
        body = body.replace(kindLine[0], '').trim()
      }
      if (key && body) entries.push({ key, content: body, kind })
    }
    return entries
  }
  const bullets = raw
    .split('\n')
    .map((line) => line.replace(/^[-*]\s+/, '').trim())
    .filter((line) => line && !line.startsWith('#'))
  if (bullets.length) {
    return bullets.map((line, i) => {
      const split = /^([^:]{1,80}):\s+(.+)$/.exec(line)
      return split
        ? { key: split[1]!.trim(), content: split[2]!.trim(), kind: 'fact' as const }
        : { key: `imported/${i + 1}`, content: line, kind: 'fact' as const }
    })
  }
  return [{ key: 'imported/memory', content: raw.replace(/^#.*$/m, '').trim() || raw, kind: 'fact' }]
}

export function parseUserMarkdown(text: string): string {
  return text
    .replace(/^\uFEFF/, '')
    .replace(/^#\s*User\s*/i, '')
    .replace(/^_No user profile yet\._\s*$/m, '')
    .trim()
}

export function mergeProfile(existing: string, incoming: string): string {
  const next = incoming.trim()
  const prev = existing.trim()
  if (!next) return prev
  if (!prev) return next
  if (prev.includes(next)) return prev
  return `${prev}\n\n${next}`
}
