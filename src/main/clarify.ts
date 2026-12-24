/** Pause a tool call until the user answers an inline question. */
import { randomUUID } from 'node:crypto'
import type { ClarifyRequest } from '../shared/types'
import { pushEvent } from './events'

interface Pending {
  resolve: (answer: string) => void
  timer: NodeJS.Timeout | null
}

const pending = new Map<string, Pending>()

export function requestClarify(
  question: string,
  choices: string[],
  opts?: { timeoutMs?: number; signal?: AbortSignal }
): Promise<string> {
  const id = randomUUID()
  const request: ClarifyRequest = { id, question, choices }
  return new Promise((resolve) => {
    const finish = (answer: string): void => {
      const item = pending.get(id)
      if (!item) return
      if (item.timer) clearTimeout(item.timer)
      pending.delete(id)
      resolve(answer)
    }
    const timeoutMs = opts?.timeoutMs
    const timer =
      timeoutMs === 0
        ? null
        : setTimeout(() => finish(''), timeoutMs ?? 300_000)
    pending.set(id, { resolve: finish, timer })
    const onAbort = (): void => finish('')
    if (opts?.signal) {
      if (opts.signal.aborted) {
        finish('')
        return
      }
      opts.signal.addEventListener('abort', onAbort, { once: true })
    }
    pushEvent('clarify', request)
  })
}

export function respondClarify(id: string, answer: string): void {
  const item = pending.get(id)
  if (!item) return
  item.resolve(answer)
}

/** Stop must release a question that is waiting for the user. */
export function cancelClarifies(): void {
  for (const item of [...pending.values()]) item.resolve('')
}
