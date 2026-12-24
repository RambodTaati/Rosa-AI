/** Interrupted agent runs: close cut-off tools and rebuild the resume note. */

import type { ChatMessage, ToolCallInfo } from './types'
import type { OutboundQueue } from './message-queue'
import { emptyQueue } from './message-queue'
import { emptyPersistState, type AttemptRecord, type WaitingState } from './persist-loop'
import { translate } from './i18n'
import { normalizeLocale } from './locale'

export const INTERRUPTED_TOOL_RESULT = 'اجرای این ابزار با بسته شدن رزا قطع شد'

export function interruptedToolResult(locale: string = 'fa'): string {
  return translate(normalizeLocale(locale), 'run.interruptedTool')
}

export type RunPhase = 'model' | 'tool' | 'learning' | 'final'
export type RunStatus = 'running' | 'interrupted' | 'done' | 'discarded'

export interface RunWireMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string
  toolCalls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[]
  toolCallId?: string
}

export interface BackgroundJobRecord {
  id: string
  command: string
  cwd: string
  startedAt: number
  stopped?: boolean
}

export interface RunCheckpoint {
  version: 1
  sessionId: string
  modelId: string
  status: RunStatus
  phase: RunPhase
  goal: string
  assistantId: string
  assistantContent: string
  assistantReasoning: string
  toolCalls: ToolCallInfo[]
  pendingTool: { id: string; name: string; args: string } | null
  working: RunWireMessage[]
  userMessages: ChatMessage[]
  queue: OutboundQueue
  background: BackgroundJobRecord[]
  attempts: AttemptRecord[]
  waiting: WaitingState | null
  verified: boolean
  verificationAsked: boolean
  progress: string[]
  updatedAt: number
}

export function emptyCheckpoint(sessionId: string, modelId: string, assistantId: string): RunCheckpoint {
  return {
    version: 1,
    sessionId,
    modelId,
    status: 'running',
    phase: 'model',
    goal: '',
    assistantId,
    assistantContent: '',
    assistantReasoning: '',
    toolCalls: [],
    pendingTool: null,
    working: [],
    userMessages: [],
    queue: emptyQueue(),
    background: [],
    attempts: [],
    waiting: null,
    verified: false,
    verificationAsked: false,
    progress: [],
    updatedAt: Date.now()
  }
}

export function persistFromCheckpoint(checkpoint: RunCheckpoint): ReturnType<typeof emptyPersistState> {
  const state = emptyPersistState()
  state.attempts = checkpoint.attempts ?? []
  state.waiting = checkpoint.waiting ?? null
  state.verified = checkpoint.verified === true
  state.verificationAsked = checkpoint.verificationAsked === true
  state.progress = checkpoint.progress ?? []
  return state
}

/** A tool that was running when Rosa closed gets a finished error result. */
export function closeInterruptedRun(checkpoint: RunCheckpoint, locale: string = 'fa'): RunCheckpoint {
  const interrupted = interruptedToolResult(locale)
  const next: RunCheckpoint = {
    ...checkpoint,
    status: 'interrupted',
    pendingTool: checkpoint.pendingTool ? { ...checkpoint.pendingTool } : null,
    toolCalls: checkpoint.toolCalls.map((call) => ({ ...call })),
    working: checkpoint.working.map((message) => ({ ...message, toolCalls: message.toolCalls ? [...message.toolCalls] : undefined })),
    background: checkpoint.background.map((job) => ({ ...job, stopped: true })),
    attempts: (checkpoint.attempts ?? []).map((item) => ({ ...item })),
    waiting: checkpoint.waiting ? { ...checkpoint.waiting } : null,
    progress: [...(checkpoint.progress ?? [])],
    queue: { held: checkpoint.queue?.held === true, items: [...(checkpoint.queue?.items ?? [])] },
    updatedAt: Date.now()
  }
  const pending = next.pendingTool
  if (pending) {
    const existing = next.toolCalls.find((call) => call.id === pending.id)
    if (existing) {
      existing.status = 'error'
      existing.result = interrupted
    } else {
      next.toolCalls.push({
        id: pending.id,
        name: pending.name,
        args: pending.args,
        status: 'error',
        result: interrupted
      })
    }
    const hasResult = next.working.some((message) => message.role === 'tool' && message.toolCallId === pending.id)
    if (!hasResult) {
      const last = next.working[next.working.length - 1]
      if (!last || last.role !== 'assistant' || !last.toolCalls?.some((call) => call.id === pending.id)) {
        next.working.push({
          role: 'assistant',
          content: next.assistantContent,
          toolCalls: [{ id: pending.id, type: 'function', function: { name: pending.name, arguments: pending.args } }]
        })
      }
      next.working.push({ role: 'tool', content: interrupted, toolCallId: pending.id })
    }
    next.pendingTool = null
  }
  for (const call of next.toolCalls) {
    if (call.status === 'pending' || call.status === 'running') {
      call.status = 'error'
      call.result = interrupted
      const hasResult = next.working.some((message) => message.role === 'tool' && message.toolCallId === call.id)
      if (!hasResult) next.working.push({ role: 'tool', content: interrupted, toolCallId: call.id })
    }
  }
  return next
}

