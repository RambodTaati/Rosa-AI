/**
 * Full-text index of past chats. The database lives in <root>/data so a
 * reinstall into the same folder keeps search history.
 */
import { createRequire } from 'node:module'
import { promises as fs } from 'node:fs'
import * as path from 'node:path'
import type { Session } from '../shared/types'

const require = createRequire(import.meta.url)

interface SqliteDb {
  exec(sql: string): void
  prepare(sql: string): {
    run(...params: unknown[]): void
    all(...params: unknown[]): Record<string, unknown>[]
  }
  close(): void
}

export interface SessionHit {
  sessionId: string
  title: string
  snippet: string
}

let db: SqliteDb | null = null
let dbPath = ''

function openDb(file: string): SqliteDb {
  const sqlite = require('node:sqlite') as { DatabaseSync: new (path: string) => SqliteDb }
  const next = new sqlite.DatabaseSync(file)
  next.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS session_fts USING fts5(
      session_id UNINDEXED,
      title,
      body,
      tokenize = 'unicode61'
    );
  `)
  return next
}

export function sessionIndexPath(dataRoot: string): string {
  return path.join(dataRoot, 'sessions.db')
}

export function openSessionIndex(dataRoot: string): void {
  const file = sessionIndexPath(dataRoot)
  if (db && dbPath === file) return
  db?.close()
  db = openDb(file)
  dbPath = file
}

function database(): SqliteDb {
  if (!db) throw new Error('Session index is not open')
  return db
}

function sessionBody(session: Session): string {
  return session.messages.map((message) => `${message.role}: ${message.content}`).join('\n')
}

export function indexSession(session: Session): void {
  const handle = database()
  handle.prepare('DELETE FROM session_fts WHERE session_id = ?').run(session.id)
  handle.prepare('INSERT INTO session_fts (session_id, title, body) VALUES (?, ?, ?)').run(
    session.id,
    session.title,
    sessionBody(session)
  )
}

export function removeIndexedSession(id: string): void {
  database().prepare('DELETE FROM session_fts WHERE session_id = ?').run(id)
}

function ftsQuery(query: string): string {
  return query
    .split(/\s+/)
    .map((term) => term.replace(/["']/g, '').trim())
    .filter(Boolean)
    .map((term) => `"${term}"`)
    .join(' ')
}

export function searchIndexedSessions(query: string, excludeId?: string): SessionHit[] {
  const match = ftsQuery(query)
  if (!match) return []
  const rows = database()
    .prepare(
      `SELECT session_id, title, snippet(session_fts, 2, '', '', '…', 16) AS snippet
       FROM session_fts WHERE session_fts MATCH ? LIMIT 12`
    )
    .all(match)
  return rows
    .map((row) => ({
      sessionId: String(row.session_id ?? ''),
      title: String(row.title ?? ''),
      snippet: String(row.snippet ?? '')
    }))
    .filter((hit) => hit.sessionId && hit.sessionId !== excludeId)
}

export async function rebuildSessionIndex(dataRoot: string): Promise<void> {
  openSessionIndex(dataRoot)
  const dir = path.join(dataRoot, 'sessions')
  let names: string[] = []
  try {
    names = await fs.readdir(dir)
  } catch {
    names = []
  }
  database().exec('DELETE FROM session_fts')
  for (const name of names) {
    if (!name.endsWith('.json')) continue
    try {
      const raw = await fs.readFile(path.join(dir, name), 'utf8')
      const session = JSON.parse(raw) as Session
      if (session?.id) indexSession(session)
    } catch {
      /* skip a broken session file */
    }
  }
}

export function closeSessionIndex(): void {
  db?.close()
  db = null
  dbPath = ''
}
