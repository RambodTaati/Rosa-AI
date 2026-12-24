import { readFile, rm } from 'node:fs/promises'
import { makeTestTemp } from './temp-dir'
import * as path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { MEMORY_CHAR_LIMIT, consolidateEntries, renderMemoryMarkdown } from '../src/shared/memory-limits'
import {
  applyVaultTool,
  clearMemorySnapshots,
  frozenSnapshot,
  loadVault,
  saveVault
} from '../src/shared/memory-vault'
import { closeSessionIndex, openSessionIndex, rebuildSessionIndex, searchIndexedSessions } from '../src/main/session-index'
import { shouldNudgeLearning } from '../src/shared/learning'
import type { MemoryEntry, Session } from '../src/shared/types'
import { writeFile } from 'node:fs/promises'

const dirs: string[] = []

async function tempRoot(): Promise<string> {
  const dir = await makeTestTemp('rosa-memory-')
  dirs.push(dir)
  return dir
}

afterEach(async () => {
  clearMemorySnapshots()
  closeSessionIndex()
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('persistent memory', () => {
  it('keeps a memory written in one session for a fresh session after a restart', async () => {
    const root = await tempRoot()
    await saveVault(root, {
      entries: [],
      userProfile: { text: '', updatedAt: 0 }
    })
    await applyVaultTool(root, { action: 'add', target: 'memory', content: 'favorite-color: the user prefers teal' })
    const first = await frozenSnapshot(root, 'session-a')
    expect(first.memoryMd).toContain('teal')

    await applyVaultTool(root, { action: 'add', target: 'memory', content: 'city: lives in Shiraz' })
    const sameSession = await frozenSnapshot(root, 'session-a')
    expect(sameSession.memoryMd).toBe(first.memoryMd)
    expect(sameSession.memoryMd).not.toContain('Shiraz')

    clearMemorySnapshots()
    const restarted = await frozenSnapshot(root, 'session-b')
    expect(restarted.memoryMd).toContain('teal')
    expect(restarted.memoryMd).toContain('Shiraz')
    expect(await readFile(path.join(root, 'MEMORY.md'), 'utf8')).toContain('teal')
  })

  it('keeps imported memories and consolidates MEMORY.md when it is full', async () => {
    const root = await tempRoot()
    const entries: MemoryEntry[] = Array.from({ length: 12 }, (_, index) => ({
      id: `id-${index}`,
      key: `imported/${index}`,
      kind: index < 4 ? 'lesson' : 'fact',
      content: `Imported note ${index} ${'detail '.repeat(40)}`,
      createdAt: index,
      updatedAt: index
    }))
    const saved = await saveVault(root, { entries, userProfile: { text: 'Speaks Persian.', updatedAt: 1 } })
    expect(saved.entries).toHaveLength(entries.length)
    const markdown = await readFile(path.join(root, 'MEMORY.md'), 'utf8')
    expect(markdown.replace(/^# Memory\s*/m, '').trim().length).toBeLessThanOrEqual(MEMORY_CHAR_LIMIT)
    expect(consolidateEntries(entries).length).toBeLessThan(entries.length)
    const loaded = await loadVault(root)
    expect(loaded.entries.some((entry) => entry.key.startsWith('imported/'))).toBe(true)
    expect(loaded.userProfile.text).toContain('Persian')
  })
})

describe('session_search', () => {
  it('finds an old chat from the index stored under data', async () => {
    const root = await tempRoot()
    const sessions = path.join(root, 'sessions')
    const { mkdir } = await import('node:fs/promises')
    await mkdir(sessions, { recursive: true })
    const old: Session = {
      id: 'old-chat',
      title: 'Garden notes',
      profileId: 'default',
      modelId: 'qwen4',
      createdAt: 1,
      updatedAt: 1,
      messages: [
        { id: 'm1', role: 'user', content: 'How do I prune the pomegranate tree?', createdAt: 1 },
        { id: 'm2', role: 'assistant', content: 'Cut the crossing branches in late winter.', createdAt: 2 }
      ],
      totalUsage: { promptTokens: 0, completionTokens: 0 }
    }
    await writeFile(path.join(sessions, 'old-chat.json'), JSON.stringify(old))
    openSessionIndex(root)
    await rebuildSessionIndex(root)
    closeSessionIndex()
    openSessionIndex(root)
    const hits = searchIndexedSessions('pomegranate')
    expect(hits.some((hit) => hit.sessionId === 'old-chat' && hit.title === 'Garden notes')).toBe(true)
  })
})

describe('learning trigger', () => {
  it('nudges after several tool calls or a correction', () => {
    expect(shouldNudgeLearning({ enabled: true, toolCalls: 2, userText: 'build it' })).toBe(true)
    expect(shouldNudgeLearning({ enabled: true, toolCalls: 1, userText: 'نه، اشتباه بود' })).toBe(true)
    expect(shouldNudgeLearning({ enabled: true, toolCalls: 1, userText: 'thanks' })).toBe(false)
    expect(shouldNudgeLearning({ enabled: false, toolCalls: 4, userText: 'wrong' })).toBe(false)
  })
})
