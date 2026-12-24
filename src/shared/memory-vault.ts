/**
 * File-backed memory. MEMORY.md and USER.md are the durable files under
 * <root>/data. A session sees the text that was on disk when that session
 * started; later edits show up in the next session.
 */
import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import * as path from 'node:path'
import { writeFileAtomic } from './atomic-write'
import { parseMemoryMarkdown, parseUserMarkdown } from './memory-md'
import {
  MEMORY_CHAR_LIMIT,
  USER_CHAR_LIMIT,
  applyMemoryEdit,
  consolidateEntries,
  consolidateUserText,
  memoryBodyChars,
  renderMemoryMarkdown,
  renderUserMarkdown,
  userBodyChars,
  type MemoryAction,
  type MemoryTarget
} from './memory-limits'
import type { MemoryEntry, UserProfileMemory } from './types'

export interface MemoryStoreFile {
  entries: MemoryEntry[]
  userProfile: UserProfileMemory
}

export interface FrozenMemory {
  memoryMd: string
  userMd: string
}

const snapshots = new Map<string, FrozenMemory>()

async function readText(file: string): Promise<string | null> {
  try {
    return await fs.readFile(file, 'utf8')
  } catch {
    return null
  }
}

async function readStore(root: string): Promise<MemoryStoreFile> {
  const raw = await readText(path.join(root, 'memory.json'))
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as MemoryStoreFile
      if (Array.isArray(parsed.entries)) {
        return {
          entries: parsed.entries,
          userProfile: parsed.userProfile ?? { text: '', updatedAt: 0 }
        }
      }
    } catch {
      /* fall through to the markdown files */
    }
  }
  const memoryMd = (await readText(path.join(root, 'MEMORY.md'))) ?? ''
  const userMd = (await readText(path.join(root, 'USER.md'))) ?? ''
  const now = Date.now()
  return {
    entries: parseMemoryMarkdown(memoryMd).map((entry) => ({
      ...entry,
      id: randomUUID(),
      createdAt: now,
      updatedAt: now
    })),
    userProfile: { text: parseUserMarkdown(userMd), updatedAt: now }
  }
}

async function writeStore(root: string, store: MemoryStoreFile): Promise<void> {
  await fs.mkdir(root, { recursive: true })
  const profile = consolidateUserText(store.userProfile.text)
  const next: MemoryStoreFile = {
    entries: store.entries,
    userProfile: { text: profile, updatedAt: store.userProfile.updatedAt }
  }
  await writeFileAtomic(path.join(root, 'memory.json'), JSON.stringify(next, null, 2))
  await writeFileAtomic(path.join(root, 'MEMORY.md'), renderMemoryMarkdown(consolidateEntries(store.entries)))
  await writeFileAtomic(path.join(root, 'USER.md'), renderUserMarkdown(profile))
}

export async function loadVault(root: string): Promise<MemoryStoreFile> {
  const store = await readStore(root)
  const memoryMd = await readText(path.join(root, 'MEMORY.md'))
  const userMd = await readText(path.join(root, 'USER.md'))
  if (!memoryMd || !userMd) await writeStore(root, store)
  return store
}

export async function saveVault(root: string, store: MemoryStoreFile): Promise<MemoryStoreFile> {
  await writeStore(root, store)
  return readStore(root)
}

export async function frozenSnapshot(root: string, sessionId: string): Promise<FrozenMemory> {
  const existing = snapshots.get(sessionId)
  if (existing) return existing
  await loadVault(root)
  const snap = {
    memoryMd: (await readText(path.join(root, 'MEMORY.md'))) ?? renderMemoryMarkdown([]),
    userMd: (await readText(path.join(root, 'USER.md'))) ?? renderUserMarkdown('')
  }
  snapshots.set(sessionId, snap)
  return snap
}

export function clearMemorySnapshots(): void {
  snapshots.clear()
}

export async function applyVaultTool(
  root: string,
  input: { action: MemoryAction; target: MemoryTarget; content?: string; oldText?: string }
): Promise<{ memoryMd: string; userMd: string; consolidated: boolean }> {
  const store = await loadVault(root)
  if (input.target === 'user') {
    const current = store.userProfile.text
    const edited = applyMemoryEdit(current, input.action, input.content ?? '', input.oldText)
    const consolidated = consolidateUserText(edited)
    store.userProfile = { text: consolidated, updatedAt: Date.now() }
    await saveVault(root, store)
    return {
      memoryMd: renderMemoryMarkdown(store.entries),
      userMd: renderUserMarkdown(consolidated),
      consolidated: consolidated !== edited.trim()
    }
  }

  const memoryMd = renderMemoryMarkdown(store.entries)
  const body = memoryBodyChars(memoryMd) === 0 ? '' : store.entries.map((e) => `${e.key}: ${e.content}`).join('\n')
  if (input.action === 'add') {
    const content = (input.content ?? '').trim()
    if (!content) throw new Error('content is required')
    const key = content.split('\n')[0]!.slice(0, 80)
    const now = Date.now()
    const existing = store.entries.find((entry) => entry.key === key)
    if (existing) {
      existing.content = content
      existing.updatedAt = now
    } else {
      store.entries.push({
        id: randomUUID(),
        key,
        content,
        kind: 'fact',
        createdAt: now,
        updatedAt: now
      })
    }
  } else {
    const edited = applyMemoryEdit(body, input.action, input.content ?? '', input.oldText)
    const now = Date.now()
    store.entries = edited
      ? edited.split('\n').filter(Boolean).map((line, index) => {
          const split = /^([^:]{1,80}):\s+(.+)$/.exec(line)
          return {
            id: randomUUID(),
            key: split?.[1]?.trim() || `note/${index + 1}`,
            content: split?.[2]?.trim() || line,
            kind: 'fact' as const,
            createdAt: now,
            updatedAt: now
          }
        })
      : []
  }
  const before = store.entries.length
  const saved = await saveVault(root, store)
  return {
    memoryMd: renderMemoryMarkdown(saved.entries),
    userMd: renderUserMarkdown(saved.userProfile.text),
    consolidated: saved.entries.length < before || memoryBodyChars(renderMemoryMarkdown(saved.entries)) > MEMORY_CHAR_LIMIT
  }
}

export function vaultCapacity(store: MemoryStoreFile): {
  used: number
  limit: number
  userUsed: number
  userLimit: number
} {
  return {
    used: memoryBodyChars(renderMemoryMarkdown(store.entries)),
    limit: MEMORY_CHAR_LIMIT,
    userUsed: userBodyChars(renderUserMarkdown(store.userProfile.text)),
    userLimit: USER_CHAR_LIMIT
  }
}
