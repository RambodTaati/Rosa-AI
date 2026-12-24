/** Long-term memory: MEMORY.md and USER.md under <root>/data, plus memory.json for the Memory page. */
import { randomUUID } from 'node:crypto'
import * as path from 'node:path'
import { promises as fsp } from 'node:fs'
import type { MemoryEntry, UserProfileMemory } from '../shared/types'
import { mergeProfile, parseMemoryMarkdown, parseUserMarkdown } from '../shared/memory-md'
import {
  applyVaultTool,
  clearMemorySnapshots,
  frozenSnapshot,
  loadVault,
  saveVault,
  vaultCapacity,
  type MemoryStoreFile
} from '../shared/memory-vault'
import type { MemoryAction, MemoryTarget } from '../shared/memory-limits'
import { rosaRoot } from './store'

export { clearMemorySnapshots }

async function store(): Promise<MemoryStoreFile> {
  return loadVault(rosaRoot())
}

async function persist(next: MemoryStoreFile): Promise<MemoryStoreFile> {
  return saveVault(rosaRoot(), next)
}

export async function listMemory(): Promise<MemoryEntry[]> {
  const current = await store()
  return [...current.entries].sort((a, b) => b.updatedAt - a.updatedAt)
}

export async function searchMemory(query: string): Promise<MemoryEntry[]> {
  const terms = query.toLowerCase().split(/\s+/).filter((term) => term.length > 1)
  if (!terms.length) return []
  const current = await store()
  return current.entries
    .map((entry) => {
      const hay = `${entry.key} ${entry.content}`.toLowerCase()
      const score = terms.reduce((n, term) => n + (hay.includes(term) ? 1 : 0), 0)
      return { entry, score }
    })
    .filter((hit) => hit.score > 0)
    .sort((a, b) => b.score - a.score || b.entry.updatedAt - a.entry.updatedAt)
    .slice(0, 12)
    .map((hit) => hit.entry)
}

export async function addMemory(entry: Omit<MemoryEntry, 'id' | 'createdAt' | 'updatedAt'>): Promise<MemoryEntry> {
  const current = await store()
  const now = Date.now()
  const key = entry.key.trim()
  const existing = current.entries.find((item) => item.key === key)
  if (existing) {
    existing.content = entry.content
    existing.kind = entry.kind
    existing.updatedAt = now
    await persist(current)
    return existing
  }
  const full: MemoryEntry = { ...entry, key, id: randomUUID(), createdAt: now, updatedAt: now }
  current.entries.push(full)
  const saved = await persist(current)
  return saved.entries.find((item) => item.key === key) ?? full
}

export async function updateMemory(id: string, patch: Partial<MemoryEntry>): Promise<MemoryEntry> {
  const current = await store()
  const entry = current.entries.find((item) => item.id === id)
  if (!entry) throw new Error(`Memory entry "${id}" not found`)
  const { id: _id, createdAt: _createdAt, ...rest } = patch
  Object.assign(entry, rest, { updatedAt: Date.now() })
  await persist(current)
  return entry
}

export async function removeMemory(id: string): Promise<void> {
  const current = await store()
  current.entries = current.entries.filter((item) => item.id !== id)
  await persist(current)
}

export async function memoryCapacity(): Promise<{ used: number; limit: number; userUsed: number; userLimit: number }> {
  return vaultCapacity(await store())
}

export async function getUserProfile(): Promise<UserProfileMemory> {
  const current = await store()
  return current.userProfile ?? { text: '', updatedAt: 0 }
}

export async function saveUserProfile(text: string): Promise<UserProfileMemory> {
  const current = await store()
  current.userProfile = { text, updatedAt: Date.now() }
  const saved = await persist(current)
  return saved.userProfile
}

export async function memoryTool(input: {
  action: MemoryAction
  target: MemoryTarget
  content?: string
  oldText?: string
}): Promise<string> {
  const result = await applyVaultTool(rosaRoot(), input)
  const note = result.consolidated ? ' Memory was consolidated to stay within the character limit.' : ''
  return `Updated ${input.target === 'user' ? 'USER.md' : 'MEMORY.md'}.${note} The current session still sees the snapshot from its start.`
}

export async function sessionMemoryPrompt(sessionId: string): Promise<string> {
  const snap = await frozenSnapshot(rosaRoot(), sessionId || 'default')
  const parts: string[] = []
  if (snap.memoryMd.trim()) parts.push(`## Memory snapshot\n${snap.memoryMd.trim()}`)
  if (snap.userMd.trim()) parts.push(`## User snapshot\n${snap.userMd.trim()}`)
  return parts.join('\n\n')
}

export async function exportMemoryFiles(): Promise<{ memoryMd: string; userMd: string }> {
  await loadVault(rosaRoot())
  const memoryMd = await fsp.readFile(path.join(rosaRoot(), 'MEMORY.md'), 'utf8')
  const userMd = await fsp.readFile(path.join(rosaRoot(), 'USER.md'), 'utf8')
  return { memoryMd, userMd }
}

/** Merge MEMORY.md entries and USER.md text. Existing keys are updated; nothing is deleted. */
export async function importMemoryFolder(dir: string): Promise<{ memory: number; profile: boolean }> {
  const memoryPath = path.join(dir, 'MEMORY.md')
  const userPath = path.join(dir, 'USER.md')
  let memory = 0
  let profile = false
  try {
    const raw = await fsp.readFile(memoryPath, 'utf8')
    for (const entry of parseMemoryMarkdown(raw)) {
      await addMemory(entry)
      memory += 1
    }
  } catch {
    /* MEMORY.md is optional */
  }
  try {
    const raw = await fsp.readFile(userPath, 'utf8')
    const incoming = parseUserMarkdown(raw)
    if (incoming) {
      const current = await getUserProfile()
      await saveUserProfile(mergeProfile(current.text, incoming))
      profile = true
    }
  } catch {
    /* USER.md is optional */
  }
  if (!memory && !profile) throw new Error('That folder has no MEMORY.md or USER.md')
  return { memory, profile }
}

export async function importMemoryText(memoryMd: string, userMd: string): Promise<{ memory: number; profile: boolean }> {
  let memory = 0
  let profile = false
  for (const entry of parseMemoryMarkdown(memoryMd)) {
    await addMemory(entry)
    memory += 1
  }
  const incoming = parseUserMarkdown(userMd)
  if (incoming) {
    const current = await getUserProfile()
    await saveUserProfile(mergeProfile(current.text, incoming))
    profile = true
  }
  if (!memory && !profile) throw new Error('Nothing to import')
  return { memory, profile }
}
