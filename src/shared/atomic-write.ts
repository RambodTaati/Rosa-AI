/**
 * Windows-safe file replacement.
 * Rename is retried on EPERM, EACCES and EBUSY, then the write falls back to
 * copy-and-unlink or an in-place write. Writes to the same path are serialized.
 */
import { promises as fs } from 'node:fs'
import * as path from 'node:path'

const RETRY_CODES = new Set(['EPERM', 'EACCES', 'EBUSY'])
/** Delays between rename attempts. The waits add up to about 2 seconds. */
export const RENAME_BACKOFF_MS = [50, 100, 200, 400, 500, 750]

export interface WriteFs {
  mkdir(dir: string): Promise<void>
  writeFile(file: string, data: string): Promise<void>
  rename(from: string, to: string): Promise<void>
  copyFile(from: string, to: string): Promise<void>
  unlink(file: string): Promise<void>
  readFile(file: string): Promise<string>
}

const nodeFs: WriteFs = {
  mkdir: async (dir) => {
    await fs.mkdir(dir, { recursive: true })
  },
  writeFile: (file, data) => fs.writeFile(file, data, 'utf8'),
  rename: (from, to) => fs.rename(from, to),
  copyFile: (from, to) => fs.copyFile(from, to),
  unlink: async (file) => {
    await fs.unlink(file).catch(() => undefined)
  },
  readFile: (file) => fs.readFile(file, 'utf8')
}

let tmpCounter = 0
const queues = new Map<string, Promise<unknown>>()

export function nextTmpPath(target: string, pid = process.pid): string {
  tmpCounter += 1
  return `${target}.${pid}.${tmpCounter}.tmp`
}

function errorCode(err: unknown): string {
  return err && typeof err === 'object' && 'code' in err ? String((err as { code?: string }).code ?? '') : ''
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export async function renameWithRetry(
  from: string,
  to: string,
  ops: Pick<WriteFs, 'rename'> = nodeFs,
  backoff: number[] = RENAME_BACKOFF_MS,
  wait: (ms: number) => Promise<void> = sleep
): Promise<void> {
  let last: unknown
  for (let attempt = 0; attempt <= backoff.length; attempt++) {
    try {
      await ops.rename(from, to)
      return
    } catch (err) {
      last = err
      if (!RETRY_CODES.has(errorCode(err)) || attempt === backoff.length) break
      await wait(backoff[attempt] ?? 0)
    }
  }
  throw last
}

async function placeFile(tmp: string, target: string, data: string, ops: WriteFs, backoff: number[], wait: (ms: number) => Promise<void>): Promise<void> {
  try {
    await renameWithRetry(tmp, target, ops, backoff, wait)
    return
  } catch (err) {
    if (!RETRY_CODES.has(errorCode(err))) {
      await ops.unlink(tmp)
      throw err
    }
  }
  try {
    await ops.copyFile(tmp, target)
    await ops.unlink(tmp)
    return
  } catch {
    /* fall through to an in-place write */
  }
  await ops.writeFile(target, data)
  await ops.unlink(tmp)
}

/** Serialize async work for one absolute path. */
export function enqueuePath<T>(target: string, task: () => Promise<T>): Promise<T> {
  const key = path.resolve(target)
  const prev = queues.get(key) ?? Promise.resolve()
  const run = prev.then(task, task)
  queues.set(
    key,
    run.then(
      () => undefined,
      () => undefined
    )
  )
  return run
}

export async function writeFileAtomic(
  target: string,
  data: string,
  opts?: { fs?: WriteFs; backoff?: number[]; wait?: (ms: number) => Promise<void>; pid?: number; queue?: boolean }
): Promise<void> {
  const ops = opts?.fs ?? nodeFs
  const backoff = opts?.backoff ?? RENAME_BACKOFF_MS
  const wait = opts?.wait ?? sleep
  const run = async (): Promise<void> => {
    await ops.mkdir(path.dirname(target))
    const tmp = nextTmpPath(target, opts?.pid ?? process.pid)
    await ops.writeFile(tmp, data)
    await placeFile(tmp, target, data, ops, backoff, wait)
  }
  if (opts?.queue === false) await run()
  else await enqueuePath(target, run)
}

/** Move an already-written file into place, with the same Windows rename retries. */
export async function replaceFileAtomic(from: string, to: string): Promise<void> {
  await enqueuePath(to, async () => {
    try {
      await renameWithRetry(from, to)
      return
    } catch (err) {
      if (!RETRY_CODES.has(errorCode(err))) throw err
    }
    await fs.copyFile(from, to)
    await fs.unlink(from).catch(() => undefined)
  })
}
