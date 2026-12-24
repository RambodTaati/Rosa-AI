/** Hermes-style bounds for MEMORY.md and USER.md. */
import type { MemoryEntry } from './types'

export const MEMORY_CHAR_LIMIT = 2200
export const USER_CHAR_LIMIT = 1375

export type MemoryAction = 'add' | 'replace' | 'remove'
export type MemoryTarget = 'memory' | 'user'

export function renderMemoryMarkdown(entries: MemoryEntry[]): string {
  const lines = ['# Memory', '']
  const sorted = [...entries].sort((a, b) => b.updatedAt - a.updatedAt)
  if (!sorted.length) lines.push('_Nothing saved yet._', '')
  for (const entry of sorted) {
    lines.push(`## ${entry.key}`, '', `_${entry.kind}_`, '', entry.content.trim(), '')
  }
  return lines.join('\n')
}

export function renderUserMarkdown(text: string): string {
  const profile = text.trim() || '_No user profile yet._'
  return `# User\n\n${profile}\n`
}

export function memoryBodyChars(markdown: string): number {
  return markdown.replace(/^# Memory\s*/m, '').trim().length
}

export function userBodyChars(markdown: string): number {
  return markdown.replace(/^# User\s*/im, '').replace(/^_No user profile yet\._\s*$/m, '').trim().length
}

/** Drop oldest lessons first, then oldest facts, until MEMORY.md fits. */
export function consolidateEntries(entries: MemoryEntry[], limit = MEMORY_CHAR_LIMIT): MemoryEntry[] {
  let next = [...entries]
  const fits = (): boolean => memoryBodyChars(renderMemoryMarkdown(next)) <= limit
  if (fits()) return next
  const dropOrder = [...next].sort((a, b) => {
    const lesson = Number(a.kind === 'lesson') - Number(b.kind === 'lesson')
    if (lesson !== 0) return -lesson
    return a.updatedAt - b.updatedAt
  })
  for (const victim of dropOrder) {
    if (fits()) break
    if (next.length <= 1) break
    next = next.filter((entry) => entry.id !== victim.id)
  }
  if (!fits() && next[0]) {
    const only = next[0]
    const room = Math.max(40, limit - 80)
    next = [{ ...only, content: only.content.slice(0, room) }]
  }
  return next
}

export function consolidateUserText(text: string, limit = USER_CHAR_LIMIT): string {
  const trimmed = text.trim()
  if (trimmed.length <= limit) return trimmed
  const paragraphs = trimmed.split(/\n{2,}/)
  let kept = ''
  for (let i = paragraphs.length - 1; i >= 0; i--) {
    const candidate = kept ? `${paragraphs[i]}\n\n${kept}` : paragraphs[i]!
    if (candidate.length > limit) break
    kept = candidate
  }
  return (kept || trimmed.slice(trimmed.length - limit)).trim()
}

export function applyMemoryEdit(
  current: string,
  action: MemoryAction,
  content: string,
  oldText?: string
): string {
  const body = current.trim()
  const next = content.trim()
  if (action === 'add') {
    if (!next) throw new Error('content is required')
    if (!body) return next
    if (body.includes(next)) return body
    return `${body}\n\n${next}`
  }
  const needle = (oldText ?? '').trim()
  if (!needle) throw new Error('old_text is required')
  if (!body.includes(needle)) throw new Error('old_text was not found')
  if (action === 'remove') return body.replace(needle, '').replace(/\n{3,}/g, '\n\n').trim()
  if (!next) throw new Error('content is required')
  return body.replace(needle, next).trim()
}
