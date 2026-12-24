/** When continuous self-learning may run. */

export const LEARN_INTERVAL_MS = 5 * 60 * 1000
export const LEARN_DISK_CAP_BYTES = 200 * 1024 * 1024

export interface LearnGate {
  enabled: boolean
  chatting: boolean
  gpuBusy: boolean
  lastRunAt: number
  now: number
  diskBytes: number
  diskCapBytes?: number
  intervalMs?: number
}

export interface LearnDecision {
  run: boolean
  reason: 'off' | 'chatting' | 'gpu' | 'disk' | 'wait' | 'ready'
}

export function decideLearning(input: LearnGate): LearnDecision {
  if (!input.enabled) return { run: false, reason: 'off' }
  if (input.chatting) return { run: false, reason: 'chatting' }
  if (input.gpuBusy) return { run: false, reason: 'gpu' }
  const cap = input.diskCapBytes ?? LEARN_DISK_CAP_BYTES
  if (input.diskBytes >= cap) return { run: false, reason: 'disk' }
  const interval = input.intervalMs ?? LEARN_INTERVAL_MS
  if (input.lastRunAt > 0 && input.now - input.lastRunAt < interval) return { run: false, reason: 'wait' }
  return { run: true, reason: 'ready' }
}

/** Continuous learning stays off until the user turns it on. */
export function continuousLearningDefault(_hostname = ''): boolean {
  return false
}
