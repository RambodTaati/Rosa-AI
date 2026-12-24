/** Interrupted-run checkpoints. Files stay under data/runs. */
import { promises as fs } from 'node:fs'
import * as path from 'node:path'
import { writeFileAtomic } from '../shared/atomic-write'
import type { OutboundQueue } from '../shared/message-queue'
import { emptyQueue } from '../shared/message-queue'
import {
  applyRecoveryToMessages,
  closeInterruptedRun,
  type BackgroundJobRecord,
  type RunCheckpoint
} from '../shared/run-resume'
import type { Session } from '../shared/types'
import { readLocaleFromRoot } from './store'

function runsDir(root: string): string {
  return path.join(root, 'runs')
}

function checkpointPath(root: string, sessionId: string): string {
  return path.join(runsDir(root), `${sessionId}.json`)
}

function queuePath(root: string, sessionId: string): string {
  return path.join(runsDir(root), `${sessionId}.queue.json`)
}

function backgroundPath(root: string): string {
  return path.join(runsDir(root), 'background.json')
}

function sessionPath(root: string, sessionId: string): string {
  return path.join(root, 'sessions', `${sessionId}.json`)
}

async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8')) as T
  } catch {
    return fallback
  }
}

export async function saveCheckpoint(root: string, checkpoint: RunCheckpoint): Promise<void> {
  await fs.mkdir(runsDir(root), { recursive: true })
  const next = { ...checkpoint, updatedAt: Date.now() }
  await writeFileAtomic(checkpointPath(root, checkpoint.sessionId), JSON.stringify(next, null, 2))
}

export async function loadCheckpoint(root: string, sessionId: string): Promise<RunCheckpoint | null> {
  const file = checkpointPath(root, sessionId)
  const parsed = await readJson<RunCheckpoint | null>(file, null)
  return parsed && parsed.sessionId === sessionId ? parsed : null
}

export async function listCheckpoints(root: string): Promise<RunCheckpoint[]> {
  let names: string[] = []
  try {
    names = await fs.readdir(runsDir(root))
  } catch {
    return []
  }
  const out: RunCheckpoint[] = []
  for (const name of names) {
    if (!name.endsWith('.json') || name.endsWith('.queue.json') || name === 'background.json') continue
    const parsed = await readJson<RunCheckpoint | null>(path.join(runsDir(root), name), null)
    if (parsed?.sessionId) out.push(parsed)
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt)
}

export async function saveQueue(root: string, sessionId: string, queue: OutboundQueue): Promise<void> {
  await fs.mkdir(runsDir(root), { recursive: true })
  await writeFileAtomic(queuePath(root, sessionId), JSON.stringify(queue, null, 2))
  const checkpoint = await loadCheckpoint(root, sessionId)
  if (checkpoint && (checkpoint.status === 'running' || checkpoint.status === 'interrupted')) {
    checkpoint.queue = queue
    await saveCheckpoint(root, checkpoint)
  }
}

export async function loadQueue(root: string, sessionId: string): Promise<OutboundQueue> {
  const saved = await readJson<OutboundQueue | null>(queuePath(root, sessionId), null)
  if (saved && Array.isArray(saved.items)) return { held: saved.held === true, items: saved.items }
  const checkpoint = await loadCheckpoint(root, sessionId)
  return checkpoint?.queue ?? emptyQueue()
}

export async function saveBackgroundJobs(root: string, jobs: BackgroundJobRecord[]): Promise<void> {
  await fs.mkdir(runsDir(root), { recursive: true })
  await writeFileAtomic(backgroundPath(root), JSON.stringify({ jobs }, null, 2))
}

export async function loadBackgroundJobs(root: string): Promise<BackgroundJobRecord[]> {
  const parsed = await readJson<{ jobs?: BackgroundJobRecord[] }>(backgroundPath(root), { jobs: [] })
  return Array.isArray(parsed.jobs) ? parsed.jobs : []
}

async function writeSessionMessages(root: string, sessionId: string, checkpoint: RunCheckpoint): Promise<void> {
  const file = sessionPath(root, sessionId)
  const session = await readJson<Session | null>(file, null)
  if (!session) return
  session.messages = applyRecoveryToMessages(session.messages ?? [], checkpoint, await readLocaleFromRoot(root))
  session.updatedAt = Date.now()
  await writeFileAtomic(file, JSON.stringify(session, null, 2))
}

/** Mark runs that were still open as interrupted and close cut-off tool calls. */
export async function recoverInterruptedRuns(root: string): Promise<RunCheckpoint[]> {
  const jobs = (await loadBackgroundJobs(root)).map((job) => ({ ...job, stopped: true }))
  if (jobs.length) await saveBackgroundJobs(root, jobs)
  const recovered: RunCheckpoint[] = []
  for (const checkpoint of await listCheckpoints(root)) {
    if (checkpoint.status !== 'running' && checkpoint.status !== 'interrupted') continue
    const queue = await loadQueue(root, checkpoint.sessionId)
    const closed = closeInterruptedRun({
      ...checkpoint,
      queue: queue.items.length ? queue : checkpoint.queue,
      background: checkpoint.background.length ? checkpoint.background : jobs
    }, await readLocaleFromRoot(root))
    await saveCheckpoint(root, closed)
    await saveQueue(root, closed.sessionId, closed.queue)
    await writeSessionMessages(root, closed.sessionId, closed)
    recovered.push(closed)
  }
  return recovered
}

export async function markCheckpoint(root: string, sessionId: string, status: RunCheckpoint['status']): Promise<void> {
  const checkpoint = await loadCheckpoint(root, sessionId)
  if (!checkpoint) return
  checkpoint.status = status
  await saveCheckpoint(root, checkpoint)
}
