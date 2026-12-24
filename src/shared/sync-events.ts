/** Peer sync activity shown to the user. The default language stays Persian. */
import { translate } from './i18n'
import { normalizeLocale } from './locale'

export type SyncEventKind = 'discovered' | 'connected' | 'disconnected' | 'sync-started' | 'sync-finished' | 'item' | 'error'
export type SyncApplyResult = 'added' | 'updated' | 'skipped' | 'conflict'
export type SyncItemKind = 'skill' | 'tool' | 'memory' | 'memory-md' | 'user-md'

export interface SyncEventItem {
  id: string
  kind: SyncItemKind
  title: string
  direction: 'sent' | 'received'
  result: SyncApplyResult
  logId?: string
  undone?: boolean
}

export interface SyncCounts {
  skills: number
  tools: number
  memory: number
}

export interface SyncEvent {
  id: string
  at: number
  kind: SyncEventKind
  peerId: string
  peerName: string
  host?: string
  text: string
  syncId?: string
  item?: SyncEventItem
  received?: SyncCounts
  sent?: SyncCounts
}

export const SYNC_EVENT_CAP = 500

const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹'

export function faCount(value: number): string {
  return String(value).replace(/\d/g, (digit) => FA_DIGITS[Number(digit)] ?? digit)
}

export function emptyCounts(): SyncCounts {
  return { skills: 0, tools: 0, memory: 0 }
}

export function addCount(counts: SyncCounts, kind: string): void {
  if (kind === 'skill') counts.skills += 1
  else if (kind === 'tool') counts.tools += 1
  else counts.memory += 1
}

export function itemTitle(id: string): string {
  const parts = id.split('/').filter(Boolean)
  return parts[parts.length - 1] || id
}

function countDigits(value: number, locale: string): string {
  return normalizeLocale(locale) === 'fa' ? faCount(value) : String(value)
}

export function kindLabel(kind: string, locale: string = 'fa'): string {
  const code = normalizeLocale(locale)
  if (kind === 'skill') return translate(code, 'sync.kind.skill')
  if (kind === 'tool') return translate(code, 'sync.kind.tool')
  return translate(code, 'sync.kind.memory')
}

export function resultLabel(result: SyncApplyResult, locale: string = 'fa'): string {
  const code = normalizeLocale(locale)
  if (result === 'added') return translate(code, 'sync.result.added')
  if (result === 'updated') return translate(code, 'sync.result.updated')
  if (result === 'skipped') return translate(code, 'sync.result.skipped')
  return translate(code, 'sync.result.conflict')
}

function countPhrase(counts: SyncCounts, locale: string): string {
  const code = normalizeLocale(locale)
  const parts: string[] = []
  if (counts.skills) parts.push(translate(code, 'sync.countSkills', { count: countDigits(counts.skills, code) }))
  if (counts.tools) parts.push(translate(code, 'sync.countTools', { count: countDigits(counts.tools, code) }))
  if (counts.memory) parts.push(translate(code, 'sync.countMemory', { count: countDigits(counts.memory, code) }))
  if (parts.length === 0) return ''
  if (parts.length === 1) return parts[0]!
  const joined = parts.slice(0, -1).join(translate(code, 'sync.countSep'))
  return translate(code, 'sync.countJoin', { left: joined, right: parts[parts.length - 1]! })
}

export function discoveredText(name: string, locale: string = 'fa'): string {
  return translate(normalizeLocale(locale), 'sync.discovered', { name })
}

export function connectedText(name: string, locale: string = 'fa'): string {
  return translate(normalizeLocale(locale), 'sync.connected', { name })
}

export function disconnectedText(name: string, locale: string = 'fa'): string {
  return translate(normalizeLocale(locale), 'sync.disconnected', { name })
}

export function syncStartedText(name: string, locale: string = 'fa'): string {
  return translate(normalizeLocale(locale), 'sync.started', { name })
}

