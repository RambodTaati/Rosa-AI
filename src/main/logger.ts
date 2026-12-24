/** Ring-buffer logger (last ~500 lines) that also pushes 'log' events. */
import { appendFileSync, mkdirSync } from 'node:fs'
import * as path from 'node:path'
import type { LogLine } from '../shared/types'

const MAX_LINES = 500
const buffer: LogLine[] = []
let logDirectory: string | null = null

/** Called once install paths are ready. Unit tests leave this unset. */
export function setLogDirectory(dir: string): void {
  logDirectory = dir
}

function appendLogFile(line: LogLine): void {
  if (!logDirectory) return
  try {
    mkdirSync(logDirectory, { recursive: true })
    appendFileSync(path.join(logDirectory, 'rosa.log'), `${new Date(line.ts).toISOString()} [${line.level}] ${line.source}: ${line.message}\n`)
  } catch {
    /* the disk refused the write */
  }
}

function pushLogEvent(line: LogLine): void {
  void import('./events')
    .then(({ pushEvent }) => {
      pushEvent('log', line)
    })
    .catch(() => undefined)
}

export function log(source: LogLine['source'], level: LogLine['level'], message: string): void {
  const line: LogLine = { ts: Date.now(), level, source, message }
  buffer.push(line)
  if (buffer.length > MAX_LINES) buffer.splice(0, buffer.length - MAX_LINES)
  const fn = level === 'error' ? console.error : level === 'warn' ? console.warn : console.log
  fn(`[rosa:${source}] ${message}`)
  appendLogFile(line)
  pushLogEvent(line)
}

export function getLogs(filter?: { source?: LogLine['source']; limit?: number }): LogLine[] {
  let lines = buffer
  if (filter?.source) lines = lines.filter((l) => l.source === filter.source)
  const limit = filter?.limit && filter.limit > 0 ? filter.limit : lines.length
  return lines.slice(-limit)
}

export function clearLogs(): void {
  buffer.length = 0
}

export function errMsg(err: unknown): string {
  if (err instanceof Error) return err.message
  return String(err)
}
