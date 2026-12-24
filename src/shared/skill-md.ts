/** Hermes-style SKILL.md: YAML frontmatter plus instructions. */

export interface SkillDocument {
  name: string
  description: string
  version: string
  author?: string
  tags: string[]
  body: string
}

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/** Folder-safe slug. Rejects traversal and empty names. */
export function skillSlug(raw: string): string {
  const slug = raw
    .trim()
    .toLowerCase()
    .replace(/['"]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
  if (!slug || !SLUG.test(slug) || slug === '.' || slug === '..') {
    throw new Error(`Invalid skill name "${raw}"`)
  }
  return slug
}

export function parseSkillMarkdown(content: string): SkillDocument {
  const fallback: SkillDocument = {
    name: '',
    description: '',
    version: '1.0.0',
    tags: [],
    body: content.trim()
  }
  if (!content.startsWith('---')) {
    const heading = /^#\s+(.+)$/m.exec(content)
    if (heading) fallback.name = heading[1].trim()
    const para = content.split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('#') && l !== '---')
    if (para) fallback.description = para.slice(0, 240)
    return fallback
  }
  const end = content.indexOf('\n---', 3)
  if (end < 0) return fallback
  const fm = content.slice(3, end)
  const body = content.slice(end + 4).replace(/^\r?\n/, '')
  const take = (key: string): string => {
    const m = new RegExp(`^${key}:\\s*(.+)$`, 'm').exec(fm)
    if (!m) return ''
    return m[1].trim().replace(/^['"]|['"]$/g, '')
  }
  const tagsRaw = take('tags')
  const tags = tagsRaw
    ? tagsRaw
        .replace(/^\[|\]$/g, '')
        .split(',')
        .map((t) => t.trim().replace(/^['"]|['"]$/g, ''))
        .filter(Boolean)
    : []
  return {
    name: take('name'),
    description: take('description'),
    version: take('version') || '1.0.0',
    author: take('author') || undefined,
    tags,
    body: body.trim()
  }
}

export function serializeSkillMarkdown(doc: SkillDocument): string {
  const lines = [
    '---',
    `name: ${doc.name}`,
    `description: ${doc.description.replace(/\n/g, ' ')}`,
    `version: ${doc.version || '1.0.0'}`
  ]
  if (doc.author) lines.push(`author: ${doc.author}`)
  if (doc.tags.length) lines.push(`tags: [${doc.tags.join(', ')}]`)
  lines.push('---', '', doc.body.trim(), '')
  return lines.join('\n')
}