export function syncFinishedText(name: string, received: SyncCounts, sent: SyncCounts, locale: string = 'fa'): string {
  const code = normalizeLocale(locale)
  const got = countPhrase(received, code)
  const gave = countPhrase(sent, code)
  if (got && gave) return translate(code, 'sync.finishedBoth', { name, got, gave })
  if (got) return translate(code, 'sync.finishedGot', { name, counts: got })
  if (gave) return translate(code, 'sync.finishedGave', { name, counts: gave })
  return translate(code, 'sync.finishedNone', { name })
}

export function itemEventText(name: string, item: SyncEventItem, locale: string = 'fa'): string {
  const code = normalizeLocale(locale)
  const kind = kindLabel(item.kind, code)
  if (item.direction === 'sent') return translate(code, 'sync.itemSent', { kind, title: item.title, name })
  return translate(code, 'sync.itemReceived', { kind, title: item.title, name, result: resultLabel(item.result, code) })
}

export function syncErrorText(name: string, detail: string, locale: string = 'fa'): string {
  return translate(normalizeLocale(locale), 'sync.failed', { name, detail })
}

export function peerOriginChip(kind: string, peerName: string, locale: string = 'fa'): string {
  return translate(normalizeLocale(locale), 'sync.origin', { kind: kindLabel(kind, locale), name: peerName })
}

export function capSyncEvents(events: SyncEvent[], cap = SYNC_EVENT_CAP): SyncEvent[] {
  return events.slice(-cap)
}

export function shouldToastSyncEvent(kind: SyncEventKind): boolean {
  return kind === 'connected' || kind === 'disconnected' || kind === 'sync-finished'
}

export function readableSyncError(detail: string, locale: string = 'fa'): string {
  const code = normalizeLocale(locale)
  const text = detail.trim()
  if (!text) return translate(code, 'sync.err.unknown')
  if (/not paired/i.test(text)) return translate(code, 'sync.err.notPaired')
  if (/pairing code rejected|pairing failed/i.test(text)) return translate(code, 'sync.err.pairing')
  if (/timed out|timeout|etimedout|aborted/i.test(text)) return translate(code, 'sync.err.timeout')
  if (/econnrefused|fetch failed|enotfound|ehostunreach|enetunreach/i.test(text)) return translate(code, 'sync.err.unreachable')
  if (/401|paired peer required/i.test(text)) return translate(code, 'sync.err.auth')
  if (/403/i.test(text)) return translate(code, 'sync.err.forbidden')
  return text
}

export interface SyncTimelineGroup {
  id: string
  kind: 'event' | 'sync'
  peerId: string
  peerName: string
  host?: string
  at: number
  text: string
  items: SyncEvent[]
}

/** Newest first. Each sync collects the items recorded under the same sync id. */
export function groupSyncTimeline(events: SyncEvent[]): SyncTimelineGroup[] {
  const groups: SyncTimelineGroup[] = []
  const open = new Map<string, SyncTimelineGroup>()
  for (const event of events) {
    if (event.kind === 'item' && event.syncId) {
      const group = open.get(event.syncId)
      if (group) {
        group.items.push(event)
        continue
      }
    }
    if (event.kind === 'sync-started' && event.syncId) {
      const group: SyncTimelineGroup = {
        id: event.syncId,
        kind: 'sync',
        peerId: event.peerId,
        peerName: event.peerName,
        host: event.host,
        at: event.at,
        text: event.text,
        items: []
      }
      open.set(event.syncId, group)
      groups.push(group)
      continue
    }
    if (event.kind === 'sync-finished' && event.syncId) {
      const group = open.get(event.syncId)
      if (group) {
        group.at = event.at
        group.text = event.text
        group.host = event.host || group.host
        open.delete(event.syncId)
        continue
      }
    }
    if (event.kind === 'item' && event.item) {
      groups.push({
        id: event.id,
        kind: 'sync',
        peerId: event.peerId,
        peerName: event.peerName,
        host: event.host,
        at: event.at,
        text: event.text,
        items: [event]
      })
      continue
    }
    groups.push({
      id: event.id,
      kind: 'event',
      peerId: event.peerId,
      peerName: event.peerName,
      host: event.host,
      at: event.at,
      text: event.text,
      items: []
    })
  }
  return groups.reverse()
}
