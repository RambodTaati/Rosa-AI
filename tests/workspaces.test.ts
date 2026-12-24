import { mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import * as path from 'node:path'
import { makeTestTemp } from './temp-dir'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { resolveSafe } from '../src/shared/path-safe'
import { shortFolderPath, workspaceIdForNewChat } from '../src/shared/workspace'
import {
  createWorkspace,
  migrateWorkspaces,
  moveSession,
  projectContextPrompt,
  removeWorkspace,
  renameWorkspace,
  resolveSessionFolder,
  setWorkspaceFolder
} from '../src/main/workspaces'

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

describe('workspaces', () => {
  it('creates, renames, links a folder, and deletes without touching that folder', async () => {
    const root = await makeTestTemp('rosa-ws-')
    const data = path.join(root, 'data')
    const project = path.join(root, 'project')
    await mkdir(data, { recursive: true })
    await mkdir(project, { recursive: true })
    await writeFile(path.join(project, 'README.md'), 'keep me')
    await migrateWorkspaces(data)

    const created = await createWorkspace(data, 'پروژه رز', project)
    expect(created.folder).toBe(path.resolve(project))
    const renamed = await renameWorkspace(data, created.id, 'رزا')
    expect(renamed.name).toBe('رزا')
    await setWorkspaceFolder(data, created.id, null)
    await writeSession(data, 'chat-1', created.id)
    await removeWorkspace(data, created.id, 'move')

    const moved = JSON.parse(await readFile(path.join(data, 'sessions', 'chat-1.json'), 'utf8')) as { workspaceId: string; messages: unknown[] }
    expect(moved.workspaceId).toBe('general')
    expect(moved.messages).toHaveLength(1)
    expect(await readFile(path.join(project, 'README.md'), 'utf8')).toBe('keep me')
    await rm(root, { recursive: true, force: true })
  })

  it('migrates existing chats into عمومی and keeps their messages', async () => {
    const root = await makeTestTemp('rosa-ws-mig-')
    const data = path.join(root, 'data')
    await writeSession(data, 'old-chat')
    const result = await migrateWorkspaces(data)
    expect(result.assigned).toBe(1)
    const session = JSON.parse(await readFile(path.join(data, 'sessions', 'old-chat.json'), 'utf8')) as {
      workspaceId: string
      messages: { content: string }[]
    }
    expect(session.workspaceId).toBe('general')
    expect(session.messages[0]?.content).toBe('سلام')
    const again = await migrateWorkspaces(data)
    expect(again.assigned).toBe(0)
    await rm(root, { recursive: true, force: true })
  })

  it('scopes file tools to the linked folder and falls back when no folder is linked', async () => {
    const root = await makeTestTemp('rosa-ws-scope-')
    const data = path.join(root, 'data')
    const project = path.join(root, 'project')
    const fallback = path.join(data, 'workspace')
    await mkdir(project, { recursive: true })
    await mkdir(fallback, { recursive: true })
    await writeFile(path.join(project, 'AGENTS.md'), 'Use the project folder.')
    await migrateWorkspaces(data)
    const workspace = await createWorkspace(data, 'کد', project)
    await writeSession(data, 'linked', workspace.id)
    await writeSession(data, 'plain', 'general')

    const linked = await resolveSessionFolder(data, 'linked', fallback)
    const plain = await resolveSessionFolder(data, 'plain', fallback)
    expect(linked).toBe(path.resolve(project))
    expect(plain).toBe(fallback)
    expect(resolveSafe(linked, 'AGENTS.md')).toBe(path.join(path.resolve(project), 'AGENTS.md'))
    expect(() => resolveSafe(linked, path.join(root, 'outside.txt'))).toThrow(/escapes/)
    expect(await projectContextPrompt(linked)).toContain('Use the project folder.')
    await moveSession(data, 'plain', workspace.id)
    expect(await resolveSessionFolder(data, 'plain', fallback)).toBe(path.resolve(project))
    expect(shortFolderPath('/home/me/src/rosa')).toBe('…/src/rosa')
    await rm(root, { recursive: true, force: true })
  })

  it('keeps a new chat in the chosen workspace and scopes tools to the linked folder', async () => {
    const root = await makeTestTemp('rosa-ws-new-')
    const data = path.join(root, 'data')
    const project = path.join(root, 'RosaMLM')
    const fallback = path.join(data, 'workspace')
    await mkdir(project, { recursive: true })
    await mkdir(fallback, { recursive: true })
    await writeFile(path.join(project, 'README.md'), 'خاک اهورایی')
    await migrateWorkspaces(data)
    const workspace = await createWorkspace(data, 'خاک اهورایی', project)

    const createdId = workspaceIdForNewChat(workspace.id)
    expect(createdId).toBe(workspace.id)
    expect(workspaceIdForNewChat('')).toBe('general')
    expect(workspaceIdForNewChat('general')).toBe('general')
    await writeSession(data, 'new-chat', createdId)

    const saved = JSON.parse(await readFile(path.join(data, 'sessions', 'new-chat.json'), 'utf8')) as { workspaceId: string }
    expect(saved.workspaceId).toBe(workspace.id)
    const again = await migrateWorkspaces(data)
    expect(again.assigned).toBe(0)
    const kept = JSON.parse(await readFile(path.join(data, 'sessions', 'new-chat.json'), 'utf8')) as { workspaceId: string }
    expect(kept.workspaceId).toBe(workspace.id)
    expect(await resolveSessionFolder(data, 'new-chat', fallback)).toBe(path.resolve(project))
    expect(resolveSafe(path.resolve(project), 'README.md')).toBe(path.join(path.resolve(project), 'README.md'))
    await rm(root, { recursive: true, force: true })
  })

  it('reads the pending workspace when a new chat is first saved', () => {
    const chat = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/renderer/src/screens/Chat.tsx'), 'utf8')
    expect(chat).toContain('pendingWorkspaceIdRef.current = pendingWorkspaceId')
    expect(chat).toContain('workspaceIdForNewChat(pendingWorkspaceIdRef.current)')
    expect(chat).toContain('pendingWorkspaceId, profileId')
  })
})
