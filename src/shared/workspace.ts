/** Workspace helpers that do not touch the filesystem. */

export const DEFAULT_WORKSPACE_ID = 'general'
export const DEFAULT_WORKSPACE_NAME = 'عمومی'

/** Workspace stored on a chat that has not been saved yet. */
export function workspaceIdForNewChat(pendingWorkspaceId: string | null | undefined): string {
  const id = typeof pendingWorkspaceId === 'string' ? pendingWorkspaceId.trim() : ''
  return id || DEFAULT_WORKSPACE_ID
}

export function shortFolderPath(folder: string): string {
  const parts = folder.replace(/\\/g, '/').split('/').filter(Boolean)
  if (parts.length <= 2) return folder
  const sep = folder.includes('\\') && !folder.includes('/') ? '\\' : '/'
  return `…${sep}${parts.slice(-2).join(sep)}`
}
