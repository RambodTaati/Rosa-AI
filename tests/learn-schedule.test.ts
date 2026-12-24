import { describe, expect, it } from 'vitest'
import { continuousLearningDefault, decideLearning } from '../src/shared/learn-schedule'

describe('self-learning scheduler', () => {
  const base = {
    enabled: true,
    chatting: false,
    gpuBusy: false,
    lastRunAt: 0,
    now: 1_000_000,
    diskBytes: 10
  }

  it('runs only when learning is on, idle, and under the disk cap', () => {
    expect(decideLearning(base)).toEqual({ run: true, reason: 'ready' })
    expect(decideLearning({ ...base, enabled: false }).reason).toBe('off')
    expect(decideLearning({ ...base, chatting: true }).reason).toBe('chatting')
    expect(decideLearning({ ...base, gpuBusy: true }).reason).toBe('gpu')
    expect(decideLearning({ ...base, diskBytes: 200 * 1024 * 1024 }).reason).toBe('disk')
    expect(decideLearning({ ...base, lastRunAt: base.now - 1000 }).reason).toBe('wait')
  })

  it('leaves continuous learning off until the user turns it on', () => {
    expect(continuousLearningDefault()).toBe(false)
    expect(continuousLearningDefault('office-pc')).toBe(false)
  })
})
