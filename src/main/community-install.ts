/** Install a community skill or tool into a Rosa data folder. */
import { promises as fs } from 'node:fs'
import * as path from 'node:path'
import type { CustomTool } from '../shared/types'
import { communitySource, type HubItem } from '../shared/community'
import { parseSkillMarkdown, skillSlug } from '../shared/skill-md'
import { assertTemplateSafe } from '../shared/tool-template'

async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8')) as T
  } catch {
    return fallback
  }
}

async function writeJson(file: string, data: unknown): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, JSON.stringify(data, null, 2), 'utf8')
}

export async function installCommunitySkill(dataRoot: string, item: HubItem, markdown: string, repo: string): Promise<string> {
  if (item.kind !== 'skill') throw new Error('This hub item is not a skill')
  const parsed = parseSkillMarkdown(markdown)
  if (!parsed.name || !parsed.body) throw new Error('Community skill is missing a name or instructions')
  const slug = skillSlug(item.id)
  const id = `community/${slug}`
  const dir = path.join(dataRoot, 'skills', 'community', slug)
  await fs.mkdir(dir, { recursive: true })
  const header = markdown.startsWith('---')
    ? markdown
    : `---\nname: ${parsed.name}\ndescription: ${parsed.description || item.description}\nversion: ${item.version}\nauthor: ${item.author}\n---\n\n${parsed.body}\n`
  await fs.writeFile(path.join(dir, 'SKILL.md'), header, 'utf8')
  await fs.writeFile(path.join(dir, 'SOURCE.txt'), `${communitySource(repo, item.id)}\n`, 'utf8')
  const stateFile = path.join(dataRoot, 'skills.json')
  const state = await readJson<{ enabled?: string[]; seeded?: boolean }>(stateFile, { enabled: [] })
  const enabled = Array.isArray(state.enabled) ? state.enabled : []
  if (!enabled.includes(id)) enabled.push(id)
  await writeJson(stateFile, { ...state, enabled })
  return id
}

export async function installCommunityTool(dataRoot: string, item: HubItem, raw: string, repo: string): Promise<CustomTool> {
  if (item.kind !== 'tool') throw new Error('This hub item is not a tool')
  const parsed = JSON.parse(raw) as Partial<CustomTool>
  const name = String(parsed.name ?? item.name).trim().toLowerCase().replace(/\s+/g, '_')
  if (!/^[a-z][a-z0-9_]{1,40}$/.test(name)) throw new Error('Community tool name is invalid')
  const description = String(parsed.description ?? item.description).trim()
  if (!description) throw new Error('Community tool needs a description')
  if (parsed.kind !== 'shell' && parsed.kind !== 'fetch') throw new Error('Community tool kind must be shell or fetch')
  const template = String(parsed.template ?? '')
  assertTemplateSafe(template)
  const now = Date.now()
  const tool: CustomTool = {
    id: name,
    name,
    description,
    parameters: parsed.parameters?.type === 'object' ? parsed.parameters : { type: 'object', properties: {} },
    kind: parsed.kind,
    template,
    enabled: true,
    createdBy: 'user',
    createdAt: now,
    updatedAt: now,
    source: communitySource(repo, item.id),
    consented: false
  }
  const listFile = path.join(dataRoot, 'custom-tools.json')
  const list = await readJson<CustomTool[]>(listFile, [])
  const next = list.filter((entry) => entry.id !== tool.id && entry.name !== tool.name)
  next.push(tool)
  await writeJson(listFile, next)
  const toolsDir = path.join(dataRoot, 'tools')
  await fs.mkdir(toolsDir, { recursive: true })
  await writeJson(path.join(toolsDir, `${tool.name}.json`), tool)
  await fs.writeFile(path.join(toolsDir, `${tool.name}.template`), tool.template, 'utf8')
  return tool
}
