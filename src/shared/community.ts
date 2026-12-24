/** Community hub index, share scrubbing, and the consent gate for installed tools. */

export const DEFAULT_HUB_REPO = 'RambodTaati/Rosa-AI'

export type HubKind = 'skill' | 'tool'

export interface HubItem {
  id: string
  kind: HubKind
  name: string
  nameFa?: string
  description: string
  path: string
  author: string
  version: string
  tags: string[]
}

export interface HubIndex {
  version: number
  items: HubItem[]
}

export interface ScrubFinding {
  kind: 'secret' | 'path' | 'ip' | 'email' | 'phone'
  sample: string
}

const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/

export function parseHubRepo(value: string): { owner: string; repo: string } | null {
  const trimmed = value.trim()
  if (!REPO.test(trimmed)) return null
  const [owner, repo] = trimmed.split('/')
  if (!owner || !repo) return null
  return { owner, repo }
}

export function hubRepoReady(value: string): boolean {
  const parsed = parseHubRepo(value)
  return Boolean(parsed && !parsed.owner.includes('<') && !parsed.repo.includes('<'))
}

function asItem(raw: unknown): HubItem {
  if (!raw || typeof raw !== 'object') throw new Error('Hub item must be an object')
  const item = raw as Record<string, unknown>
  const id = String(item.id ?? '')
  const kind = item.kind
  const path = String(item.path ?? '')
  if (!ID.test(id)) throw new Error(`Invalid hub id "${id}"`)
  if (kind !== 'skill' && kind !== 'tool') throw new Error(`Hub item ${id} needs kind skill or tool`)
  if (!path.startsWith(kind === 'skill' ? 'skills/' : 'tools/') || path.includes('..') || path.includes('\\')) {
    throw new Error(`Hub item ${id} has an unsafe path`)
  }
  const name = String(item.name ?? '').trim()
  const description = String(item.description ?? '').trim()
  if (!name || !description) throw new Error(`Hub item ${id} needs a name and a description`)
  return {
    id,
    kind,
    name,
    nameFa: typeof item.nameFa === 'string' ? item.nameFa : undefined,
    description,
    path,
    author: String(item.author ?? 'Rosa AI community'),
    version: String(item.version ?? '1.0.0'),
    tags: Array.isArray(item.tags) ? item.tags.map((tag) => String(tag)) : []
  }
}

export function parseHubIndex(raw: unknown): HubIndex {
  const value = typeof raw === 'string' ? (JSON.parse(raw) as unknown) : raw
  if (!value || typeof value !== 'object') throw new Error('Hub index must be an object')
  const index = value as Record<string, unknown>
  if (index.version !== 1) throw new Error('Hub index version must be 1')
  if (!Array.isArray(index.items)) throw new Error('Hub index needs an items array')
  const items = index.items.map(asItem)
  const seen = new Set<string>()
  for (const item of items) {
    const key = `${item.kind}:${item.id}`
    if (seen.has(key)) throw new Error(`Duplicate hub item ${key}`)
    seen.add(key)
  }
  return { version: 1, items }
}

export function searchHubItems(items: HubItem[], query: string): HubItem[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return items
  return items.filter((item) => {
    const hay = [item.id, item.name, item.nameFa ?? '', item.description, item.author, ...item.tags].join(' ').toLowerCase()
    return hay.includes(needle)
  })
}

const RULES: { kind: ScrubFinding['kind']; pattern: RegExp; replacement: string }[] = [
  { kind: 'secret', pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{20,}\b/g, replacement: '[redacted-secret]' },
  { kind: 'secret', pattern: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, replacement: '[redacted-secret]' },
  { kind: 'secret', pattern: /\b(?:sk|rk)-[A-Za-z0-9_-]{16,}\b/g, replacement: '[redacted-secret]' },
  { kind: 'secret', pattern: /\bBearer\s+[A-Za-z0-9._\-+=\/]{12,}/gi, replacement: 'Bearer [redacted-secret]' },
  {
    kind: 'secret',
    pattern: /\b(?:api[_-]?key|secret|password|token)\s*[:=]\s*['"]?[^\s'"]{8,}/gi,
    replacement: '[redacted-secret]'
  },
  { kind: 'path', pattern: /\b[A-Za-z]:\\Users\\[^\\\s]+(?:\\[^\s]*)?/g, replacement: '[redacted-path]' },
  { kind: 'path', pattern: /\/(?:home|Users)\/[^/\s]+(?:\/[^\s]*)?/g, replacement: '[redacted-path]' },
  { kind: 'ip', pattern: /\b(?:\d{1,3}\.){3}\d{1,3}\b/g, replacement: '[redacted-ip]' },
  { kind: 'email', pattern: /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, replacement: '[redacted-email]' },
  { kind: 'phone', pattern: /(?:\+|00)?\d[\d\s().-]{8,}\d/g, replacement: '[redacted-phone]' }
]

export function scrubShareContent(text: string): { text: string; findings: ScrubFinding[] } {
  let next = text
  const findings: ScrubFinding[] = []
  for (const rule of RULES) {
    next = next.replace(rule.pattern, (match) => {
      findings.push({ kind: rule.kind, sample: match.slice(0, 48) })
      return rule.replacement
    })
  }
  return { text: next, findings }
}

export function communityToolNeedsConsent(tool: { source?: string; consented?: boolean }): boolean {
  return Boolean(tool.source?.startsWith('community:') && tool.consented !== true)
}

export function communitySource(repo: string, id: string): string {
  return `community:${repo}:${id}`
}
