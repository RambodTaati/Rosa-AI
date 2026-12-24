import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import * as path from 'node:path'
import { describe, expect, it } from 'vitest'
import { makeTestTemp } from './temp-dir'
import { emptyCheckpoint, INTERRUPTED_TOOL_RESULT, resumePrompt, userMessagesUnique } from '../src/shared/run-resume'
import { loadCheckpoint, loadQueue, recoverInterruptedRuns, saveCheckpoint, saveQueue } from '../src/main/run-store'
import type { Session } from '../src/shared/types'

async function writeSession(root: string, session: Session): Promise<void> {
  await mkdir(path.join(root, 'sessions'), { recursive: true })
  await writeFile(path.join(root, 'sessions', `${session.id}.json`), JSON.stringify(session, null, 2))
}

function sessionWithUser(id: string, userId: string, text: string): Session {
  return {
    id,
    title: text,
    profileId: 'default',
    modelId: 'rosa-local',
    createdAt: 1,
    updatedAt: 1,
    messages: [{ id: userId, role: 'user', content: text, createdAt: 1 }],
    workspaceId: 'general'
  }
}

describe('interrupted run recovery', () => {
  it('closes a tool that was running when Rosa was killed and keeps the user message once', async () => {
    const root = await makeTestTemp('rosa-run-tool-')
    const session = sessionWithUser('chat-1', 'user-1', 'فایل را بنویس')
    await writeSession(root, session)
    const checkpoint = emptyCheckpoint('chat-1', 'rosa-local', 'asst-1')
    checkpoint.goal = 'فایل را بنویس'
    checkpoint.phase = 'tool'
    checkpoint.userMessages = session.messages
    checkpoint.assistantContent = 'در حال نوشتن'
    checkpoint.pendingTool = { id: 'call-1', name: 'write_file', args: '{"path":"a.txt"}' }
    checkpoint.toolCalls = [{ id: 'call-1', name: 'write_file', args: '{"path":"a.txt"}', status: 'running' }]
    checkpoint.working = [
      { role: 'user', content: 'فایل را بنویس' },
      { role: 'assistant', content: 'در حال نوشتن', toolCalls: [{ id: 'call-1', type: 'function', function: { name: 'write_file', arguments: '{"path":"a.txt"}' } }] }
    ]
    checkpoint.background = [{ id: 'bg1', command: 'npm run dev', cwd: '/tmp/project', startedAt: 1 }]
    await saveCheckpoint(root, checkpoint)

    const recovered = await recoverInterruptedRuns(root)
    expect(recovered).toHaveLength(1)
    expect(recovered[0]?.status).toBe('interrupted')
    expect(recovered[0]?.pendingTool).toBeNull()
    expect(recovered[0]?.toolCalls[0]?.result).toBe(INTERRUPTED_TOOL_RESULT)
    expect(recovered[0]?.working.some((message) => message.role === 'tool' && message.content === INTERRUPTED_TOOL_RESULT)).toBe(true)
    const prompt = resumePrompt(recovered[0]!)
    expect(prompt).toContain('دوباره اجرا شد')
    expect(prompt).toContain('write_file')
    expect(prompt).toContain(INTERRUPTED_TOOL_RESULT)
    expect(prompt).toContain('npm run dev')
    expect(prompt).toContain('/tmp/project')

    const saved = JSON.parse(await readFile(path.join(root, 'sessions', 'chat-1.json'), 'utf8')) as Session
    expect(saved.messages.filter((message) => message.role === 'user')).toHaveLength(1)
    expect(userMessagesUnique(saved.messages)).toBe(true)
    expect(saved.messages.some((message) => message.id === 'asst-1' && message.content.includes('در حال نوشتن'))).toBe(true)
    expect(saved.messages.find((message) => message.id === 'asst-1')?.notice).toBe('کار قبلی نیمه‌تمام ماند')
    await rm(root, { recursive: true, force: true })
  })

  it('keeps a partial model reply when the stream was cut off', async () => {
    const root = await makeTestTemp('rosa-run-stream-')
    const session = sessionWithUser('chat-2', 'user-2', 'گزارش را کامل کن')
    await writeSession(root, session)
    const checkpoint = emptyCheckpoint('chat-2', 'rosa-local', 'asst-2')
    checkpoint.phase = 'model'
    checkpoint.goal = 'گزارش را کامل کن'
    checkpoint.userMessages = session.messages
    checkpoint.assistantContent = 'گزارش تا اینجا نوشته شد'
    await saveCheckpoint(root, checkpoint)

    const recovered = await recoverInterruptedRuns(root)
    expect(recovered[0]?.assistantContent).toBe('گزارش تا اینجا نوشته شد')
    expect(resumePrompt(recovered[0]!)).toContain('پاسخ مدل قبل از تمام شدن قطع شد')
    const saved = JSON.parse(await readFile(path.join(root, 'sessions', 'chat-2.json'), 'utf8')) as Session
    expect(saved.messages.find((message) => message.id === 'asst-2')?.content).toBe('گزارش تا اینجا نوشته شد')
    expect(saved.messages.filter((message) => message.id === 'user-2')).toHaveLength(1)
    await rm(root, { recursive: true, force: true })
  })

  it('keeps queued messages across a restart and does not duplicate the user turn', async () => {
    const root = await makeTestTemp('rosa-run-queue-')
    const session = sessionWithUser('chat-3', 'user-3', 'کار اول')
    await writeSession(root, session)
    const checkpoint = emptyCheckpoint('chat-3', 'rosa-local', 'asst-3')
    checkpoint.userMessages = session.messages
    checkpoint.assistantContent = 'نیمه'
    checkpoint.queue = { held: false, items: [{ id: 'q1', text: 'پیام صف' }] }
    await saveCheckpoint(root, checkpoint)
    await saveQueue(root, 'chat-3', checkpoint.queue)

    await recoverInterruptedRuns(root)
    const queue = await loadQueue(root, 'chat-3')
    expect(queue.items).toEqual([{ id: 'q1', text: 'پیام صف' }])
    const again = await recoverInterruptedRuns(root)
    expect(again[0]?.queue.items[0]?.text).toBe('پیام صف')
    const saved = JSON.parse(await readFile(path.join(root, 'sessions', 'chat-3.json'), 'utf8')) as Session
    expect(saved.messages.filter((message) => message.role === 'user').map((message) => message.id)).toEqual(['user-3'])
    const checkpointAgain = await loadCheckpoint(root, 'chat-3')
    expect(checkpointAgain?.status).toBe('interrupted')
    await rm(root, { recursive: true, force: true })
  })

  it('turns automatic resume on by default', async () => {
    const source = await readFile(path.join(process.cwd(), 'src/main/store.ts'), 'utf8')
    expect(source).toContain('autoResumeInterrupted: true')
    expect(source).toContain("typeof merged.autoResumeInterrupted !== 'boolean'")
  })
})
