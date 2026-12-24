import { readFile, rm } from 'node:fs/promises'
import { makeTestTemp } from './temp-dir'
import * as path from 'node:path'
import { describe, expect, it } from 'vitest'
import { enqueuePath, nextTmpPath, writeFileAtomic, type WriteFs } from '../src/shared/atomic-write'

function coded(code: string): Error {
  return Object.assign(new Error(code), { code })
}

describe('atomic writes', () => {
  it('retries rename after EPERM and then succeeds', async () => {
    const files = new Map<string, string>()
    let renames = 0
    const fs: WriteFs = {
      mkdir: async () => undefined,
      writeFile: async (file, data) => {
        files.set(file, data)
      },
      rename: async (from, to) => {
        renames += 1
        if (renames < 3) throw coded('EPERM')
        const data = files.get(from)
        if (data == null) throw coded('ENOENT')
        files.set(to, data)
        files.delete(from)
      },
      copyFile: async () => {
        throw new Error('copy should not run')
      },
      unlink: async (file) => {
        files.delete(file)
      },
      readFile: async (file) => files.get(file) ?? ''
    }
    await writeFileAtomic('C:\\rosa\\data\\sessions\\chat.json', '{"ok":true}', {
      fs,
      backoff: [0, 0, 0],
      wait: async () => undefined,
      pid: 42
    })
    expect(renames).toBe(3)
    expect(files.get('C:\\rosa\\data\\sessions\\chat.json')).toBe('{"ok":true}')
  })

  it('falls back to copy when rename keeps failing with EPERM', async () => {
    const files = new Map<string, string>()
    const fs: WriteFs = {
      mkdir: async () => undefined,
      writeFile: async (file, data) => {
        files.set(file, data)
      },
      rename: async () => {
        throw coded('EPERM')
      },
      copyFile: async (from, to) => {
        const data = files.get(from)
        if (data == null) throw coded('ENOENT')
        files.set(to, data)
      },
      unlink: async (file) => {
        files.delete(file)
      },
      readFile: async (file) => files.get(file) ?? ''
    }
    await writeFileAtomic('/tmp/session.json', '{"n":1}', {
      fs,
      backoff: [0],
      wait: async () => undefined
    })
    expect(files.get('/tmp/session.json')).toBe('{"n":1}')
    expect([...files.keys()].some((key) => key.endsWith('.tmp'))).toBe(false)
  })

  it('uses a unique temp name with the pid and a counter', () => {
    const a = nextTmpPath('/data/sessions/a.json', 99)
    const b = nextTmpPath('/data/sessions/a.json', 99)
    expect(a).toMatch(/\/data\/sessions\/a\.json\.99\.\d+\.tmp$/)
    expect(a).not.toBe(b)
  })

  it('serializes writes to the same path', async () => {
    const order: number[] = []
    const first = enqueuePath('/tmp/same.json', async () => {
      order.push(1)
      await new Promise((resolve) => setTimeout(resolve, 20))
      order.push(2)
    })
    const second = enqueuePath('/tmp/same.json', async () => {
      order.push(3)
    })
    await Promise.all([first, second])
    expect(order).toEqual([1, 2, 3])
  })

  it('writes a real file through the retry path', async () => {
    const dir = await makeTestTemp('rosa-atomic-')
    const target = path.join(dir, 'session.json')
    await writeFileAtomic(target, '{"hello":true}')
    expect(await readFile(target, 'utf8')).toBe('{"hello":true}')
    await rm(dir, { recursive: true, force: true })
  })
})
