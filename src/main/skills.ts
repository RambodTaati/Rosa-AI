/**
 * Skills on disk, Hermes-style.
 * Layout: <rosa>/skills/<category>/<slug>/SKILL.md
 * Enablement is a separate list so editing a file does not turn a skill off.
 */
import { promises as fsp } from 'node:fs'
import * as path from 'node:path'
import type { SkillDraft, SkillInfo } from '../shared/types'
import { parseSkillMarkdown, serializeSkillMarkdown, skillSlug } from '../shared/skill-md'
import { SEED_SKILLS } from './skill-seed'
import { loadSkillState, rosaRoot, saveSkillState, writeText } from './store'

function skillsRoot(): string {
  return path.join(rosaRoot(), 'skills')
}

function skillDir(category: string, slug: string): string {
  return path.join(skillsRoot(), skillSlug(category), skillSlug(slug))
}

function skillId(category: string, slug: string): string {
  return `${skillSlug(category)}/${skillSlug(slug)}`
}

function splitId(id: string): { category: string; slug: string; parts: string[] } {
  const parts = id.split('/').filter(Boolean).map((part) => skillSlug(part))
  if (parts.length < 2) throw new Error(`Invalid skill id "${id}"`)
  const slug = parts[parts.length - 1]!
  const category = parts.slice(0, -1).join('/')
  return { category, slug, parts }
}

async function walkSkills(): Promise<{ id: string; file: string; category: string }[]> {
  const root = skillsRoot()
  const out: { id: string; file: string; category: string }[] = []
  async function walk(dir: string, parts: string[]): Promise<void> {
    let entries
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    if (parts.length >= 2) {
      const file = path.join(dir, 'SKILL.md')
      try {
        await fsp.access(file)
        out.push({ id: parts.join('/'), file, category: parts.slice(0, -1).join('/') })
        return
      } catch {
        /* keep walking nested category folders */
      }
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue
      await walk(path.join(dir, entry.name), [...parts, entry.name])
    }
  }
  await walk(root, [])
  return out
}

export async function seedSkills(): Promise<void> {
  await fsp.mkdir(skillsRoot(), { recursive: true })
  for (const seed of SEED_SKILLS) {
    const file = path.join(skillDir(seed.category, seed.slug), 'SKILL.md')
    try {
      await fsp.access(file)
    } catch {
      const md = serializeSkillMarkdown({
        name: seed.name,
        description: seed.description,
        version: '1.0.0',
        author: 'Rosa',
        tags: seed.tags,
        body: seed.body
      })
      await writeText(file, md)
    }
  }
  const state = await loadSkillState()
  const ids = SEED_SKILLS.map((s) => skillId(s.category, s.slug))
  if (!state.seeded) {
    const enabled = new Set([...state.enabled, ...ids])
    await saveSkillState({ enabled: [...enabled], seeded: true })
  } else if (!state.enabled.includes('bundled/find-skills')) {
    state.enabled.push('bundled/find-skills')
    await saveSkillState(state)
  }
}

async function readSkill(id: string, file: string, category: string, enabled: Set<string>): Promise<SkillInfo> {
  const raw = await fsp.readFile(file, 'utf8')
  const doc = parseSkillMarkdown(raw)
  const st = await fsp.stat(file)
  const slug = id.split('/')[1] ?? id
  return {
    id,
    name: doc.name || slug,
    description: doc.description,
    version: doc.version,
    category,
    source: category === 'bundled' ? 'bundled' : 'created',
    enabled: enabled.has(id),
    author: doc.author,
    tags: doc.tags,
    body: doc.body,
    path: file,
    updatedAt: st.mtimeMs
  }
}

export async function listSkills(): Promise<SkillInfo[]> {
  await seedSkills()
  const state = await loadSkillState()
  const enabled = new Set(state.enabled)
  const found = await walkSkills()
  const skills = await Promise.all(found.map((s) => readSkill(s.id, s.file, s.category, enabled)))
  skills.sort((a, b) => a.name.localeCompare(b.name))
  return skills.map(({ body: _body, ...rest }) => rest)
}

export async function getSkill(id: string): Promise<SkillInfo> {
  await seedSkills()
  const { category, slug, parts } = splitId(id)
  const file = path.join(skillsRoot(), ...parts, 'SKILL.md')
  try {
    await fsp.access(file)
  } catch {
    throw new Error(`Skill "${id}" not found`)
  }
  const state = await loadSkillState()
  return readSkill(parts.join('/'), file, category, new Set(state.enabled))
}

