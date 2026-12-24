/** Schema checks for skills and tools received from a peer. Tool templates are not executed. */
import { parseSkillMarkdown, skillSlug } from './skill-md'
import { assertTemplateSafe } from './tool-template'
import type { CustomTool } from './types'

export function validatePeerSkill(id: string, markdown: string): { id: string; markdown: string } {
  const parts = id.split('/').filter(Boolean)
  if (parts.length < 2) throw new Error('Skill id is incomplete')
  for (const part of parts) skillSlug(part)
  const doc = parseSkillMarkdown(markdown)
  if (!doc.name.trim() && !doc.body.trim()) throw new Error('Skill is empty')
  if (markdown.length > 80_000) throw new Error('Skill is too large')
  return { id: parts.map((part) => skillSlug(part)).join('/'), markdown }
}

export function validatePeerTool(raw: unknown): CustomTool {
  if (!raw || typeof raw !== 'object') throw new Error('Tool is not an object')
  const tool = raw as Partial<CustomTool>
  const name = String(tool.name ?? '').trim().toLowerCase().replace(/\s+/g, '_')
  if (!/^[a-z][a-z0-9_]{1,40}$/.test(name)) throw new Error('Tool name is invalid')
  const description = String(tool.description ?? '').trim()
  if (!description) throw new Error('Tool description is required')
  if (tool.kind !== 'shell' && tool.kind !== 'fetch') throw new Error('Tool kind must be shell or fetch')
  const template = String(tool.template ?? '')
  assertTemplateSafe(template)
  return {
    id: String(tool.id || name),
    name,
    description,
    parameters: tool.parameters?.type === 'object' ? tool.parameters : { type: 'object', properties: {} },
    kind: tool.kind,
    template,
    enabled: tool.enabled !== false,
    createdBy: tool.createdBy === 'user' ? 'user' : 'agent',
    createdAt: typeof tool.createdAt === 'number' ? tool.createdAt : Date.now(),
    updatedAt: typeof tool.updatedAt === 'number' ? tool.updatedAt : Date.now()
  }
}
