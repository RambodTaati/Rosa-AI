import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  approachKey,
  doneTodos,
  isBlockedApproach,
  recordFailure,
  simulatePersistRun,
  todoStatus,
  visibleTodos
} from '../src/shared/persist-loop'
import { emptyCheckpoint } from '../src/shared/run-resume'

describe('persistence loop', () => {
  it('keeps going after a tool fails twice and succeeds with a different approach', async () => {
    const turns = [
      { calls: [{ name: 'run_shell', args: '{"command":"psql"}' }] },
      { calls: [{ name: 'run_shell', args: '{"command":"psql -h 127.0.0.1"}' }] },
      { calls: [{ name: 'run_powershell', args: '{"script":"Test-NetConnection"}' }] },
      { content: 'اتصال برقرار شد.' },
      { calls: [{ name: 'run_shell', args: '{"command":"psql -c \\"select 1\\""}' }] },
      { content: 'اتصال بررسی شد و برقرار است.' }
    ]
    let index = 0
    const result = await simulatePersistRun({
      nextTurn: async () => turns[index++] ?? { content: 'اتصال بررسی شد و برقرار است.' },
      runTool: async (name, args) => {
        if (name === 'run_shell' && args.includes('select 1')) return '1\n[exit 0]'
        if (name === 'run_powershell') return 'TcpTestSucceeded : True\n[exit 0]'
        return 'could not connect\n[exit 1]'
      }
    })
    expect(result.outcome).toBe('success')
    expect(result.executed.filter((key) => key.startsWith('run_shell')).length).toBeGreaterThanOrEqual(2)
    expect(result.executed.some((key) => key.startsWith('run_powershell'))).toBe(true)
    expect(result.reflections.some((text) => text.includes('چرا شکست خورد'))).toBe(true)
    expect(result.state.verified).toBe(true)
    expect(result.lesson).toContain('روش موفق')
    expect(result.answer).toContain('بررسی شد')
  })

  it('blocks the same failing command instead of running it again', async () => {
    const command = '{"command":"psql"}'
    let runs = 0
    const turns = [
      { calls: [{ name: 'run_shell', args: command }] },
      { calls: [{ name: 'run_shell', args: command }] },
      { calls: [{ name: 'run_powershell', args: '{"script":"Test-Connection"}' }] },
      { content: 'وصل شد.' },
      { calls: [{ name: 'read_file', args: '{"path":"status.txt"}' }] },
      { content: 'وضعیت دوباره خوانده شد.' }
    ]
    let index = 0
    const result = await simulatePersistRun({
      nextTurn: async () => turns[index++] ?? { content: 'وضعیت دوباره خوانده شد.' },
      runTool: async (name) => {
        runs += 1
        if (name === 'run_shell') return 'timeout\n[exit 1]'
        if (name === 'read_file') return 'ready'
        return 'connected\n[exit 0]'
      }
    })
    expect(runs).toBe(3)
    expect(result.blocked).toEqual([approachKey('run_shell', command)])
    expect(result.outcome).toBe('success')
    const ledger = recordFailure([], 'run_shell', command, 'timeout')
    expect(isBlockedApproach(ledger, 'run_shell', command)).toBe(true)
  })

  it('retries a provider timeout and resumes the same run', async () => {
    let calls = 0
    const sleeps: number[] = []
    let restarts = 0
    const result = await simulatePersistRun({
      localEngine: true,
      sleep: async (ms) => {
        sleeps.push(ms)
      },
      restartEngine: async () => {
        restarts += 1
      },
      needsVerification: false,
      nextTurn: async () => {
        calls += 1
        if (calls <= 3) return { error: 'timeout: connection refused to llama.cpp' }
        return { content: 'کار از همان‌جا ادامه پیدا کرد.' }
      },
      runTool: async () => 'ok'
    })
    expect(result.outcome).toBe('success')
    expect(result.providerRetries).toBe(3)
    expect(sleeps).toHaveLength(3)
    expect(restarts).toBe(1)
    expect(result.answer).toContain('ادامه')
    expect(calls).toBe(4)
  })

  it('marks the run waiting for the user and continues after the answer', async () => {
    const turns = [
      { content: 'برای ادامه به رمز عبور نیاز دارم.' },
      { calls: [{ name: 'read_file', args: '{"path":"notes.txt"}' }] },
      { content: 'یادداشت خوانده شد و کار ادامه دارد.' },
      { calls: [{ name: 'run_shell', args: '{"command":"status"}' }] },
      { content: 'انجام شد.' },
      { calls: [{ name: 'run_shell', args: '{"command":"status --check"}' }] },
      { content: 'وضعیت بررسی شد.' }
    ]
    let index = 0
    const asked: string[] = []
    const result = await simulatePersistRun({
      nextTurn: async () => turns[index++] ?? { content: 'وضعیت بررسی شد.' },
      runTool: async (name, args) => (args.includes('status') || name === 'read_file' ? 'ready\n[exit 0]' : 'error'),
      askUser: async (question) => {
        asked.push(question)
        return 'رمز-آزمایشی'
      }
    })
    expect(result.sawWaiting).toBe(true)
    expect(result.asked).toHaveLength(1)
    expect(asked[0]).toContain('رمز عبور')
    expect(result.outcome).toBe('success')
    expect(result.state.waiting).toBeNull()
  })

  it('stores the attempt ledger on the run checkpoint', () => {
    const checkpoint = emptyCheckpoint('chat-1', 'rosa-local', 'asst-1')
    checkpoint.attempts = recordFailure([], 'run_shell', '{"command":"psql"}', 'timeout')
    checkpoint.waiting = { need: 'رمز عبور', asked: true }
    expect(checkpoint.attempts[0]?.blocked).toBe(true)
    expect(checkpoint.waiting?.asked).toBe(true)
    const chat = readFileSync(new URL('../src/main/chat.ts', import.meta.url), 'utf8')
    expect(chat).toContain('isBlockedApproach')
    expect(chat).toContain('absorbReliable')
    expect(chat).toContain('verificationPrompt')
    expect(chat).toContain('cancelClarifies')
    expect(chat).not.toMatch(/MAX_ITERATIONS/)
  })
})

describe('کارها visibility', () => {
  it('keeps only in-progress and waiting items in the main list', () => {
    const items = [
      { id: 'a', text: 'نصب', done: false, status: 'active' as const },
      { id: 'b', text: 'رمز', done: false, status: 'waiting' as const },
      { id: 'c', text: 'تمام', done: true, status: 'done' as const }
    ]
    expect(visibleTodos(items).map((item) => item.id)).toEqual(['a', 'b'])
    expect(doneTodos(items).map((item) => item.id)).toEqual(['c'])
    expect(todoStatus(items[1]!)).toBe('waiting')
    expect(items.some((item) => (item.status as string) === 'failed')).toBe(false)
    const chat = readFileSync(new URL('../src/renderer/src/screens/Chat.tsx', import.meta.url), 'utf8')
    expect(chat).toContain('visibleTodos')
    expect(chat).toContain('chat.todoHistory')
    expect(chat).toContain('chat.todoWaiting')
  })
})
