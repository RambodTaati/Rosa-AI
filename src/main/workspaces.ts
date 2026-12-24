/**
 * Workspaces group chats and may point at a project folder.
 * Records live in <data>/workspaces.json. Linked folders are never deleted.
 */
import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import * as path from 'node:path'
import type { Session, Workspace, WorkspaceSummary } from '../shared/types'
import { DEFAULT_WORKSPACE_ID, DEFAULT_WORKSPACE_NAME } from '../shared/workspace'
import { writeFileAtomic } from '../shared/atomic-write'
import { callSite, logSessionMove, trashSessionFiles } from './session-trash'

interface WorkspaceFile {
  workspaces: Workspace[]
}

function workspacesFile(dataDir: string): string {
  return path.join(dataDir, 'workspaces.json')
}

function sessionsDir(dataDir: string): string {
  return path.join(dataDir, 'sessions')
}

function errorCode(err: unknown): string {
  return err && typeof err === 'object' && 'code' in err ? String((err as { code?: string }).code ?? '') : ''
}

const TRANSIENT_READ = new Set(['EMFILE', 'ENFILE', 'EAGAIN', 'EBUSY', 'EPERM', 'EACCES'])

async function readJson<T>(file: string, fallback: T): Promise<T> {
  let last: unknown
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      return JSON.parse(await fs.readFile(file, 'utf8')) as T
    } catch (err) {
      last = err
      const code = errorCode(err)
      if (code === 'ENOENT') return fallback
      if (TRANSIENT_READ.has(code) && attempt < 3) {
        await new Promise((resolve) => setTimeout(resolve, 15 * (attempt + 1)))
        continue
      }
      if (err instanceof SyntaxError) return fallback
      throw err
    }
  }
  throw last
}

async function writeJson(file: string, value: unknown): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true })
  await writeFileAtomic(file, JSON.stringify(value, null, 2))
}

function defaultWorkspace(): Workspace {
  return { id: DEFAULT_WORKSPACE_ID, name: DEFAULT_WORKSPACE_NAME, createdAt: Date.now() }
}

export async function loadWorkspaces(dataDir: string): Promise<Workspace[]> {
  const file = await readJson<WorkspaceFile>(workspacesFile(dataDir), { workspaces: [] })
  const list = Array.isArray(file.workspaces) ? file.workspaces.filter((item) => item && typeof item.id === 'string') : []
  if (!list.some((item) => item.id === DEFAULT_WORKSPACE_ID)) list.unshift(defaultWorkspace())
  return list
}

async function saveWorkspaces(dataDir: string, workspaces: Workspace[]): Promise<void> {
  await writeJson(workspacesFile(dataDir), { workspaces })
}

async function sessionFiles(dataDir: string): Promise<string[]> {
  try {
    const names = await fs.readdir(sessionsDir(dataDir))
    return names.filter((name) => name.endsWith('.json')).map((name) => path.join(sessionsDir(dataDir), name))
  } catch {
    return []
  }
}

/** Create عمومی and attach every chat that has no workspace. Existing chats are kept. */
export async function migrateWorkspaces(dataDir: string): Promise<{ workspaces: number; assigned: number }> {
  const workspaces = await loadWorkspaces(dataDir)
  await saveWorkspaces(dataDir, workspaces)
  const known = new Set(workspaces.map((item) => item.id))
  let assigned = 0
  for (const file of await sessionFiles(dataDir)) {
    let session: Session | null = null
    try {
      session = await readJson<Session | null>(file, null)
    } catch {
      continue
    }
    if (!session?.id) continue
    if (session.workspaceId && known.has(session.workspaceId)) continue
    session.workspaceId = DEFAULT_WORKSPACE_ID
    await writeJson(file, session)
    assigned += 1
  }
  return { workspaces: workspaces.length, assigned }
}

export async function createWorkspace(dataDir: string, name: string, folder?: string): Promise<Workspace> {
  const trimmed = name.trim()
  if (!trimmed) throw new Error('Workspace name is empty')
  const workspaces = await loadWorkspaces(dataDir)
  const workspace: Workspace = {
    id: randomUUID(),
    name: trimmed,
    createdAt: Date.now(),
    ...(folder ? { folder: await requireFolder(folder) } : {})
  }
  workspaces.push(workspace)
  await saveWorkspaces(dataDir, workspaces)
  return workspace
}

export async function renameWorkspace(dataDir: string, id: string, name: string): Promise<Workspace> {
  const trimmed = name.trim()
  if (!trimmed) throw new Error('Workspace name is empty')
  const workspaces = await loadWorkspaces(dataDir)
  const workspace = workspaces.find((item) => item.id === id)
  if (!workspace) throw new Error('Workspace not found')
  workspace.name = trimmed
  await saveWorkspaces(dataDir, workspaces)
  return workspace
}

export async function setWorkspaceFolder(dataDir: string, id: string, folder: string | null): Promise<Workspace> {
  const workspaces = await loadWorkspaces(dataDir)
  const workspace = workspaces.find((item) => item.id === id)
  if (!workspace) throw new Error('Workspace not found')
  if (folder) workspace.folder = await requireFolder(folder)
  else delete workspace.folder
  await saveWorkspaces(dataDir, workspaces)
  return workspace
}

