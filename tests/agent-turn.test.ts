import { describe, expect, it } from 'vitest'
import {
  emptyReplyError,
  guaranteeFinalAnswer,
  keepFirstAnswer,
  learningPassStreamsAnswer,
  needsFinalAnswerTurn,
  needsFinalFollowUp,
  readOpenAiCompletion,
  readOpenAiDelta,
  settleAssistantReply
} from '../src/shared/agent-turn'
import { toOpenAiMessages } from '../src/shared/wire-messages'

describe('reasoning capture', () => {
  it('reads reasoning_content and reasoning without mixing them into the answer', () => {
    const fromContent = readOpenAiDelta({
      delta: { reasoning_content: 'باید پوشه را فهرست کنم.', content: '' }
    })
    expect(fromContent.reasoning).toBe('باید پوشه را فهرست کنم.')
    expect(fromContent.text).toBe('')

    const fromReasoning = readOpenAiDelta({
      delta: { reasoning: 'plan the answer' }
    })
    expect(fromReasoning.reasoning).toBe('plan the answer')
    expect(fromReasoning.text).toBe('')

    const nonStream = readOpenAiCompletion({
      choices: [{ finish_reason: 'stop', message: { content: '', reasoning_content: 'only thoughts' } }],
      usage: { prompt_tokens: 12, completion_tokens: 57 }
    })
    expect(nonStream.text).toBe('')
    expect(nonStream.reasoning).toBe('only thoughts')
    expect(nonStream.finishReason).toBe('stop')
    expect(nonStream.completionTokens).toBe(57)
  })

  it('does not send stored reasoning back to the model', () => {
    const wired = toOpenAiMessages([{ role: 'assistant', content: 'پوشه خالی است.' }])
    expect(wired[0]).toEqual({ role: 'assistant', content: 'پوشه خالی است.' })
    expect(JSON.stringify(wired)).not.toContain('reasoning')
  })
})

describe('final answer', () => {
  it('asks once with tools off after a reasoning-only turn and keeps the follow-up answer', async () => {
    let calls = 0
    const result = await guaranteeFinalAnswer({
      content: '',
      reasoning: 'فایل‌ها را دیدم.',
      toolCalls: 2,
      hitIterationLimit: false,
      locale: 'fa',
      followUp: async () => {
        calls += 1
        return { content: 'پوشه دو فایل دارد.', reasoning: '' }
      }
    })
    expect(calls).toBe(1)
    expect(result.followedUp).toBe(true)
    expect(result.content).toBe('پوشه دو فایل دارد.')
    expect(result.reasoning).toBe('فایل‌ها را دیدم.')
    expect(result.error).toBeUndefined()
  })

  it('shows reasoning when the tools-off follow-up is also empty', async () => {
    const result = await guaranteeFinalAnswer({
      content: '',
      reasoning: 'نتیجه ابزار: دو فایل.',
      toolCalls: 1,
      hitIterationLimit: true,
      locale: 'fa',
      followUp: async () => ({ content: '', reasoning: '' })
    })
    expect(result.content).toBe('نتیجه ابزار: دو فایل.')
    expect(result.error).toBeUndefined()
  })

  it('turns an empty follow-up after tool use into a visible Persian error', async () => {
    const result = await guaranteeFinalAnswer({
      content: '',
      reasoning: '',
      toolCalls: 3,
      hitIterationLimit: false,
      locale: 'fa',
      followUp: async () => ({ content: '', reasoning: '' })
    })
    expect(result.followedUp).toBe(true)
    expect(result.content).toBe('پاسخ مدل خالی ماند. دوباره تلاش کنید.')
    expect(result.error).toBe(result.content)
  })

  it('asks for a final answer when the reply is empty, even with no tool calls', async () => {
    let calls = 0
    const result = await guaranteeFinalAnswer({
      content: '',
      reasoning: '',
      toolCalls: 0,
      hitIterationLimit: false,
      locale: 'fa',
      followUp: async () => {
        calls += 1
        return { content: 'پوشه خالی است.', reasoning: '' }
      }
    })
    expect(needsFinalFollowUp({ content: '', reasoning: '', toolCalls: 0, hitIterationLimit: false })).toBe(true)
    expect(calls).toBe(1)
    expect(result.followedUp).toBe(true)
    expect(result.content).toBe('پوشه خالی است.')
    expect(settleAssistantReply({ content: '  ', reasoning: '', locale: 'fa' }).error).toBe(emptyReplyError('fa'))
  })

  it('asks for a final Persian answer when the last turn after tools has no text', async () => {
    expect(
      needsFinalAnswerTurn({
        stoppedByUser: false,
        content: '',
        lastTurnText: '',
        toolCalls: 2
      })
    ).toBe(true)
    expect(
      needsFinalAnswerTurn({
        stoppedByUser: false,
        content: 'دریافت شد.',
        lastTurnText: '',
        toolCalls: 2
      })
    ).toBe(true)
    expect(
      needsFinalAnswerTurn({
        stoppedByUser: true,
        content: '',
        lastTurnText: '',
        toolCalls: 2
      })
    ).toBe(false)
    expect(
      needsFinalAnswerTurn({
        stoppedByUser: false,
        content: 'پوشه دو فایل دارد.',
        lastTurnText: 'پوشه دو فایل دارد.',
        toolCalls: 2
      })
    ).toBe(false)

    let calls = 0
    const result = await guaranteeFinalAnswer({
      content: '',
      reasoning: '',
      toolCalls: 2,
      hitIterationLimit: false,
      locale: 'fa',
      followUp: async () => {
        calls += 1
        return { content: 'اتصال برقرار شد.', reasoning: '' }
      }
    })
    expect(calls).toBe(1)
    expect(result.content).toBe('اتصال برقرار شد.')
    const chat = await import('node:fs').then((fs) => fs.readFileSync(new URL('../src/main/chat.ts', import.meta.url), 'utf8'))
    expect(chat).toContain('needsFinalAnswerTurn')
    expect(chat).toContain('finalAnswerPrompt')
    expect(chat).toContain('lastTurnText')
  })

  it('does not ask for another answer or append one after the reply was already streamed', async () => {
    const streamed = 'پوشه دو فایل دارد. می‌خواهی مورد دیگری را هم بررسی کنم؟'
    expect(needsFinalFollowUp({ content: streamed, reasoning: 'فهرست را دیدم.', toolCalls: 2, hitIterationLimit: false })).toBe(false)
    expect(learningPassStreamsAnswer(streamed)).toBe(false)
    expect(learningPassStreamsAnswer('')).toBe(true)
    expect(keepFirstAnswer(streamed, 'پوشه دو فایل دارد. می‌خواهید مورد دیگری را هم بررسی کنید؟')).toBe(streamed)

    let calls = 0
    const result = await guaranteeFinalAnswer({
      content: streamed,
      reasoning: 'فهرست را دیدم.',
      toolCalls: 2,
      hitIterationLimit: false,
      locale: 'fa',
      followUp: async () => {
        calls += 1
        return { content: 'پوشه دو فایل دارد. می‌خواهید مورد دیگری را هم بررسی کنید؟', reasoning: '' }
      }
    })
    expect(calls).toBe(0)
    expect(result.followedUp).toBe(false)
    expect(result.content).toBe(streamed)
    expect(result.content).not.toContain('می‌خواهید')
  })
})
