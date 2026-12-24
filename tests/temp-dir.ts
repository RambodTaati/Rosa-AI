/** Test files stay under the repo data folder, not the OS temp directory. */
import { mkdirSync, mkdtempSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import * as path from 'node:path'

export function testTempRoot(): string {
  const root = path.join(process.cwd(), 'data', 'test-tmp')
  mkdirSync(root, { recursive: true })
  return root
}

export async function makeTestTemp(prefix: string): Promise<string> {
  return mkdtemp(path.join(testTempRoot(), prefix))
}

export function makeTestTempSync(prefix: string): string {
  return mkdtempSync(path.join(testTempRoot(), prefix))
}
