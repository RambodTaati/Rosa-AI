/** Persist and broadcast peer sync events. Files stay under data/logs. */
import { promises as fs } from 'node:fs'
import * as path from 'node:path'
import { capSyncEvents, type SyncEvent } from '../shared/sync-events'
import { writeFileAtomic } from '../shared/atomic-write'

type Listener = (event: SyncEvent) => void

const listeners = new Set<Listener>()
let writeChain: Promise<void> = Promise.resolve()

export function onSyncEvent(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function eventsPath(root: string): string {
  return path.join(root, 'logs', 'sync-events.json')
}

export async function loadSyncEvents(root: string): Promise<SyncEvent[]> {
  try {
    const parsed = JSON.parse(await fs.readFile(eventsPath(root), 'utf8')) as { events?: SyncEvent[] }
    return Array.isArray(parsed.events) ? parsed.events : []
  } catch {
    return []
  }
}

export async function recordSyncEvent(root: string, event: SyncEvent): Promise<SyncEvent> {
  const run = writeChain.then(async () => {
    const events = capSyncEvents([...(await loadSyncEvents(root)), event])
    await fs.mkdir(path.dirname(eventsPath(root)), { recursive: true })
    await writeFileAtomic(eventsPath(root), JSON.stringify({ events }, null, 2))
    for (const listener of listeners) listener(event)
  })
  writeChain = run.catch(() => undefined)
  await run
  return event
}

export async function saveSyncEvents(root: string, events: SyncEvent[]): Promise<void> {
  const run = writeChain.then(async () => {
    await fs.mkdir(path.dirname(eventsPath(root)), { recursive: true })
    await writeFileAtomic(eventsPath(root), JSON.stringify({ events: capSyncEvents(events) }, null, 2))
  })
  writeChain = run.catch(() => undefined)
  await run
}

export function newSyncEventId(): string {
  return `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`
}
