/** Session persistence: CRUD, search, usage, export. */
import { randomUUID } from 'node:crypto'
import type { ChatMessage, Session, SessionSummary, TokenUsage } from '../shared/types'
import { shouldRetargetLocalSession } from '../shared/chat-model'
import { workspaceIdForNewChat } from '../shared/workspace'
import { engineStatus } from './engine'
import {
  deleteSessionFile,
  loadAllSessions,
  loadSession,
  loadSettings,
  rosaRoot,
  saveSession,
  saveSessionNow,
  sessionFile,
  withFileLock
} from './store'
import { callSite, listTrashedSessions, permanentlyDeleteTrashedSession, restoreTrashedSession, type TrashedSession } from './session-trash'

function summarize(s: Session): SessionSummary {
  const last = s.messages[s.messages.length - 1]
  const first = s.messages.find((m) => m.role === 'user')
  const previewSrc = last?.content ?? first?.content ?? ''
  return {
    id: s.id,
    title: s.title,
    profileId: s.profileId,
    modelId: s.modelId,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
    messageCount: s.messages.length,
    preview: previewSrc.replace(/\s+/g, ' ').slice(0, 100),
    workspaceId: s.workspaceId || 'general'
  }
}

export async function listSessions(profileId?: string): Promise<SessionSummary[]> {
  const all = await loadAllSessions()
  return all
    .filter((s) => !profileId || s.profileId === profileId)
    .map(summarize)
    .sort((a, b) => b.updatedAt - a.updatedAt)
}

export async function getSession(id: string): Promise<Session | null> {
  const session = await loadSession(id)
  if (!session) return null
  const settings = await loadSettings()
  const status = engineStatus()
  if (
    shouldRetargetLocalSession({
      sessionModelId: session.modelId,
      defaultModelId: settings.lastModelId || settings.defaultModelId,
      engineRunning: status.state === 'running',
      engineModelLoaded: Boolean(status.modelId)
    })
  ) {
    const next = settings.lastModelId || settings.defaultModelId
    await mutateSession(session.id, (current) => {
      current.modelId = next
    })
    return loadSession(id)
  }
  return session
}

export async function createSession(profileId: string, modelId: string, workspaceId = 'general'): Promise<Session> {
  const now = Date.now()
  const session: Session = {
    id: randomUUID(),
    title: 'New chat',
    profileId,
    modelId,
    createdAt: now,
    updatedAt: now,
    messages: [],
    totalUsage: { promptTokens: 0, completionTokens: 0 },
    workspaceId: workspaceIdForNewChat(workspaceId)
  }
  await saveSession(session)
  return session
}

export async function removeSession(id: string): Promise<void> {
  await deleteSessionFile(id, 'chat deleted from the sidebar', 'sessions.removeSession')
}

export async function listSessionTrash(): Promise<TrashedSession[]> {
  return listTrashedSessions(rosaRoot())
}

export async function purgeSession(stamp: string, id: string): Promise<void> {
  await permanentlyDeleteTrashedSession(rosaRoot(), stamp, id, callSite())
}

export async function restoreSession(stamp: string, id: string): Promise<void> {
  await restoreTrashedSession(rosaRoot(), stamp, id, callSite())
  const session = await loadSession(id)
  if (!session) return
  try {
    const { indexSession } = await import('./session-index')
    indexSession(session)
  } catch {
    /* the index opens at startup */
  }
}

async function mutateSession(id: string, edit: (session: Session) => void): Promise<Session> {
  return withFileLock(sessionFile(id), async () => {
    const s = await loadSession(id)
    if (!s) throw new Error(`Session "${id}" not found`)
    edit(s)
    s.updatedAt = Date.now()
    await saveSessionNow(s)
    return s
  })
}

export async function renameSession(id: string, title: string): Promise<void> {
  await mutateSession(id, (s) => {
    s.title = title
  })
}

export async function searchSessions(query: string): Promise<SessionSummary[]> {
  const q = query.trim()
  if (!q) return []
  try {
    const { searchIndexedSessions } = await import('./session-index')
    const hits = searchIndexedSessions(q)
    if (hits.length) {
      const out: SessionSummary[] = []
      for (const hit of hits) {
        const session = await loadSession(hit.sessionId)
        if (session) out.push(summarize(session))
      }
      if (out.length) return out
    }
  } catch {
    /* fall back to a scan if the index is not open */
  }
  const needle = q.toLowerCase()
  const all = await loadAllSessions()
  const hits = all.filter((s) => {
    if (s.title.toLowerCase().includes(needle)) return true
    return s.messages.some((m) => m.content.toLowerCase().includes(needle))
  })
  return hits.map(summarize).sort((a, b) => b.updatedAt - a.updatedAt)
}

export async function appendMessage(sessionId: string, msg: ChatMessage): Promise<void> {
  await mutateSession(sessionId, (s) => {
    if (!s.messages.some((m) => m.id === msg.id)) s.messages.push(msg)
  })
}

export async function getSessionUsage(sessionId: string): Promise<TokenUsage> {
  const s = await loadSession(sessionId)
  if (!s) return { promptTokens: 0, completionTokens: 0 }
  return s.totalUsage ?? { promptTokens: 0, completionTokens: 0 }
}

export async function exportSession(id: string): Promise<string> {
  const s = await loadSession(id)
  if (!s) throw new Error(`Session "${id}" not found`)
  return JSON.stringify(s, null, 2)
}

/** Replace the message list (undo, retry, compact). */
export async function replaceMessages(sessionId: string, messages: ChatMessage[]): Promise<void> {
  await mutateSession(sessionId, (s) => {
    s.messages = messages
  })
}

/** Used by chat.ts: load, edit and save under the same per-file lock. */
export async function updateSession(id: string, edit: (session: Session) => void): Promise<Session | null> {
  try {
    return await mutateSession(id, edit)
  } catch (err) {
    if (err instanceof Error && err.message.includes('not found')) return null
    throw err
  }
}

/** Used by chat.ts: load-or-create guard. */
export async function ensureSession(id: string): Promise<Session> {
  const s = await loadSession(id)
  if (s) return s
  const fresh = await createSession('default', '')
  return fresh
}
