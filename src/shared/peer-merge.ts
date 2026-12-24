/** Merge rules for skills, tools, and memory received from another Rosa. */

export type SyncKind = 'skill' | 'tool' | 'memory' | 'memory-md' | 'user-md'

export interface SyncItem {
  id: string
  kind: SyncKind
  updatedAt: number
  quality: number
  body: string
  origin?: string
}

export type MergeAction = 'take-remote' | 'keep-local' | 'keep-both'

export interface MergeDecision {
  action: MergeAction
  winner?: SyncItem
  keptLocal?: SyncItem
  keptRemote?: SyncItem
}

export function itemQuality(body: string, extra = 0): number {
  const text = body.trim()
  if (!text) return 0
  return Math.min(100, Math.round(text.length / 40) + extra)
}

/**
 * Newer and higher-quality versions win.
 * When the two sides disagree and neither is clearly better, both are kept.
 * A missing local item is taken. Nothing here deletes the other side.
 */
export function mergeSyncItem(local: SyncItem | undefined, remote: SyncItem): MergeDecision {
  if (!local) return { action: 'take-remote', winner: remote }
  if (local.body === remote.body) {
    const winner = remote.updatedAt > local.updatedAt || remote.quality > local.quality ? remote : local
    return { action: winner === remote ? 'take-remote' : 'keep-local', winner }
  }
  const remoteNewer = remote.updatedAt > local.updatedAt
  const localNewer = local.updatedAt > remote.updatedAt
  const remoteBetter = remote.quality > local.quality
  const localBetter = local.quality > remote.quality
  if (remoteNewer && remoteBetter) return { action: 'take-remote', winner: remote }
  if (localNewer && localBetter) return { action: 'keep-local', winner: local }
  if (remoteNewer && !localBetter && remote.quality >= local.quality) return { action: 'take-remote', winner: remote }
  if (localNewer && !remoteBetter && local.quality >= remote.quality) return { action: 'keep-local', winner: local }
  return { action: 'keep-both', keptLocal: local, keptRemote: remote }
}

export function bothCopyId(id: string, origin: string): string {
  const tag = origin.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 12) || 'peer'
  return `${id}--from-${tag}`
}
