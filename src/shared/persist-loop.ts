/** Persistence rules: a failure is a step. The run ends only on verified success or Stop. */

import { toolFailed } from './agent-loop'

export const NO_PROGRESS_LIMIT = 3
export const ENGINE_RESTART_AFTER = 3

export type TodoStatus = 'active' | 'waiting' | 'done'

export interface AttemptRecord {
  key: string
  tool: string
  args: string
  failures: number
  lastError: string
  blocked: boolean
}

export interface WaitingState {
  need: string
  asked: boolean
  answer?: string
}

export interface PersistState {
  attempts: AttemptRecord[]
  waiting: WaitingState | null
  verified: boolean
  verificationAsked: boolean
  progress: string[]
  failuresOvercome: number
  lessonSaved: boolean
  providerRetries: number
}

export function emptyPersistState(): PersistState {
  return {
    attempts: [],
    waiting: null,
    verified: false,
    verificationAsked: false,
    progress: [],
    failuresOvercome: 0,
    lessonSaved: false,
    providerRetries: 0
  }
}

export function normalizeArgs(args: string): string {
  const trimmed = args.trim()
  try {
    return JSON.stringify(JSON.parse(trimmed))
  } catch {
    return trimmed.replace(/\s+/g, ' ')
  }
}

export function approachKey(tool: string, args: string): string {
  return `${tool}\n${normalizeArgs(args)}`
}

export function findAttempt(ledger: AttemptRecord[], tool: string, args: string): AttemptRecord | undefined {
  const key = approachKey(tool, args)
  return ledger.find((item) => item.key === key)
}

/** The same failing command or approach is not executed again. */
export function isBlockedApproach(ledger: AttemptRecord[], tool: string, args: string): boolean {
  const found = findAttempt(ledger, tool, args)
  return Boolean(found && found.failures > 0)
}

export function blockedApproachResult(tool: string, args: string): string {
  return `error: این فرمان قبلاً شکست خورده و دوباره اجرا نمی‌شود (${tool} ${normalizeArgs(args).slice(0, 180)}). روش دیگری انتخاب کن.`
}

export function recordFailure(ledger: AttemptRecord[], tool: string, args: string, error: string): AttemptRecord[] {
  const key = approachKey(tool, args)
  const next = ledger.map((item) => ({ ...item }))
  const found = next.find((item) => item.key === key)
  const message = error.replace(/\s+/g, ' ').trim().slice(0, 240)
  if (found) {
    found.failures += 1
    found.lastError = message
    found.blocked = true
    return next
  }
  next.push({ key, tool, args: normalizeArgs(args), failures: 1, lastError: message, blocked: true })
  return next
}

export function failureCount(ledger: AttemptRecord[]): number {
  return ledger.reduce((sum, item) => sum + item.failures, 0)
}

const ESCALATIONS = [
  'ابزار دیگری را امتحان کن.',
  'راهنما یا ‎--help را بخوان و همان را اعمال کن.',
  'گزارش‌ها و محیط را بررسی کن.',
  'کار را به قدم‌های کوچک‌تر بشکن.',
  'اگر فایل بزرگ است، آن را تکه‌تکه بنویس.',
  'کتابخانه یا روش دیگری را امتحان کن.',
  'اگر جست‌وجوی وب در دسترس است، همان را انجام بده.',
  'اگر ابزار مناسب نیست، ابزار یا مهارت تازه بساز و آزمایش کن.'
]

export function escalationAdvice(failures: number): string {
  if (failures <= 0) return ESCALATIONS[0]!
  return ESCALATIONS[Math.min(failures - 1, ESCALATIONS.length - 1)]!
}

/** Short Persian reflection after a failed step. */
export function reflectionPrompt(input: { tool: string; error: string; failures: number }): string {
  const why = input.error.replace(/\s+/g, ' ').trim().slice(0, 220) || 'نتیجه نامعتبر بود'
  return [
    `این قدم شکست خورد و پایان کار نیست. ابزار ${input.tool}: ${why}`,
    'چرا شکست خورد؟ قدم بعدی چه فرقی با این روش دارد؟',
    'همان فرمان یا همان روش را دوباره اجرا نکن.',
    escalationAdvice(input.failures)
  ].join(' ')
}

export function strategySwitchPrompt(): string {
  return 'چند قدم پشت سر هم همان وضعیت ماند و پیشرفتی نبود. راهبرد را عوض کن: ابزار دیگر، راهنما، گزارش، قدم کوچک‌تر، یا روش جایگزین. توقف نکن و همان کار قبلی را تکرار نکن.'
}

export function progressFingerprint(parts: string[]): string {
  return parts.map((part) => part.replace(/\s+/g, ' ').trim()).join('|').slice(0, 400)
}

export function noteProgress(history: string[], fingerprint: string, limit = NO_PROGRESS_LIMIT): { history: string[]; stalled: boolean } {
  const next = [...history, fingerprint].slice(-limit)
  const stalled = next.length >= limit && next.every((item) => item === next[0])
  return { history: stalled ? [] : next, stalled }
}

