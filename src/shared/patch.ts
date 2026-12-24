/** Apply a unified diff or a search/replace edit, with a small fuzzy fallback. */

export interface SearchReplace {
  path: string
  oldText: string
  newText: string
  replaceAll?: boolean
}

function splitLines(text: string): string[] {
  if (text === '') return []
  const lines = text.split('\n')
  if (text.endsWith('\n')) lines.pop()
  return lines
}

function joinLines(lines: string[], trailingNewline: boolean): string {
  if (!lines.length) return trailingNewline ? '\n' : ''
  return lines.join('\n') + (trailingNewline ? '\n' : '')
}

function normalizeWs(line: string): string {
  return line.replace(/[ \t]+/g, ' ').trim()
}

/** Exact match first, then a whitespace-insensitive window. */
export function findSpan(haystack: string, needle: string): { start: number; end: number } | null {
  if (!needle) return null
  const exact = haystack.indexOf(needle)
  if (exact >= 0) return { start: exact, end: exact + needle.length }
  const hayLines = haystack.split('\n')
  const needLines = needle.replace(/\n$/, '').split('\n')
  if (!needLines.length) return null
  for (let i = 0; i <= hayLines.length - needLines.length; i++) {
    let ok = true
    for (let j = 0; j < needLines.length; j++) {
      if (normalizeWs(hayLines[i + j] ?? '') !== normalizeWs(needLines[j] ?? '')) {
        ok = false
        break
      }
    }
    if (!ok) continue
    const start = hayLines.slice(0, i).join('\n').length + (i > 0 ? 1 : 0)
    const matched = hayLines.slice(i, i + needLines.length).join('\n')
    return { start, end: start + matched.length }
  }
  return null
}

export function applySearchReplace(source: string, edit: SearchReplace): string {
  if (!edit.oldText) throw new Error('old_text is empty')
  if (edit.replaceAll) {
    if (!source.includes(edit.oldText)) {
      const span = findSpan(source, edit.oldText)
      if (!span) throw new Error('old_text was not found')
      return source.slice(0, span.start) + edit.newText + source.slice(span.end)
    }
    return source.split(edit.oldText).join(edit.newText)
  }
  const span = findSpan(source, edit.oldText)
  if (!span) throw new Error('old_text was not found')
  const second = source.indexOf(edit.oldText, span.end)
  if (source.includes(edit.oldText) && second >= 0 && source.indexOf(edit.oldText) === span.start) {
    throw new Error('old_text matches more than once; pass replace_all or a larger unique span')
  }
  return source.slice(0, span.start) + edit.newText + source.slice(span.end)
}

interface Hunk {
  oldStart: number
  lines: string[]
}

function parseUnified(diff: string): { path: string; hunks: Hunk[] } {
  const lines = diff.replace(/\r\n/g, '\n').split('\n')
  let filePath = ''
  const hunks: Hunk[] = []
  let current: Hunk | null = null
  for (const line of lines) {
    if (line.startsWith('+++ ')) {
      filePath = line.slice(4).replace(/^b\//, '').trim()
      continue
    }
    if (line.startsWith('--- ')) continue
    const header = /^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/.exec(line)
    if (header) {
      current = { oldStart: Number(header[1]), lines: [] }
      hunks.push(current)
      continue
    }
    if (!current) continue
    if (line.startsWith('\\')) continue
    if (line.startsWith(' ') || line.startsWith('+') || line.startsWith('-')) current.lines.push(line)
  }
  if (!hunks.length) throw new Error('No unified-diff hunks found')
  return { path: filePath, hunks }
}

function hunkOldLines(hunk: Hunk): string[] {
  return hunk.lines.filter((line) => line.startsWith(' ') || line.startsWith('-')).map((line) => line.slice(1))
}

function hunkNewLines(hunk: Hunk): string[] {
  return hunk.lines.filter((line) => line.startsWith(' ') || line.startsWith('+')).map((line) => line.slice(1))
}

function locateHunk(fileLines: string[], hunk: Hunk): number {
  const oldLines = hunkOldLines(hunk)
  const hint = Math.max(0, hunk.oldStart - 1)
  const matchesAt = (index: number, fuzzy: boolean): boolean => {
    if (index < 0 || index + oldLines.length > fileLines.length) return false
    for (let i = 0; i < oldLines.length; i++) {
      const a = fileLines[index + i] ?? ''
      const b = oldLines[i] ?? ''
      if (fuzzy ? normalizeWs(a) !== normalizeWs(b) : a !== b) return false
    }
    return true
  }
  for (const fuzzy of [false, true]) {
    if (matchesAt(hint, fuzzy)) return hint
    for (let delta = 1; delta < 80; delta++) {
      if (matchesAt(hint - delta, fuzzy)) return hint - delta
      if (matchesAt(hint + delta, fuzzy)) return hint + delta
    }
    for (let i = 0; i <= fileLines.length - oldLines.length; i++) {
      if (matchesAt(i, fuzzy)) return i
    }
  }
  throw new Error(`Hunk at line ${hunk.oldStart} did not match the file`)
}

export function applyUnifiedDiff(source: string, diff: string): { path: string; text: string } {
  const parsed = parseUnified(diff)
  const trailing = source.endsWith('\n') || source === ''
  let lines = splitLines(source)
  const ordered = [...parsed.hunks].sort((a, b) => b.oldStart - a.oldStart)
  for (const hunk of ordered) {
    const at = locateHunk(lines, hunk)
    const oldCount = hunkOldLines(hunk).length
    lines = [...lines.slice(0, at), ...hunkNewLines(hunk), ...lines.slice(at + oldCount)]
  }
  return { path: parsed.path, text: joinLines(lines, trailing || source === '') }
}

export function looksLikeUnifiedDiff(text: string): boolean {
  return /^@@\s+-\d+/m.test(text) || /^---\s+/m.test(text)
}
