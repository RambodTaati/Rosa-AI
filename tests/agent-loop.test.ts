import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { enqueue, emptyQueue } from '../src/shared/message-queue'
import {
  failureSignature,
  isPromiseOnly,
  isRealFinalAnswer,
  localAbortSummary,
  needsSummaryFollowUp,
  openTodoCount,
  repeatedFailureNotice,
  shouldContinueForOpenTodos,
  shouldNudgePromise,
  toolFailed
} from '../src/shared/agent-loop'
import { decodePowerShellCommand, encodePowerShellCommand, flagEchoedCommand, looksLikeEchoedCommand } from '../src/shared/powershell'

describe('agent loop has no step cap', () => {
  it('continues while todos are open and the last steps made progress', () => {
    expect(openTodoCount([{ done: false }, { done: true }])).toBe(1)
    expect(shouldContinueForOpenTodos({ openTodos: 2, progressed: true })).toBe(true)
    expect(shouldContinueForOpenTodos({ openTodos: 2, progressed: false })).toBe(false)
    expect(shouldContinueForOpenTodos({ openTodos: 0, progressed: true })).toBe(false)
  })

  it('has no hidden step cap in the chat loop, the learning pass, or the queue', () => {
    const chat = readFileSync(new URL('../src/main/chat.ts', import.meta.url), 'utf8')
    expect(chat).not.toMatch(/MAX_ITERATIONS/)
    expect(chat).not.toMatch(/maxAgentSteps/)
    expect(chat).toMatch(/while \(!signal\.aborted\)/)
    let queue = emptyQueue()
    for (let i = 0; i < 80; i++) queue = enqueue(queue, { id: String(i), text: `پیام ${i}` })
    expect(queue.items).toHaveLength(80)
  })
})

describe('promise-only replies and summary follow-up', () => {
  it('nudges a promise that stopped with open todos, at most twice', () => {
    const promise = 'دریافت شد! صبر کن تا اتصال را تست کنم…'
    expect(isPromiseOnly(promise)).toBe(true)
    expect(isRealFinalAnswer(promise)).toBe(false)
    expect(isRealFinalAnswer('اتصال PostgreSQL برقرار شد و نسخه 16 است.')).toBe(true)
    expect(shouldNudgePromise({ text: promise, finishReason: 'stop', toolCalls: 0, openTodos: 2, nudges: 0 })).toBe(true)
    expect(shouldNudgePromise({ text: promise, finishReason: 'stop', toolCalls: 0, openTodos: 2, nudges: 2 })).toBe(false)
    expect(shouldNudgePromise({ text: promise, finishReason: 'stop', toolCalls: 0, openTodos: 0, nudges: 0 })).toBe(false)
    expect(shouldNudgePromise({ text: 'اتصال برقرار است.', finishReason: 'stop', toolCalls: 0, openTodos: 2, nudges: 0 })).toBe(false)
  })

  it('asks for a summary after an abnormal stop even when a promise was already shown', () => {
    const promise = 'دریافت شد! صبر کن تا اتصال را تست کنم…'
    expect(needsSummaryFollowUp('abort', promise)).toBe(true)
    expect(needsSummaryFollowUp('error', promise)).toBe(true)
    expect(needsSummaryFollowUp('natural', 'اتصال برقرار شد.')).toBe(false)
    expect(needsSummaryFollowUp('natural', promise)).toBe(true)
    expect(localAbortSummary([{ name: 'run_shell', ok: false, summary: 'psql' }], 'fa')).toContain('ناموفق')
  })
})

describe('powershell quoting and echoed commands', () => {
  it('encodes a script as UTF-16LE base64 so $ variables survive', () => {
    const script = '$p = "secret"; Write-Output $p'
    const encoded = encodePowerShellCommand(script)
    const decoded = decodePowerShellCommand(encoded)
    expect(decoded).toContain(script)
    expect(decoded).toContain('UTF8')
    expect(encoded).not.toContain('$p')
  })

  it('flags output that only echoes the command', () => {
    const command = 'powershell -Command "Write-Output $p"'
    expect(looksLikeEchoedCommand(command, `${command}\n[exit 0]`)).toBe(true)
    expect(looksLikeEchoedCommand(command, 'ready\n[exit 0]')).toBe(false)
    expect(flagEchoedCommand(command, `${command}\n[exit 1]`)).toContain('run_powershell')
  })
})

describe('repeated failing commands', () => {
  it('treats a non-zero exit as failure and warns on the third repeat', () => {
    expect(toolFailed('could not connect\n[exit 1]')).toBe(true)
    expect(toolFailed('connected\n[exit 0]')).toBe(false)
    const first = failureSignature('run_shell', '{"command":"psql"}', 'error: timeout')
    const again = failureSignature('run_shell', '{"command":"psql"}', 'error: timeout')
    expect(first.command).toBe(again.command)
    expect(first.error).toBe(again.error)
    expect(repeatedFailureNotice(2)).toBeNull()
    expect(repeatedFailureNotice(3)).toContain('روش را عوض کن')
    expect(repeatedFailureNotice(4)).toContain('روش را عوض کن')
  })
})
