/** Long-running workspace commands: start, poll output, kill. */
import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { errMsg } from './logger'
import { loadBackgroundJobs, saveBackgroundJobs } from './run-store'
import type { BackgroundJobRecord } from '../shared/run-resume'

interface Job {
  id: string
  command: string
  cwd: string
  proc: ChildProcess
  output: string
  cursor: number
  exitCode: number | null
  startedAt: number
}

const jobs = new Map<string, Job>()
const MAX_BUF = 64 * 1024
let dataRoot = ''
let stoppedJobs: BackgroundJobRecord[] = []

export function setBackgroundRoot(root: string): void {
  dataRoot = root
}

export function snapshotBackground(): BackgroundJobRecord[] {
  const live = [...jobs.values()].map((job) => ({
    id: job.id,
    command: job.command,
    cwd: job.cwd,
    startedAt: job.startedAt,
    stopped: job.exitCode != null
  }))
  return [...stoppedJobs, ...live]
}

async function persistJobs(): Promise<void> {
  if (!dataRoot) return
  await saveBackgroundJobs(dataRoot, snapshotBackground())
}

/** Previous process jobs cannot still be running after a restart. */
export async function restoreStoppedBackground(root: string): Promise<BackgroundJobRecord[]> {
  dataRoot = root
  stoppedJobs = (await loadBackgroundJobs(root)).map((job) => ({ ...job, stopped: true }))
  await saveBackgroundJobs(root, stoppedJobs)
  return stoppedJobs
}

function push(job: Job, chunk: Buffer): void {
  job.output += chunk.toString('utf8')
  if (job.output.length > MAX_BUF) {
    const drop = job.output.length - MAX_BUF
    job.output = job.output.slice(drop)
    job.cursor = Math.max(0, job.cursor - drop)
  }
}

export function startBackground(command: string, cwd: string): string {
  const trimmed = command.trim()
  if (!trimmed) throw new Error('command is empty')
  const shell = process.platform === 'win32' ? 'cmd.exe' : '/bin/sh'
  const shellArgs = process.platform === 'win32' ? ['/d', '/c', trimmed] : ['-c', trimmed]
  const proc = spawn(shell, shellArgs, { cwd, windowsHide: true })
  const id = randomUUID().slice(0, 8)
  const job: Job = { id, command: trimmed, cwd, proc, output: '', cursor: 0, exitCode: null, startedAt: Date.now() }
  jobs.set(id, job)
  proc.stdout?.on('data', (chunk: Buffer) => push(job, chunk))
  proc.stderr?.on('data', (chunk: Buffer) => push(job, chunk))
  proc.on('error', (err) => {
    push(job, Buffer.from(`error: ${errMsg(err)}\n`))
    job.exitCode = 1
    void persistJobs()
  })
  proc.on('close', (code) => {
    job.exitCode = code ?? 0
    void persistJobs()
  })
  void persistJobs()
  return id
}

export function pollBackground(id: string): string {
  const job = jobs.get(id)
  if (!job) throw new Error(`No background process "${id}"`)
  const fresh = job.output.slice(job.cursor)
  job.cursor = job.output.length
  const state = job.exitCode == null ? 'running' : `exited ${job.exitCode}`
  return `${state}\n${fresh || '(no new output)'}`
}

export function killBackground(id: string): string {
  const job = jobs.get(id)
  if (!job) throw new Error(`No background process "${id}"`)
  try {
    job.proc.kill()
  } catch {
    /* already gone */
  }
  void persistJobs()
  return `Stopped ${id}`
}

export function listBackground(): string {
  const live = [...jobs.values()].map((job) => `${job.id} ${job.exitCode == null ? 'running' : `exit ${job.exitCode}`} ${job.command}`)
  const stopped = stoppedJobs.map((job) => `${job.id} stopped ${job.command}`)
  const lines = [...live, ...stopped]
  if (!lines.length) return 'No background processes.'
  return lines.join('\n')
}

export function stopAllBackground(): void {
  for (const job of jobs.values()) {
    try {
      job.proc.kill()
    } catch {
      /* ignore */
    }
  }
  jobs.clear()
  void persistJobs()
}
