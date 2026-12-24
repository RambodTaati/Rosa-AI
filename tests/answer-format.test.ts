import { describe, expect, it } from 'vitest'
import { closeOpenMarkdown, codeLanguageLabel, isolateLatinRuns, prefersRtl, prepareAnswer, splitThinking } from '../src/shared/answer-format'

describe('assistant answer rendering', () => {
  it('pulls a closed think block out of the visible answer', () => {
    const split = splitThinking('<think>\nباید جدول بکشم.\n</think>\n\n## برنامه\n\nمتن')
    expect(split.thinking).toBe('باید جدول بکشم.')
    expect(split.answer.startsWith('## برنامه')).toBe(true)
    expect(split.thinkingOpen).toBe(false)
    expect(split.answer).not.toContain('<think>')
  })

  it('keeps an unfinished think block open while tokens stream', () => {
    const split = splitThinking('<think>\nهنوز فکر می‌کنم')
    expect(split.thinkingOpen).toBe(true)
    expect(split.thinking).toContain('هنوز فکر می‌کنم')
    expect(split.answer).toBe('')
  })

  it('closes an unfinished code fence so the rest of the stream stays readable', () => {
    expect(closeOpenMarkdown('قبل\n```python\nprint(1)')).toBe('قبل\n```python\nprint(1)\n```')
    expect(closeOpenMarkdown('```js\nok\n```')).toBe('```js\nok\n```')
  })

  it('prepares a streaming answer without leaving the think tag in the body', () => {
    const prepared = prepareAnswer('<think>plan</think>\n\n## عنوان\n```py\nx', true)
    expect(prepared.thinking).toBe('plan')
    expect(prepared.answer).toContain('## عنوان')
    expect(prepared.answer.endsWith('```')).toBe(true)
  })

  it('marks Persian prose as right-to-left and labels code languages', () => {
    expect(prefersRtl('این پاسخ فارسی است و English دارد')).toBe(true)
    expect(prefersRtl('English first ثم فارسی')).toBe(false)
    expect(codeLanguageLabel('python')).toBe('Python')
    expect(isolateLatinRuns('توضیح. The user asked.')).toContain('\u2066The user asked.\u2069')
  })
})
