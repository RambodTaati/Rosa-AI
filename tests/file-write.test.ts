import { readFile, rm } from 'node:fs/promises'
import * as path from 'node:path'
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { MAX_WRITE_BYTES, writeTextFile } from '../src/shared/file-write'
import { parseToolArgs, powershellEncodedTooLong, shellCommandTooLong, truncatedToolError } from '../src/shared/tool-args'
import { persianToolError, toolErrorResult } from '../src/shared/tool-errors'
import { promiseNudgePrompt, repeatedFailureNotice } from '../src/shared/agent-loop'
import { encodePowerShellCommand } from '../src/shared/powershell'
import { makeTestTemp } from './temp-dir'

describe('large file writes', () => {
  it('writes a file larger than the old 1MB limit in chunks', async () => {
    const root = await makeTestTemp('rosa-write-')
    const file = path.join(root, 'big.txt')
    const content = 'رزا\n'.repeat(400_000)
    expect(Buffer.byteLength(content)).toBeGreaterThan(1024 * 1024)
    expect(Buffer.byteLength(content)).toBeLessThan(MAX_WRITE_BYTES)
    await writeTextFile(file, content)
    expect(await readFile(file, 'utf8')).toBe(content)
    await rm(root, { recursive: true, force: true })
  })

  it('appends the next chunk so a large file can be finished in parts', async () => {
    const root = await makeTestTemp('rosa-append-')
    const file = path.join(root, 'parts.txt')
    await writeTextFile(file, 'بخش یک\n')
    await writeTextFile(file, 'بخش دو\n', true)
    await writeTextFile(file, 'بخش سه\n', true)
    expect(await readFile(file, 'utf8')).toBe('بخش یک\nبخش دو\nبخش سه\n')
    await rm(root, { recursive: true, force: true })
  })

  it('refuses a truncated tool argument instead of writing an empty file', () => {
    expect(parseToolArgs('{"path":"api.ts","content":"unfinished').ok).toBe(false)
    expect(parseToolArgs('{"path":"api.ts","content":"ok"}').ok).toBe(true)
    expect(truncatedToolError('write_file')).toContain('append=true')
    expect(truncatedToolError('write_file')).toMatch(/[\u0600-\u06FF]/)
  })

  it('treats a long Windows command and a long PowerShell payload as too large for the command line', () => {
    expect(shellCommandTooLong('x'.repeat(7001), 'win32')).toBe(true)
    expect(shellCommandTooLong('dir', 'win32')).toBe(false)
    const encoded = encodePowerShellCommand('Write-Output 1\n'.repeat(4000))
    expect(powershellEncodedTooLong(encoded)).toBe(true)
  })
})

describe('Persian tool and nudge text', () => {
  it('translates the old English write error and keeps the failure prefix', () => {
    expect(persianToolError('Content exceeds 1MB')).toContain('سقف')
    expect(toolErrorResult('Content exceeds 1MB')).toMatch(/^error:/)
    expect(toolErrorResult('Content exceeds 1MB')).toMatch(/[\u0600-\u06FF]/)
    expect(promiseNudgePrompt()).toMatch(/[\u0600-\u06FF]/)
    expect(repeatedFailureNotice(3)).toMatch(/[\u0600-\u06FF]/)
    const chat = readFileSync(new URL('../src/main/chat.ts', import.meta.url), 'utf8')
    expect(chat).toContain('replyLanguageInstruction')
    const locale = readFileSync(new URL('../src/shared/locale.ts', import.meta.url), 'utf8')
    expect(locale).toContain('Always reply to the user in')
  })
})
