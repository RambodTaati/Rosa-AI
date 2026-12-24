/**
 * Session files are never hard-deleted. A delete moves the JSON into
 * <data>/trash/sessions/<timestamp>/ and keeps it for 30 days.
 */
import { promises as fs } from 'node:fs'
import * as path from 'node:path'

export const TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000

const SESSION_ID = /^[A-Za-z0-9._-]+$/

export interface TrashedSession {
  stamp: string
  id: string
  title: string
  workspaceId: string
  deletedAt: number
}

export function assertSessionId(id: string): void {
  if (!SESSION_ID.test(id)) throw new Error('Invalid session id')
}

export function sessionsDir(dataDir: string): string {
  return path.join(dataDir, 'sessions')
}

export function sessionTrashRoot(dataDir: string): string {
  return path.join(dataDir, 'trash', 'sessions')
}

export function callSite(depth = 3): string {
  const line = new Error().stack?.split('\n')[depth] ?? ''
  return line.trim() || 'unknown'
}

async function note(message: string): Promise<void> {
  try {
    const { log } = await import('./logger')
    log('main', 'info', message)
  } catch {
    /* paths or the logger are not ready */
  }
}

function stampName(now: number, suffix: number): string {
  return suffix === 0 ? String(now) : `${now}-${suffix}`
}

async function uniqueStampDir(dataDir: string, now: number): Promise<{ stamp: string; dir: string }> {
  const root = sessionTrashRoot(dataDir)
  await fs.mkdir(root, { recursive: true })
  for (let suffix = 0; suffix < 1000; suffix++) {
    const stamp = stampName(now, suffix)
    const dir = path.join(root, stamp)
    try {
      await fs.mkdir(dir)
      return { stamp, dir }
    } catch (err) {
      const code = err && typeof err === 'object' && 'code' in err ? String((err as { code?: string }).code) : ''
      if (code !== 'EEXIST') throw err
    }
  }
  throw new Error('Could not create a session trash folder')
}

async function moveFile(from: string, to: string): Promise<void> {
  await fs.mkdir(path.dirname(to), { recursive: true })
  try {
    await fs.rename(from, to)
  } catch {
    await fs.copyFile(from, to)
    await fs.unlink(from)
  }
}

/** Move session files into one trash folder. The live files are removed only after the copy exists. */
export async function trashSessionFiles(
  dataDir: string,
  ids: string[],
  reason: string,
  site: string,
  now = Date.now()
): Promise<string | null> {
  const unique = [...new Set(ids)]
  for (const id of unique) assertSessionId(id)
  const present: string[] = []
  for (const id of unique) {
    try {
      await fs.access(path.join(sessionsDir(dataDir), `${id}.json`))
      present.push(id)
    } catch {
      /* already gone */
    }
  }
  if (present.length === 0) return null
  const { stamp, dir } = await uniqueStampDir(dataDir, now)
  for (const id of present) {
    const from = path.join(sessionsDir(dataDir), `${id}.json`)
    const to = path.join(dir, `${id}.json`)
    await moveFile(from, to)
    await note(`session delete ${id}: ${reason} (${site}) -> trash/sessions/${stamp}/${id}.json`)
  }
  return stamp
}

export async function logSessionMove(id: string, fromWorkspace: string, toWorkspace: string, reason: string, site: string): Promise<void> {
  await note(`session move ${id}: ${fromWorkspace} -> ${toWorkspace}; ${reason} (${site})`)
}

