/** Rules for one model turn: reasoning stays separate from the answer, and an empty reply is never silent. */
import { translate } from './i18n'
import { LOCALE_ENGLISH_NAME, normalizeLocale, type Locale } from './locale'

export interface OpenAiDelta {
  text: string
  reasoning: string
  finishReason: string
}

export function readOpenAiDelta(choice: {
  finish_reason?: string | null
  delta?: { content?: unknown; reasoning_content?: unknown; reasoning?: unknown }
  message?: { content?: unknown; reasoning_content?: unknown; reasoning?: unknown }
} | null | undefined): OpenAiDelta {
  const delta = choice?.delta ?? {}
  const message = choice?.message ?? {}
  return {
    text: firstText(delta.content, message.content),
    reasoning: firstText(delta.reasoning_content, delta.reasoning, message.reasoning_content, message.reasoning),
    finishReason: typeof choice?.finish_reason === 'string' ? choice.finish_reason : ''
  }
}

/** Non-stream chat completion body, including reasoning kept off the answer. */
export function readOpenAiCompletion(json: {
  choices?: {
    finish_reason?: string | null
    message?: { content?: unknown; reasoning_content?: unknown; reasoning?: unknown }
    delta?: { content?: unknown; reasoning_content?: unknown; reasoning?: unknown }
  }[]
  usage?: { prompt_tokens?: number; completion_tokens?: number }
} | null | undefined): OpenAiDelta & { promptTokens: number; completionTokens: number } {
  const parsed = readOpenAiDelta(json?.choices?.[0])
  return {
    ...parsed,
    promptTokens: json?.usage?.prompt_tokens ?? 0,
    completionTokens: json?.usage?.completion_tokens ?? 0
  }
}

function firstText(...values: unknown[]): string {
  for (const value of values) {
    const text = textOf(value)
    if (text) return text
  }
  return ''
}

function textOf(value: unknown): string {
  if (typeof value === 'string') return value
  if (value && typeof value === 'object' && 'content' in value && typeof (value as { content?: unknown }).content === 'string') {
    return (value as { content: string }).content
  }
  return ''
}

/** A finished turn with no answer needs one tools-off request, especially after tool use or a reasoning-only reply. */
export function needsFinalFollowUp(input: { content: string; reasoning: string; toolCalls: number; hitIterationLimit: boolean }): boolean {
  if (input.content.trim()) return false
  return true
}

/**
 * Ask for a final answer unless the user stopped.
 * An empty last turn after tools, or an empty saved reply, always needs that turn.
 * A real answer that already streamed is left alone.
 */
export function needsFinalAnswerTurn(input: {
  stoppedByUser: boolean
  content: string
  lastTurnText: string
  toolCalls: number
}): boolean {
  if (input.stoppedByUser) return false
  if (!input.content.trim() || !input.lastTurnText.trim()) return true
  if (input.toolCalls > 0 && !input.lastTurnText.trim()) return true
  return false
}

/**
 * After tools, a learning pass may run. If an answer was already streamed,
 * that pass must not be written into the visible reply.
 */
export function learningPassStreamsAnswer(existingAnswer: string): boolean {
  return !existingAnswer.trim()
}

/** Keep the first finished answer. A later rewrite of the same turn is dropped. */
export function keepFirstAnswer(existingAnswer: string, incoming: string): string {
  if (existingAnswer.trim()) return existingAnswer
  return incoming
}

export function emptyReplyError(locale: Locale | string): string {
  return translate(normalizeLocale(locale), 'agent.emptyReply')
}

/** Choose the text that must be saved. Reasoning is used only when the follow-up is also empty. */
export function settleAssistantReply(input: {
  content: string
  reasoning: string
  followUpContent?: string
  locale: Locale | string
}): { content: string; error?: string } {
  const content = input.content.trim()
  if (content) return { content: input.content }
  const follow = input.followUpContent?.trim() ?? ''
  if (follow) return { content: input.followUpContent ?? follow }
  const reasoning = input.reasoning.trim()
  if (reasoning) return { content: reasoning }
  const error = emptyReplyError(input.locale)
  return { content: error, error }
}

export function finalAnswerPrompt(locale: Locale | string): string {
  const code = normalizeLocale(locale)
  if (code === 'fa') {
    return 'اکنون پاسخ نهایی را فقط به فارسی و بر اساس نتیجه ابزارها بنویس. حتی اگر نتیجه ابزار انگلیسی بود، جواب را انگلیسی نکن. هیچ ابزاری را صدا نزن.'
  }
  const name = LOCALE_ENGLISH_NAME[code]
  return `Write the final answer now in ${name}, using the tool results. Even if a tool result is in another language, write the answer in ${name}. Do not call any tool.`
}

export interface FinalAnswerFollowUp {
  content: string
  reasoning: string
}

/**
 * If the turn has no answer, ask once more with tools off.
 * Reasoning is shown only when that follow-up is also empty.
 */
export async function guaranteeFinalAnswer(input: {
  content: string
  reasoning: string
  toolCalls: number
  hitIterationLimit: boolean
  locale: Locale | string
  followUp: () => Promise<FinalAnswerFollowUp>
}): Promise<{ content: string; reasoning: string; error?: string; followedUp: boolean }> {
  let content = input.content
  let reasoning = input.reasoning
  let followedUp = false
  if (!content.trim() || needsFinalFollowUp({ content, reasoning, toolCalls: input.toolCalls, hitIterationLimit: input.hitIterationLimit })) {
    followedUp = true
    const next = await input.followUp()
    if (next.reasoning) reasoning += next.reasoning
    if (next.content.trim()) content = next.content
  }
  const settled = settleAssistantReply({ content, reasoning, locale: input.locale })
  return { content: settled.content, reasoning, error: settled.error, followedUp }
}
