/** In-app approval gate for dangerous tool calls. The renderer answers via IPC. */
import { randomUUID } from 'node:crypto'
import type { ApprovalRequest } from '../shared/types'
import { pushEvent } from './events'

interface Pending {
  request: ApprovalRequest
  resolve: (allow: boolean) => void
  timer: NodeJS.Timeout
}

const pending = new Map<string, Pending>()

export function requestApproval(name: string, args: string, dangerous: boolean): Promise<boolean> {
  const id = randomUUID()
  const request: ApprovalRequest = { id, name, args, dangerous }
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pending.delete(id)
      resolve(false)
    }, 120_000)
    pending.set(id, { request, resolve, timer })
    pushEvent('approval', request)
  })
}

export function respondApproval(id: string, allow: boolean): void {
  const item = pending.get(id)
  if (!item) return
  clearTimeout(item.timer)
  pending.delete(id)
  item.resolve(allow)
}
