/** Push helpers for main -> renderer events (rosa:event:<channel>). */
import { BrowserWindow } from 'electron'
import type { ApprovalRequest, ChatStreamEvent, EngineStatus, LogLine } from '../shared/types'

export type PushChannel = 'chat' | 'engine' | 'log' | 'approval' | 'clarify' | 'todo' | 'sync'

export function pushEvent(
  channel: PushChannel,
  payload: ChatStreamEvent | EngineStatus | LogLine | ApprovalRequest | unknown
): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(`rosa:event:${channel}`, payload)
  }
}
