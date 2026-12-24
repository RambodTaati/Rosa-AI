import { mkdir, readFile, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { makeTestTemp } from './temp-dir'
import * as path from 'node:path'
import { describe, expect, it } from 'vitest'
import { migrateChromiumProfile } from '../src/main/chromium-profile'
import {
  listTrashedSessions,
  permanentlyDeleteTrashedSession,
  purgeExpiredSessionTrash,
  restoreTrashedSession,
  TRASH_RETENTION_MS,
  trashSessionFiles
} from '../src/main/session-trash'
import { createWorkspace, migrateWorkspaces, moveSession, removeWorkspace } from '../src/main/workspaces'

async function writeSession(dataDir: string, id: string, workspaceId?: string): Promise<void> {
  await mkdir(path.join(dataDir, 'sessions'), { recursive: true })
  await writeFile(
    path.join(dataDir, 'sessions', `${id}.json`),
    JSON.stringify({
      id,
      title: id,
      profileId: 'default',
      modelId: 'rosa-local',
      createdAt: 1,
      updatedAt: 1,
      messages: [{ id: 'm1', role: 'user', content: 'سلام', createdAt: 1 }],
      totalUsage: { promptTokens: 0, completionTokens: 0 },
      ...(workspaceId ? { workspaceId } : {})
    })
  )
}

async function names(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir)).sort()
  } catch {
    return []
  }
}