export function isRetryableProviderError(message: string): boolean {
  const text = message.toLowerCase()
  return (
    text.includes('timeout') ||
    text.includes('timed out') ||
    text.includes('etimedout') ||
    text.includes('econnrefused') ||
    text.includes('fetch failed') ||
    text.includes('network') ||
    text.includes('empty reply') ||
    text.includes('empty body') ||
    text.includes('socket') ||
    text.includes('econnreset') ||
    (!text.includes('abort') && text.includes('provider error'))
  )
}

export function isEmptyModelTurn(content: string, reasoning: string, toolCalls: number): boolean {
  return toolCalls === 0 && !content.trim() && !reasoning.trim()
}

/** Backoff grows, then stays at 8 seconds. The retry count itself has no cap. */
export function providerBackoffMs(attempt: number): number {
  const step = Math.max(1, attempt)
  return Math.min(8000, 250 * 2 ** Math.min(step - 1, 5))
}

export function shouldRestartLocalEngine(attempt: number, localEngine: boolean): boolean {
  return localEngine && attempt > 0 && attempt % ENGINE_RESTART_AFTER === 0
}

const USER_ONLY =
  /password|passphrase|رمز عبور|گذرواژه|uac|administrator|admin approval|تأیید مدیر|تایید مدیر|sudo password|physical|دکمه فیزیکی|usb را وصل|کابل را وصل|فقط شما می‌توانید|فقط تو می‌توانی|user must|need you to|منتظر شما/i

export function userOnlyNeed(text: string): string | null {
  const trimmed = text.replace(/\s+/g, ' ').trim()
  if (!trimmed || !USER_ONLY.test(trimmed)) return null
  return trimmed.slice(0, 280)
}

export function waitingQuestion(need: string): string {
  return `برای ادامه این کار به شما نیاز دارم: ${need}`
}

export function independentWorkPrompt(need: string): string {
  return `ادامه این بخش فقط با پاسخ کاربر ممکن است: ${need}. وضعیت «منتظر شما» است. اگر کار دیگری به این پاسخ وابسته نیست، همان را همین حالا انجام بده. این کار را ناموفق اعلام نکن.`
}

export function verificationPrompt(): string {
  return 'پیش از تمام‌شدن، نتیجه را بررسی کن: آزمون را اجرا کن، وجود فایل را چک کن، یا وضعیت را دوباره بخوان. فقط موفقیت تأییدشده پایان کار است. اگر بررسی شکست خورد، روش دیگری پیدا کن و ادامه بده.'
}

export function looksLikeVerification(tool: string, args: string): boolean {
  const text = `${tool} ${args}`.toLowerCase()
  return /test|verify|status|exists|stat|check|--help|list|read_file|run_shell|run_powershell/.test(text)
}

export function verificationPassed(tool: string, args: string, result: string): boolean {
  if (toolFailed(result)) return false
  return looksLikeVerification(tool, args) || /\[exit 0\]\s*$/.test(result) || /وجود دارد|passed|ok\b|ready/i.test(result)
}

export function lessonFromRecovery(input: { failed: AttemptRecord[]; tool: string; args: string }): string {
  const failed = input.failed
    .slice(-4)
    .map((item) => `${item.tool} ${item.args}`.slice(0, 80))
    .join('؛ ')
  return `روش موفق بعد از شکست: ${input.tool} ${normalizeArgs(input.args).slice(0, 120)}. روش‌های قبلی جواب نداد: ${failed || 'نامشخص'}. دفعه بعد اول همین روش موفق را امتحان کن.`
}

export function todoStatus(item: { done?: boolean; status?: string }): TodoStatus {
  if (item.done === true || item.status === 'done') return 'done'
  if (item.status === 'waiting') return 'waiting'
  return 'active'
}

export function visibleTodos<T extends { done?: boolean; status?: string }>(items: T[]): T[] {
  return items.filter((item) => todoStatus(item) !== 'done')
}

export function doneTodos<T extends { done?: boolean; status?: string }>(items: T[]): T[] {
  return items.filter((item) => todoStatus(item) === 'done')
}

export interface SimToolCall {
  name: string
  args: string
}

export interface SimTurn {
  content?: string
  reasoning?: string
  calls?: SimToolCall[]
  error?: string
}

export interface SimResult {
  outcome: 'success' | 'stopped'
  state: PersistState
  executed: string[]
  blocked: string[]
  reflections: string[]
  asked: string[]
  sawWaiting: boolean
  providerRetries: number
  engineRestarts: number
  verifications: number
  lesson: string | null
  answer: string
}

/**
 * Reference loop used by tests. The chat loop follows the same rules:
 * failures continue, identical approaches are blocked, provider errors retry,
 * and only a verified success or Stop ends the run.
 */