export function resumePrompt(checkpoint: RunCheckpoint, locale: string = 'fa'): string {
  const code = normalizeLocale(locale)
  const interrupted = interruptedToolResult(code)
  const cut = checkpoint.toolCalls.filter((call) => call.result === interrupted || call.result === INTERRUPTED_TOOL_RESULT)
  const lines =
    code === 'fa'
      ? [
          'برنامه رزا بسته یا دوباره اجرا شد و کار قبلی نیمه‌تمام ماند.',
          'از همان تاریخچه ادامه بده. سقف مرحله وجود ندارد.',
          'اگر ابزاری وسط اجرا قطع شده، اول وضعیت را دوباره بررسی کن. فرمان اثرگذار را کورکورانه تکرار نکن.'
        ]
      : [
          'Rosa closed or restarted and the previous task was left unfinished.',
          'Continue from the same history. There is no step cap.',
          'If a tool was cut off, check the current state first. Do not blindly repeat a command that changes things.'
        ]
  if (checkpoint.phase === 'model' || checkpoint.phase === 'final') {
    lines.push(
      code === 'fa'
        ? 'پاسخ مدل قبل از تمام شدن قطع شد. متن ناقص را کامل کن یا از وضعیت فعلی ادامه بده.'
        : 'The model reply was cut off before it finished. Complete the partial text or continue from the current state.'
    )
  }
  for (const call of cut) {
    lines.push(
      code === 'fa'
        ? `ابزار ${call.name} با شناسه ${call.id} قطع شد. نتیجه‌اش این است: ${interrupted}`
        : `Tool ${call.name} with id ${call.id} was cut off. Its result is: ${interrupted}`
    )
  }
  const stopped = checkpoint.background.filter((job) => job.stopped !== false)
  if (stopped.length) {
    lines.push(
      code === 'fa'
        ? 'فرایندهای پس‌زمینه با بسته شدن رزا متوقف شدند. در صورت نیاز دوباره اجرایشان کن:'
        : 'Background processes stopped when Rosa closed. Start them again if needed:'
    )
    for (const job of stopped) lines.push(`- ${job.command} (${code === 'fa' ? 'پوشه' : 'folder'} ${job.cwd})`)
  }
  if (checkpoint.goal.trim()) {
    lines.push(code === 'fa' ? `هدف این نوبت: ${checkpoint.goal.trim().slice(0, 400)}` : `Goal of this turn: ${checkpoint.goal.trim().slice(0, 400)}`)
  }
  return lines.join('\n')
}

/** Keep each user message once, and keep the partial assistant turn. */
export function applyRecoveryToMessages(messages: ChatMessage[], checkpoint: RunCheckpoint, locale: string = 'fa'): ChatMessage[] {
  const next = [...messages]
  for (const user of checkpoint.userMessages) {
    if (user.role !== 'user') continue
    if (!next.some((message) => message.id === user.id)) next.push(user)
  }
  const assistant: ChatMessage = {
    id: checkpoint.assistantId,
    role: 'assistant',
    content: checkpoint.assistantContent,
    createdAt: Date.now(),
    model: checkpoint.modelId,
    reasoning: checkpoint.assistantReasoning || undefined,
    toolCalls: checkpoint.toolCalls.length ? checkpoint.toolCalls : undefined,
    resume: true,
    notice: normalizeLocale(locale) === 'fa' ? 'کار قبلی نیمه‌تمام ماند' : translate(normalizeLocale(locale), 'agent.resumeNotice')
  }
  const index = next.findIndex((message) => message.id === checkpoint.assistantId)
  if (index >= 0) next[index] = { ...next[index], ...assistant, createdAt: next[index]!.createdAt }
  else next.push(assistant)
  return next
}

export function userMessagesUnique(messages: ChatMessage[]): boolean {
  const ids = messages.filter((message) => message.role === 'user').map((message) => message.id)
  return new Set(ids).size === ids.length
}
