/** Agent-loop rules: no step cap. The loop ends on a real final answer or when the user stops. */
import { translate } from './i18n'
import { normalizeLocale, type Locale } from './locale'

export const MAX_PROMISE_NUDGES = 2
export const REPEAT_FAILURE_LIMIT = 3

export type LoopEnd = 'natural' | 'abort' | 'error'

export function openTodoCount(items: { done?: boolean }[]): number {
  return items.filter((item) => item.done !== true).length
}

/** A short reply that only promises later work, such as «صبر کن تا اتصال را تست کنم». */
export function isPromiseOnly(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed || trimmed.length > 280) return false
  return /صبر کن|صبر کنید|الان انجام|در حال انجام|اجازه بده|بگذارید|می‌روم|میروم|\bwait\b|let me |i(?:'|’)ll |i will |one moment|hold on|give me a (?:sec|moment)/i.test(
    trimmed
  )
}

export function isRealFinalAnswer(text: string): boolean {
  return Boolean(text.trim()) && !isPromiseOnly(text)
}

/** Keep going while tasks are open and the last steps made progress. There is no step cap. */
export function shouldContinueForOpenTodos(input: { openTodos: number; progressed: boolean }): boolean {
  return input.openTodos > 0 && input.progressed
}

export function shouldNudgePromise(input: {
  text: string
  finishReason: string
  toolCalls: number
  openTodos: number
  nudges: number
}): boolean {
  if (input.nudges >= MAX_PROMISE_NUDGES) return false
  if (input.toolCalls > 0 || input.openTodos <= 0) return false
  if (input.finishReason && input.finishReason !== 'stop') return false
  return isPromiseOnly(input.text)
}

export function promiseNudgePrompt(locale: Locale | string = 'fa'): string {
  const code = normalizeLocale(locale)
  if (code === 'fa') {
    return 'کارهای باز مانده و پاسخ آخر فقط قول ادامه داد. قدم بعدی را همین حالا با ابزار انجام بده. دوباره روی قول توقف نکن.'
  }
  return 'Open tasks remain and the last reply only promised to continue. Do the next step now with a tool. Do not stop on another promise.'
}

/** Abnormal ends always get one tools-off summary. A natural stop with a real answer does not. */
export function needsSummaryFollowUp(end: LoopEnd, answer: string): boolean {
  if (end === 'natural' && isRealFinalAnswer(answer)) return false
  return true
}

export function summaryPrompt(locale: Locale | string, reason: LoopEnd): string {
  const code = normalizeLocale(locale)
  if (code === 'fa') {
    return `کار پیش از پاسخ تمام‌شده متوقف شد (${reason}). هیچ ابزاری را صدا نزن. خلاصه کن چه کارهایی انجام و چه چیزهایی پیدا شد، چه چیزی شکست خورد، و قدم بعدی چیست.`
  }
  return `The task stopped before a finished answer (${reason}). Do not call tools. Summarize what was done and found, what failed, and what comes next.`
}

export function resumeNotice(locale: Locale | string): string {
  return translate(normalizeLocale(locale), 'agent.resumeNotice')
}

export function toolFailed(result: string): boolean {
  if (/^error\b/i.test(result.trim())) return true
  if (result.includes('command was echoed') || result.includes('به‌جای اجرا دوباره چاپ کرد')) return true
  const match = result.match(/\[exit (-?\d+)\]\s*$/)
  return Boolean(match && match[1] !== '0')
}

export function failureSignature(tool: string, args: string, result: string): { command: string; error: string } {
  const error = result.replace(/\s+/g, ' ').trim().slice(0, 240)
  return { command: `${tool}\n${args}`, error: `${tool}\n${error}` }
}

export function repeatedFailureNotice(count: number, locale: Locale | string = 'fa'): string | null {
  if (count < REPEAT_FAILURE_LIMIT) return null
  const code = normalizeLocale(locale)
  if (code === 'fa') {
    return 'همین فرمان ناموفق ۳ بار تکرار شد. روش را عوض کن. همان ابزار را با همان آرگومان دوباره اجرا نکن. در ویندوز اگر نقل‌قول یا متغیر $ هست از run_powershell استفاده کن.'
  }
  return 'This same command failed 3 times. Change the approach. Do not run the same tool with the same arguments again. On Windows, if quotes or a $ variable are involved, use run_powershell.'
}

export function localAbortSummary(
  calls: { name: string; ok: boolean; summary: string }[],
  locale: Locale | string,
  reason: 'abort' | 'error' = 'abort'
): string {
  const code = normalizeLocale(locale)
  const done = calls.filter((call) => call.ok).map((call) => call.name)
  const failed = calls.filter((call) => !call.ok).map((call) => `${call.name} (${call.summary})`)
  const head = translate(code, reason === 'error' ? 'agent.abortError' : 'agent.abortStopped')
  const sep = translate(code, 'agent.listSep')
  const none = translate(code, 'agent.none')
  return translate(code, 'agent.abortSummary', {
    head,
    done: done.join(sep) || none,
    failed: failed.join(sep) || none
  })
}