export async function saveSkill(draft: SkillDraft): Promise<SkillInfo> {
  await seedSkills()
  const name = draft.name.trim()
  const description = draft.description.trim()
  const body = draft.body.trim()
  if (!name || !description || !body) throw new Error('A skill needs a name, a description and instructions')
  const category = skillSlug(draft.category?.trim() || 'created')
  const slug = draft.id ? splitId(draft.id).slug : skillSlug(name)
  if (draft.id) {
    const existing = splitId(draft.id)
    if (existing.category !== category || existing.slug !== slug) {
      await removeSkill(draft.id)
    }
  }
  const id = skillId(category, slug)
  const file = path.join(skillDir(category, slug), 'SKILL.md')
  const md = serializeSkillMarkdown({
    name,
    description,
    version: draft.version?.trim() || '1.0.0',
    author: category === 'bundled' ? 'Rosa' : 'Rosa agent',
    tags: draft.tags ?? [],
    body
  })
  await writeText(file, md)
  if (draft.enabled !== false) {
    const state = await loadSkillState()
    if (!state.enabled.includes(id)) {
      state.enabled.push(id)
      await saveSkillState(state)
    }
  }
  return getSkill(id)
}

export async function removeSkill(id: string): Promise<void> {
  const { parts } = splitId(id)
  await fsp.rm(path.join(skillsRoot(), ...parts), { recursive: true, force: true })
  const state = await loadSkillState()
  state.enabled = state.enabled.filter((x) => x !== parts.join('/'))
  await saveSkillState(state)
}

export async function setSkillEnabled(id: string, enabled: boolean): Promise<SkillInfo[]> {
  const canonical = splitId(id).parts.join('/')
  await getSkill(canonical)
  const state = await loadSkillState()
  state.enabled = state.enabled.filter((x) => x !== canonical)
  if (enabled) state.enabled.push(canonical)
  await saveSkillState(state)
  return listSkills()
}

/** Progressive disclosure: names and descriptions only. Full text is loaded with read_skill. */
export async function skillsForPrompt(): Promise<string> {
  const skills = await listSkills()
  const enabled = skills.filter((s) => s.enabled)
  if (!enabled.length) return ''
  const index = enabled.map((s) => `- ${s.id}: ${s.description}`).join('\n')
  return `## Skills\nOnly names and descriptions are listed. Call read_skill only when a skill description clearly matches the current request. Do not call read_skill for unrelated requests. Save or improve a skill with skill_manage.\n${index}`
}

async function copyTree(src: string, dest: string): Promise<void> {
  await fsp.mkdir(dest, { recursive: true })
  const entries = await fsp.readdir(src, { withFileTypes: true })
  for (const entry of entries) {
    const from = path.join(src, entry.name)
    const to = path.join(dest, entry.name)
    if (entry.isDirectory()) await copyTree(from, to)
    else if (entry.isFile()) await fsp.copyFile(from, to)
  }
}

/** Import Hermes skill folders: SKILL.md plus references/ and scripts/, including nested categories. */
export async function importSkillsFromFolder(source: string): Promise<{ imported: number; ids: string[] }> {
  await seedSkills()
  const found: { dir: string; parts: string[] }[] = []
  async function walk(dir: string, parts: string[]): Promise<void> {
    const entries = await fsp.readdir(dir, { withFileTypes: true })
    const hasSkill = entries.some((entry) => entry.isFile() && entry.name === 'SKILL.md')
    if (hasSkill && parts.length) {
      found.push({ dir, parts })
      return
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name === 'references' || entry.name === 'scripts' || entry.name.startsWith('.')) continue
      await walk(path.join(dir, entry.name), [...parts, entry.name])
    }
  }
  const rootStat = await fsp.stat(source)
  if (!rootStat.isDirectory()) throw new Error('Choose a folder of skills')
  const top = await fsp.readdir(source)
  if (top.includes('SKILL.md')) found.push({ dir: source, parts: [path.basename(source)] })
  else await walk(source, [])
  if (!found.length) throw new Error('No SKILL.md files found in that folder')
  const ids: string[] = []
  const state = await loadSkillState()
  for (const skill of found) {
    const parts = skill.parts.map((part, index) => {
      try {
        return skillSlug(part)
      } catch {
        return `skill-${index + 1}`
      }
    })
    const idParts = parts.length === 1 ? ['imported', parts[0]!] : parts
    const dest = path.join(skillsRoot(), ...idParts)
    await copyTree(skill.dir, dest)
    const id = idParts.join('/')
    ids.push(id)
    if (!state.enabled.includes(id)) state.enabled.push(id)
  }
  await saveSkillState(state)
  return { imported: ids.length, ids }
}