describe('session trash and workspace delete', () => {
  it('keeps every عمومی chat when another workspace is deleted, including the incident layout', async () => {
    const root = await makeTestTemp('rosa-loss-')
    const data = path.join(root, 'data')
    await migrateWorkspaces(data)
    const kept = await createWorkspace(data, 'RosaMLM')
    const آزمایش = await createWorkspace(data, 'آزمایش')
    for (const id of ['restored-1', 'restored-2', 'restored-3', 'restored-4', 'test-1', 'test-2', 'test-3', 'test-4']) {
      await writeSession(data, id, 'general')
    }
    await writeSession(data, 'no-workspace')
    await writeSession(data, 'mlm-chat', kept.id)
    await writeFile(path.join(data, 'sessions', 'old.json.tmp'), 'leftover')

    await removeWorkspace(data, آزمایش.id, 'delete')

    expect(await names(path.join(data, 'sessions'))).toEqual([
      'mlm-chat.json',
      'no-workspace.json',
      'old.json.tmp',
      'restored-1.json',
      'restored-2.json',
      'restored-3.json',
      'restored-4.json',
      'test-1.json',
      'test-2.json',
      'test-3.json',
      'test-4.json'
    ])
    await expect(removeWorkspace(data, 'general', 'delete')).rejects.toThrow(/default workspace/)
    expect(await names(path.join(data, 'sessions'))).toContain('restored-1.json')
    await rm(root, { recursive: true, force: true })
  })

  it('moves only chats whose workspaceId strictly equals the deleted workspace into trash', async () => {
    const root = await makeTestTemp('rosa-ws-del-')
    const data = path.join(root, 'data')
    await migrateWorkspaces(data)
    const workspace = await createWorkspace(data, 'خاک اهورایی')
    const other = await createWorkspace(data, 'ژاله نور')
    await writeSession(data, 'general-chat', 'general')
    await writeSession(data, 'missing-id')
    await writeSession(data, 'other-chat', other.id)
    await writeSession(data, 'owned-chat', workspace.id)
    await writeFile(path.join(data, 'sessions', 'owned-chat.json.tmp'), 'old tmp')

    await removeWorkspace(data, workspace.id, 'delete')

    expect(await names(path.join(data, 'sessions'))).toEqual(['general-chat.json', 'missing-id.json', 'other-chat.json', 'owned-chat.json.tmp'])
    const trashed = await listTrashedSessions(data)
    expect(trashed.map((item) => item.id)).toEqual(['owned-chat'])
    const kept = JSON.parse(await readFile(path.join(data, 'sessions', 'general-chat.json'), 'utf8')) as { messages: unknown[] }
    expect(kept.messages).toHaveLength(1)
    await rm(root, { recursive: true, force: true })
  })

  it('restores a trashed chat and drops trash older than 30 days', async () => {
    const root = await makeTestTemp('rosa-trash-')
    const data = path.join(root, 'data')
    await writeSession(data, 'keep-me', 'general')
    const now = Date.now()
    await trashSessionFiles(data, ['keep-me'], 'test delete', 'session-trash.test', now)
    await expect(stat(path.join(data, 'sessions', 'keep-me.json'))).rejects.toThrow()
    const listed = await listTrashedSessions(data)
    expect(listed).toHaveLength(1)
    expect(listed[0]?.title).toBe('keep-me')

    await restoreTrashedSession(data, listed[0]!.stamp, 'keep-me', 'session-trash.test')
    const restored = JSON.parse(await readFile(path.join(data, 'sessions', 'keep-me.json'), 'utf8')) as { messages: { content: string }[] }
    expect(restored.messages[0]?.content).toBe('سلام')
    expect(await listTrashedSessions(data)).toEqual([])

    await writeSession(data, 'gone', 'general')
    await trashSessionFiles(data, ['gone'], 'test delete', 'session-trash.test', now)
    const doomed = (await listTrashedSessions(data))[0]!
    await permanentlyDeleteTrashedSession(data, doomed.stamp, 'gone', 'session-trash.test')
    expect(await listTrashedSessions(data)).toEqual([])
    await expect(stat(path.join(data, 'sessions', 'gone.json'))).rejects.toThrow()

    const old = now - TRASH_RETENTION_MS - 1000
    await writeSession(data, 'expired', 'general')
    await trashSessionFiles(data, ['expired'], 'test delete', 'session-trash.test', old)
    const stampDir = path.join(data, 'trash', 'sessions', String(old))
    await utimes(stampDir, new Date(old), new Date(old))
    expect(await purgeExpiredSessionTrash(data, now)).toBe(1)
    expect(await listTrashedSessions(data)).toEqual([])
    await rm(root, { recursive: true, force: true })
  })

  it('moves a chat between workspaces without deleting the file', async () => {
    const root = await makeTestTemp('rosa-move-')
    const data = path.join(root, 'data')
    await migrateWorkspaces(data)
    const workspace = await createWorkspace(data, 'اکوروم')
    await writeSession(data, 'movable', 'general')
    await moveSession(data, 'movable', workspace.id)
    const moved = JSON.parse(await readFile(path.join(data, 'sessions', 'movable.json'), 'utf8')) as { workspaceId: string }
    expect(moved.workspaceId).toBe(workspace.id)
    await rm(root, { recursive: true, force: true })
  })

  it('moves Chromium profile folders out of the data root and leaves chat files in sessions', async () => {
    const root = await makeTestTemp('rosa-chromium-')
    const data = path.join(root, 'data')
    await writeSession(data, 'chat-1', 'general')
    await mkdir(path.join(data, 'Local Storage'), { recursive: true })
    await writeFile(path.join(data, 'Local Storage', 'CURRENT'), 'profile')
    await mkdir(path.join(data, 'databases'), { recursive: true })
    await mkdir(path.join(data, 'backups'), { recursive: true })
    await writeFile(path.join(data, 'backups', 'keep.json'), '{"ok":true}')
    await writeFile(path.join(data, 'settings.json'), '{}')
    await writeFile(path.join(data, 'workspaces.json'), '{"workspaces":[]}')

    const moved = migrateChromiumProfile(data)
    expect(moved).toContain('Local Storage')
    expect(moved).toContain('databases')
    expect(moved).not.toContain('backups')
    expect(await readFile(path.join(data, 'chromium', 'Local Storage', 'CURRENT'), 'utf8')).toBe('profile')
    expect(await readFile(path.join(data, 'sessions', 'chat-1.json'), 'utf8')).toContain('chat-1')
    expect(await readFile(path.join(data, 'settings.json'), 'utf8')).toBe('{}')
    expect(await readFile(path.join(data, 'backups', 'keep.json'), 'utf8')).toBe('{"ok":true}')
    expect(await readFile(path.join(data, 'workspaces.json'), 'utf8')).toBe('{"workspaces":[]}')
    await expect(stat(path.join(data, 'Local Storage'))).rejects.toThrow()
    await expect(stat(path.join(data, 'chromium', 'backups'))).rejects.toThrow()
    await rm(root, { recursive: true, force: true })
  })
})