export async function simulatePersistRun(input: {
  nextTurn: (state: PersistState) => Promise<SimTurn>
  runTool: (name: string, args: string) => Promise<string>
  askUser?: (question: string) => Promise<string>
  sleep?: (ms: number) => Promise<void>
  restartEngine?: () => Promise<void>
  localEngine?: boolean
  signal?: AbortSignal
  needsVerification?: boolean
}): Promise<SimResult> {
  const state = emptyPersistState()
  const executed: string[] = []
  const blocked: string[] = []
  const reflections: string[] = []
  const asked: string[] = []
  let sawWaiting = false
  let engineRestarts = 0
  let verifications = 0
  let lesson: string | null = null
  let answer = ''
  let usedTools = false
  let independentNudged = false
  let askedOnce = false
  let providerRetries = 0
  const sleep = input.sleep ?? (async () => undefined)

  while (!input.signal?.aborted) {
    let turn: SimTurn
    try {
      turn = await input.nextTurn(state)
      if (turn.error) throw new Error(turn.error)
      if (isEmptyModelTurn(turn.content ?? '', turn.reasoning ?? '', turn.calls?.length ?? 0)) {
        throw new Error('empty reply')
      }
      state.providerRetries = 0
    } catch (err) {
      if (input.signal?.aborted) break
      const message = err instanceof Error ? err.message : String(err)
      if (!isRetryableProviderError(message) && message !== 'empty reply') throw err
      state.providerRetries += 1
      providerRetries += 1
      await sleep(providerBackoffMs(state.providerRetries))
      if (input.signal?.aborted) break
      if (shouldRestartLocalEngine(state.providerRetries, input.localEngine === true)) {
        engineRestarts += 1
        await input.restartEngine?.()
      }
      continue
    }

    const calls = turn.calls ?? []
    if (calls.length) {
      usedTools = true
      let failedThisTurn = false
      for (const call of calls) {
        if (input.signal?.aborted) break
        const key = approachKey(call.name, call.args)
        if (isBlockedApproach(state.attempts, call.name, call.args)) {
          blocked.push(key)
          failedThisTurn = true
          const result = blockedApproachResult(call.name, call.args)
          state.attempts = recordFailure(state.attempts, call.name, call.args, result)
          const prompt = reflectionPrompt({ tool: call.name, error: result, failures: failureCount(state.attempts) })
          reflections.push(prompt)
          continue
        }
        const result = await input.runTool(call.name, call.args)
        executed.push(key)
        if (toolFailed(result)) {
          failedThisTurn = true
          state.verified = false
          state.attempts = recordFailure(state.attempts, call.name, call.args, result)
          reflections.push(reflectionPrompt({ tool: call.name, error: result, failures: failureCount(state.attempts) }))
          const need = userOnlyNeed(result)
          if (need) {
            state.waiting = { need, asked: false }
            sawWaiting = true
          }
        } else if (state.verificationAsked && verificationPassed(call.name, call.args, result)) {
          state.verified = true
          verifications += 1
        } else if (state.attempts.some((item) => item.failures > 0) && !state.lessonSaved) {
          state.failuresOvercome += 1
          state.lessonSaved = true
          lesson = lessonFromRecovery({ failed: state.attempts, tool: call.name, args: call.args })
        }
      }
      const fingerprint = progressFingerprint([
        calls.map((call) => approachKey(call.name, call.args)).join(','),
        failedThisTurn ? 'fail' : 'ok',
        String(state.attempts.length)
      ])
      const progress = noteProgress(state.progress, fingerprint)
      state.progress = progress.history
      if (progress.stalled) reflections.push(strategySwitchPrompt())
      if (state.waiting && !state.waiting.asked && !askedOnce) {
        if (!independentNudged) {
          independentNudged = true
          reflections.push(independentWorkPrompt(state.waiting.need))
          continue
        }
        const question = waitingQuestion(state.waiting.need)
        asked.push(question)
        askedOnce = true
        state.waiting.asked = true
        const reply = (await input.askUser?.(question)) ?? ''
        state.waiting = null
        answer = reply
      } else if (state.waiting && askedOnce) {
        state.waiting = null
      }
      continue
    }

    const text = (turn.content ?? '').trim()
    const need = userOnlyNeed(text)
    if (need && !askedOnce) {
      state.waiting = { need, asked: false }
      sawWaiting = true
      if (!independentNudged) {
        independentNudged = true
        reflections.push(independentWorkPrompt(need))
        continue
      }
      const question = waitingQuestion(need)
      asked.push(question)
      askedOnce = true
      answer = (await input.askUser?.(question)) ?? ''
      state.waiting = null
      continue
    }

    const mustVerify = input.needsVerification !== false && usedTools && !state.verified
    if (mustVerify) {
      state.verificationAsked = true
      verifications += 1
      reflections.push(verificationPrompt())
      continue
    }

    answer = text
    return {
      outcome: 'success',
      state,
      executed,
      blocked,
      reflections,
      asked,
      sawWaiting,
      providerRetries,
      engineRestarts,
      verifications,
      lesson,
      answer
    }
  }

  return {
    outcome: 'stopped',
    state,
    executed,
    blocked,
    reflections,
    asked,
    sawWaiting,
    providerRetries,
    engineRestarts,
    verifications,
    lesson,
    answer
  }
}
