/** Agent- and user-authored tools. A tool is a named template, not arbitrary code. */
import { randomUUID } from 'node:crypto'
import type { CustomTool } from '../../shared/types'
import { assertTemplateSafe } from '../../shared/tool-template'
import { loadCustomTools, saveCustomTools } from '../store'

const SLUG = /^[a-z][a-z0-9_]{1,40}$/

export function assertToolName(name: string): string {
  const slug = name.trim().toLowerCase().replace(/\s+/g, '_')
  if (!SLUG.test(slug)) throw new Error('Tool name must be 2–41 characters: letters, digits, underscore')
  if (['read_file', 'write_file', 'run_shell', 'run_powershell', 'remember', 'write_skill', 'memory', 'skill_manage', 'session_search', 'create_tool'].includes(slug)) {
    throw new Error(`"${slug}" is a built-in tool name`)
  }
  return slug
}

export async function listCustomTools(): Promise<CustomTool[]> {
  return loadCustomTools()
}

export async function saveCustomTool(input: CustomTool): Promise<CustomTool> {
  const name = assertToolName(input.name)
  const description = input.description.trim()
  if (!description) throw new Error('Tool description is required')
  assertTemplateSafe(input.template)
  if (input.kind !== 'shell' && input.kind !== 'fetch') throw new Error('Tool kind must be shell or fetch')
  const list = await loadCustomTools()
  const now = Date.now()
  const id = input.id || name
  const existing = list.find((t) => t.id === id || t.name === name)
  const next: CustomTool = {
    id: existing?.id ?? id ?? randomUUID(),
    name,
    description,
    parameters: input.parameters?.type === 'object' ? input.parameters : { type: 'object', properties: {} },
    kind: input.kind,
    template: input.template,
    enabled: input.enabled !== false,
    createdBy: existing?.createdBy ?? input.createdBy ?? 'user',
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    source: input.source ?? existing?.source,
    consented: input.consented ?? existing?.consented
  }
  const idx = list.findIndex((t) => t.id === next.id)
  if (idx >= 0) list[idx] = next
  else list.push(next)
  await saveCustomTools(list)
  return next
}

export async function removeCustomTool(id: string): Promise<void> {
  const list = await loadCustomTools()
  await saveCustomTools(list.filter((t) => t.id !== id && t.name !== id))
}