export async function setWorkspaceCollapsed(dataDir: string, id: string, collapsed: boolean): Promise<void> {
  const workspaces = await loadWorkspaces(dataDir)
  const workspace = workspaces.find((item) => item.id === id)
  if (!workspace) throw new Error('Workspace not found')
  workspace.collapsed = collapsed
  await saveWorkspaces(dataDir, workspaces)
}

/** A chat belongs to a workspace only when workspaceId is exactly that id. عمومی is never included. */
export function sessionBelongsToWorkspace(session: Session | null, workspaceId: string): boolean {
  if (!session || workspaceId === DEFAULT_WORKSPACE_ID) return false
  return typeof session.workspaceId === 'string' && session.workspaceId === workspaceId
}

export async function removeWorkspace(dataDir: string, id: string, chats: 'move' | 'delete'): Promise<void> {
  if (id === DEFAULT_WORKSPACE_ID) throw new Error('The default workspace cannot be deleted')
  const workspaces = await loadWorkspaces(dataDir)
  if (!workspaces.some((item) => item.id === id)) throw new Error('Workspace not found')
  const doomed: string[] = []
  for (const file of await sessionFiles(dataDir)) {
    const session = await readJson<Session | null>(file, null)
    if (!sessionBelongsToWorkspace(session, id)) continue
    if (chats === 'delete') {
      const sessionId = path.basename(file, '.json')
      doomed.push(sessionId)
    } else if (session) {
      const previous = session.workspaceId || DEFAULT_WORKSPACE_ID
      session.workspaceId = DEFAULT_WORKSPACE_ID
      await writeJson(file, session)
      await logSessionMove(session.id, previous, DEFAULT_WORKSPACE_ID, `workspace ${id} deleted; chats moved to عمومی`, 'workspaces.removeWorkspace')
    }
  }
  if (chats === 'delete' && doomed.length > 0) {
    await trashSessionFiles(dataDir, doomed, `workspace ${id} deleted with its chats`, 'workspaces.removeWorkspace')
    try {
      const { removeIndexedSession } = await import('./session-index')
      for (const sessionId of doomed) removeIndexedSession(sessionId)
    } catch {
      /* the index opens at startup */
    }
  }
  await saveWorkspaces(
    dataDir,
    workspaces.filter((item) => item.id !== id)
  )
}

export async function moveSession(dataDir: string, sessionId: string, workspaceId: string): Promise<void> {
  const workspaces = await loadWorkspaces(dataDir)
  if (!workspaces.some((item) => item.id === workspaceId)) throw new Error('Workspace not found')
  const file = path.join(sessionsDir(dataDir), `${sessionId}.json`)
  const session = await readJson<Session | null>(file, null)
  if (!session) throw new Error('Session not found')
  const previous = session.workspaceId || DEFAULT_WORKSPACE_ID
  session.workspaceId = workspaceId
  session.updatedAt = Date.now()
  await writeJson(file, session)
  await logSessionMove(sessionId, previous, workspaceId, 'chat moved to another workspace', callSite())
}

async function requireFolder(folder: string): Promise<string> {
  const resolved = path.resolve(folder)
  const stat = await fs.stat(resolved)
  if (!stat.isDirectory()) throw new Error('The linked path is not a folder')
  return resolved
}

/** Folder tools should use for a chat. A missing link falls back to the app workspace. */
export async function resolveSessionFolder(dataDir: string, sessionId: string | undefined, fallback: string): Promise<string> {
  if (!sessionId) return fallback
  const session = await readJson<Session | null>(path.join(sessionsDir(dataDir), `${sessionId}.json`), null)
  const workspaceId = session?.workspaceId || DEFAULT_WORKSPACE_ID
  const workspace = (await loadWorkspaces(dataDir)).find((item) => item.id === workspaceId)
  if (!workspace?.folder) return fallback
  try {
    const stat = await fs.stat(workspace.folder)
    if (stat.isDirectory()) return workspace.folder
  } catch {
    /* the linked folder was moved; keep tools inside the app workspace */
  }
  return fallback
}

const CONTEXT_FILES = ['AGENTS.md', 'README.md', 'README']

export async function workspaceSummary(dataDir: string, id: string): Promise<WorkspaceSummary> {
  const workspace = (await loadWorkspaces(dataDir)).find((item) => item.id === id)
  if (!workspace) throw new Error('Workspace not found')
  if (!workspace.folder) return { workspace, files: [], hasAgents: false, hasReadme: false }
  let names: string[] = []
  try {
    names = (await fs.readdir(workspace.folder)).slice(0, 12)
  } catch {
    names = []
  }
  return {
    workspace,
    files: names,
    hasAgents: names.includes('AGENTS.md'),
    hasReadme: names.includes('README.md') || names.includes('README')
  }
}

/** Short project notes for the system prompt. Reads only the linked folder. */
export async function projectContextPrompt(folder: string): Promise<string> {
  const parts = [`Project folder: ${folder}`, 'File tools and the terminal stay inside this folder.']
  for (const name of CONTEXT_FILES) {
    try {
      const text = await fs.readFile(path.join(folder, name), 'utf8')
      const clipped = text.trim().slice(0, 2500)
      if (clipped) parts.push(`${name}:\n${clipped}`)
    } catch {
      /* optional context file */
    }
  }
  return parts.join('\n\n')
}