function deletedAtOf(stamp: string, fallback: number): number {
  const head = stamp.split('-')[0] ?? ''
  const parsed = Number(head)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

export async function listTrashedSessions(dataDir: string): Promise<TrashedSession[]> {
  const root = sessionTrashRoot(dataDir)
  let stamps: string[] = []
  try {
    stamps = await fs.readdir(root)
  } catch {
    return []
  }
  const out: TrashedSession[] = []
  for (const stamp of stamps) {
    const dir = path.join(root, stamp)
    let names: string[] = []
    let mtime = Date.now()
    try {
      const stat = await fs.stat(dir)
      if (!stat.isDirectory()) continue
      mtime = stat.mtimeMs
      names = await fs.readdir(dir)
    } catch {
      continue
    }
    for (const name of names) {
      if (!name.endsWith('.json')) continue
      const id = name.slice(0, -'.json'.length)
      if (!SESSION_ID.test(id)) continue
      let title = id
      let workspaceId = 'general'
      try {
        const raw = JSON.parse(await fs.readFile(path.join(dir, name), 'utf8')) as { title?: string; workspaceId?: string }
        if (typeof raw.title === 'string' && raw.title.trim()) title = raw.title
        if (typeof raw.workspaceId === 'string' && raw.workspaceId) workspaceId = raw.workspaceId
      } catch {
        /* keep the file name */
      }
      out.push({ stamp, id, title, workspaceId, deletedAt: deletedAtOf(stamp, mtime) })
    }
  }
  return out.sort((a, b) => b.deletedAt - a.deletedAt)
}

export async function restoreTrashedSession(dataDir: string, stamp: string, id: string, site: string): Promise<void> {
  assertSessionId(id)
  if (!/^[0-9]+(?:-[0-9]+)?$/.test(stamp)) throw new Error('Invalid trash folder')
  const from = path.join(sessionTrashRoot(dataDir), stamp, `${id}.json`)
  const to = path.join(sessionsDir(dataDir), `${id}.json`)
  try {
    await fs.access(to)
    throw new Error('A chat with this id is already in the session list')
  } catch (err) {
    if (err instanceof Error && err.message.includes('already')) throw err
  }
  await fs.mkdir(sessionsDir(dataDir), { recursive: true })
  await moveFile(from, to)
  await note(`session restore ${id}: from trash/sessions/${stamp} (${site})`)
  try {
    const left = await fs.readdir(path.join(sessionTrashRoot(dataDir), stamp))
    if (left.length === 0) await fs.rmdir(path.join(sessionTrashRoot(dataDir), stamp))
  } catch {
    /* folder already gone */
  }
}

/** Permanently remove one trashed chat. The live session list is not touched. */
export async function permanentlyDeleteTrashedSession(dataDir: string, stamp: string, id: string, site: string): Promise<void> {
  assertSessionId(id)
  if (!/^[0-9]+(?:-[0-9]+)?$/.test(stamp)) throw new Error('Invalid trash folder')
  const file = path.join(sessionTrashRoot(dataDir), stamp, `${id}.json`)
  await fs.rm(file, { force: true })
  await note(`session trash delete ${id}: permanently removed from trash/sessions/${stamp} (${site})`)
  try {
    const left = await fs.readdir(path.join(sessionTrashRoot(dataDir), stamp))
    if (left.length === 0) await fs.rmdir(path.join(sessionTrashRoot(dataDir), stamp))
  } catch {
    /* folder already gone */
  }
}

/** Drop trash folders older than 30 days. */
export async function purgeExpiredSessionTrash(dataDir: string, now = Date.now()): Promise<number> {
  const root = sessionTrashRoot(dataDir)
  let stamps: string[] = []
  try {
    stamps = await fs.readdir(root)
  } catch {
    return 0
  }
  let removed = 0
  for (const stamp of stamps) {
    const dir = path.join(root, stamp)
    let mtime = now
    try {
      const stat = await fs.stat(dir)
      if (!stat.isDirectory()) continue
      mtime = stat.mtimeMs
    } catch {
      continue
    }
    if (now - deletedAtOf(stamp, mtime) < TRASH_RETENTION_MS) continue
    await fs.rm(dir, { recursive: true, force: true })
    removed += 1
    await note(`session trash purge ${stamp}: older than 30 days (purgeExpiredSessionTrash)`)
  }
  return removed
}
