/**
 * Peer sync between Rosas on the LAN.
 * Discovery is UDP broadcast. Pairing stores a shared secret in data/peers.json.
 * Every sync request is HMAC-authenticated. Chats are never exchanged.
 */
import { createSocket, type Socket } from 'node:dgram'
import { promises as fs } from 'node:fs'
import * as http from 'node:http'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  newDeviceId,
  newPairingCode,
  newPeerSecret,
  normalizePeerHost,
  PAIRING_TTL_MS,
  parsePeerAddress,
  PEER_DISCOVERY_PORT,
  PEER_HTTP_PORT,
  pairingCodeValid,
  signPeerRequest,
  verifyPeerRequest
} from '../shared/peer-auth'
import { bothCopyId, itemQuality, mergeSyncItem, type SyncItem } from '../shared/peer-merge'
import { validatePeerSkill, validatePeerTool } from '../shared/peer-validate'
import type { CustomTool, MemoryEntry } from '../shared/types'
import { writeFileAtomic } from '../shared/atomic-write'
import { isUnusablePeerAddress, listLanCandidates, preferredLanAddress, type LanCandidate } from '../shared/lan-address'
import {
  addCount,
  connectedText,
  disconnectedText,
  discoveredText,
  emptyCounts,
  itemEventText,
  itemTitle,
  peerOriginChip,
  readableSyncError,
  syncErrorText,
  syncFinishedText,
  syncStartedText,
  type SyncApplyResult,
  type SyncCounts,
  type SyncEvent,
  type SyncEventItem,
  type SyncItemKind
} from '../shared/sync-events'
import { firewallCommandForThisApp, windowsInboundBlocked } from './firewall'
import { loadSyncEvents, newSyncEventId, recordSyncEvent, saveSyncEvents } from './sync-events'
import { readLocaleFromRoot } from './store'
import { translate } from '../shared/i18n'

export interface PairedPeer {
  id: string
  name: string
  host: string
  port: number
  secret: string
  pairedAt: number
  lastSyncAt: number
  lastDetail: string
  lastError?: string
}

export interface DiscoveredPeer {
  id: string
  name: string
  host: string
  port: number
  seenAt: number
}

export interface SyncLogItem {
  id: string
  kind: SyncItem['kind']
  title: string
  direction: 'received' | 'sent'
  peerId: string
  at: number
  undone?: boolean
  result?: SyncApplyResult
}

export interface SyncLogEntry {
  id: string
  peerId: string
  peerName: string
  at: number
  ok: boolean
  detail: string
  backup?: string
  items: SyncLogItem[]
}

interface PeerFile {
  deviceId: string
  deviceName: string
  pairingCode: string
  pairingExpiresAt: number
  peers: PairedPeer[]
}

interface OriginFile {
  items: Record<string, string>
}

let server: http.Server | null = null
let discovery: Socket | null = null
let syncTimer: NodeJS.Timeout | null = null
let dataRoot = ''
let httpPort = PEER_HTTP_PORT
const discovered = new Map<string, DiscoveredPeer>()
const online = new Map<string, boolean>()
const lastDiscoveryEvent = new Map<string, number>()
const inboundSync = new Map<string, { syncId: string; peer: PairedPeer; sent: SyncEventItem[]; received: SyncEventItem[]; timer?: NodeJS.Timeout }>()

function recordedPeerHost(claimed: string, remote: string): string {
  const host = normalizePeerHost(claimed || remote)
  if (!isUnusablePeerAddress(host)) return host
  const fallback = normalizePeerHost(remote)
  return isUnusablePeerAddress(fallback) ? host : fallback
}

function peersPath(root: string): string {
  return path.join(root, 'peers.json')
}

function logPath(root: string): string {
  return path.join(root, 'sync-log.json')
}

function originPath(root: string): string {
  return path.join(root, 'sync-origin.json')
}

function seenPath(root: string): string {
  return path.join(root, 'sync-origin-seen.json')
}

function displayTitle(item: SyncItem): string {
  if (item.kind === 'skill') {
    const name = item.body.match(/^name:\s*(.+)$/m)?.[1]?.trim()
    return name || itemTitle(item.id)
  }
  if (item.kind === 'tool') {
    try {
      const tool = JSON.parse(item.body) as { name?: string }
      return tool.name || item.id
    } catch {
      return item.id
    }
  }
  if (item.kind === 'memory') {
    try {
      const entry = JSON.parse(item.body) as { key?: string; content?: string }
      return (entry.key || entry.content || item.id).slice(0, 48)
    } catch {
      return item.id
    }
  }
  return item.id
}

async function emitSync(
  root: string,
  partial: Omit<SyncEvent, 'id' | 'at'> & { at?: number }
): Promise<SyncEvent> {
  return recordSyncEvent(root, {
    id: newSyncEventId(),
    at: partial.at ?? Date.now(),
    kind: partial.kind,
    peerId: partial.peerId,
    peerName: partial.peerName,
    host: partial.host,
    text: partial.text,
    syncId: partial.syncId,
    item: partial.item,
    received: partial.received,
    sent: partial.sent
  })
}

async function noteConnected(root: string, peer: { id: string; name: string; host?: string }): Promise<void> {
  if (online.get(peer.id) === true) return
  online.set(peer.id, true)
  await emitSync(root, {
    kind: 'connected',
    peerId: peer.id,
    peerName: peer.name,
    host: peer.host,
    text: connectedText(peer.name, await readLocaleFromRoot(root))
  })
}

async function noteDisconnected(root: string, peer: { id: string; name: string; host?: string }): Promise<void> {
  if (online.get(peer.id) === false) return
  online.set(peer.id, false)
  await emitSync(root, {
    kind: 'disconnected',
    peerId: peer.id,
    peerName: peer.name,
    host: peer.host,
    text: disconnectedText(peer.name, await readLocaleFromRoot(root))
  })
}

function countsOf(items: { kind: string; result?: SyncApplyResult; direction?: string }[], direction: 'sent' | 'received'): SyncCounts {
  const counts = emptyCounts()
  for (const item of items) {
    if (item.direction && item.direction !== direction) continue
    if (direction === 'received' && item.result === 'skipped') continue
    addCount(counts, item.kind)
  }
  return counts
}

async function recordItemEvent(
  root: string,
  peer: { id: string; name: string; host?: string },
  syncId: string,
  item: SyncEventItem
): Promise<void> {
  await emitSync(root, {
    kind: 'item',
    peerId: peer.id,
    peerName: peer.name,
    host: peer.host,
    syncId,
    item,
    text: itemEventText(peer.name, item, await readLocaleFromRoot(root))
  })
}

async function noteDiscovery(root: string, peer: DiscoveredPeer): Promise<void> {
  const file = await loadPeers(root)
  if (peer.id === file.deviceId) return
  const previous = lastDiscoveryEvent.get(peer.id) ?? 0
  if (Date.now() - previous < 60_000) return
  lastDiscoveryEvent.set(peer.id, Date.now())
  await emitSync(root, {
    kind: 'discovered',
    peerId: peer.id,
    peerName: peer.name,
    host: peer.host,
    text: discoveredText(peer.name, await readLocaleFromRoot(root))
  })
  const paired = file.peers.find((item) => item.id === peer.id)
  if (!paired) return
  try {
    const res = await fetch(`http://${peer.host}:${peer.port}/rosa-peer/hello`, { signal: AbortSignal.timeout(4000) })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    paired.host = peer.host
    paired.port = peer.port
    paired.name = peer.name || paired.name
    await savePeers(root, file)
    await noteConnected(root, { id: paired.id, name: paired.name, host: paired.host })
  } catch {
    await noteDisconnected(root, { id: paired.id, name: paired.name, host: peer.host })
  }
}

async function finishSyncEvent(
  root: string,
  peer: { id: string; name: string; host?: string },
  syncId: string,
  received: SyncEventItem[],
  sent: SyncEventItem[]
): Promise<string> {
  const got = countsOf(received, 'received')
  const gave = countsOf(sent, 'sent')
  const text = syncFinishedText(peer.name, got, gave, await readLocaleFromRoot(root))
  await emitSync(root, {
    kind: 'sync-finished',
    peerId: peer.id,
    peerName: peer.name,
    host: peer.host,
    syncId,
    received: got,
    sent: gave,
    text
  })
  return text
}

async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8')) as T
  } catch {
    return fallback
  }
}

async function writeJson(file: string, value: unknown): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true })
  await writeFileAtomic(file, JSON.stringify(value, null, 2))
}

async function loadPeers(root: string): Promise<PeerFile> {
  const file = await readJson<Partial<PeerFile>>(peersPath(root), {})
  const next: PeerFile = {
    deviceId: file.deviceId || newDeviceId(),
    deviceName: file.deviceName || os.hostname() || 'Rosa',
    pairingCode: file.pairingCode || '',
    pairingExpiresAt: file.pairingExpiresAt || 0,
    peers: Array.isArray(file.peers) ? file.peers : []
  }
  if (!file.deviceId) await writeJson(peersPath(root), next)
  return next
}

async function savePeers(root: string, file: PeerFile): Promise<void> {
  await writeJson(peersPath(root), file)
}

async function loadLog(root: string): Promise<SyncLogEntry[]> {
  const file = await readJson<{ entries?: SyncLogEntry[] }>(logPath(root), { entries: [] })
  return Array.isArray(file.entries) ? file.entries : []
}

async function saveLog(root: string, entries: SyncLogEntry[]): Promise<void> {
  await writeJson(logPath(root), { entries: entries.slice(0, 200) })
}

async function loadOrigins(root: string): Promise<OriginFile> {
  const file = await readJson<OriginFile>(originPath(root), { items: {} })
  return { items: file.items && typeof file.items === 'object' ? file.items : {} }
}

async function walkSkills(root: string): Promise<SyncItem[]> {
  const base = path.join(root, 'skills')
  const out: SyncItem[] = []
  async function walk(dir: string, parts: string[]): Promise<void> {
    let entries
    try {
      entries = await fs.readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    const skillFile = path.join(dir, 'SKILL.md')
    if (parts.length >= 2) {
      try {
        const body = await fs.readFile(skillFile, 'utf8')
        const st = await fs.stat(skillFile)
        out.push({ id: parts.join('/'), kind: 'skill', updatedAt: st.mtimeMs, quality: itemQuality(body, 10), body })
        return
      } catch {
        /* nested category */
      }
    }
    for (const entry of entries) {
      if (entry.isDirectory() && !entry.name.startsWith('.')) await walk(path.join(dir, entry.name), [...parts, entry.name])
    }
  }
  await walk(base, [])
  return out
}

async function collectItems(root: string): Promise<SyncItem[]> {
  const items = await walkSkills(root)
  const tools = await readJson<CustomTool[]>(path.join(root, 'custom-tools.json'), [])
  for (const tool of Array.isArray(tools) ? tools : []) {
    const body = JSON.stringify(tool)
    items.push({ id: tool.id || tool.name, kind: 'tool', updatedAt: tool.updatedAt || 0, quality: itemQuality(body, 8), body })
  }
  const memory = await readJson<{ entries?: MemoryEntry[] }>(path.join(root, 'memory.json'), { entries: [] })
  for (const entry of memory.entries ?? []) {
    items.push({
      id: entry.id,
      kind: 'memory',
      updatedAt: entry.updatedAt || entry.createdAt || 0,
      quality: itemQuality(entry.content, entry.kind === 'fact' ? 6 : 2),
      body: JSON.stringify(entry)
    })
  }
  for (const [kind, name] of [
    ['memory-md', 'MEMORY.md'],
    ['user-md', 'USER.md']
  ] as const) {
    try {
      const body = await fs.readFile(path.join(root, name), 'utf8')
      const st = await fs.stat(path.join(root, name))
      items.push({ id: name, kind, updatedAt: st.mtimeMs, quality: itemQuality(body, 4), body })
    } catch {
      /* optional */
    }
  }
  const origins = await loadOrigins(root)
  return items.map((item) => ({ ...item, origin: origins.items[`${item.kind}:${item.id}`] }))
}

async function backupKnowledge(root: string): Promise<string> {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const dest = path.join(root, 'backups', `sync-${stamp}`)
  await fs.mkdir(dest, { recursive: true })
  for (const name of ['skills', 'custom-tools.json', 'memory.json', 'MEMORY.md', 'USER.md', 'sync-origin.json']) {
    const from = path.join(root, name)
    try {
      await fs.cp(from, path.join(dest, name), { recursive: true })
    } catch {
      /* missing files are fine */
    }
  }
  return dest
}

async function writeSkill(root: string, id: string, markdown: string): Promise<void> {
  const checked = validatePeerSkill(id, markdown)
  const file = path.join(root, 'skills', ...checked.id.split('/'), 'SKILL.md')
  await fs.mkdir(path.dirname(file), { recursive: true })
  await writeFileAtomic(file, checked.markdown)
}

interface ApplyOutcome {
  result: SyncApplyResult
  log: SyncLogItem | null
  item: SyncEventItem
}

async function applyRemoteItem(root: string, item: SyncItem, peerId: string, logId?: string): Promise<ApplyOutcome> {
  const localItems = await collectItems(root)
  const local = localItems.find((entry) => entry.kind === item.kind && entry.id === item.id)
  const decision = mergeSyncItem(local, item)
  const origins = await loadOrigins(root)
  const title = displayTitle(item)
  const writeOne = async (target: SyncItem, id = target.id): Promise<void> => {
    if (target.kind === 'skill') await writeSkill(root, id, target.body)
    else if (target.kind === 'tool') {
      const tool = validatePeerTool(JSON.parse(target.body))
      const list = await readJson<CustomTool[]>(path.join(root, 'custom-tools.json'), [])
      const next = { ...tool, id }
      const idx = list.findIndex((entry) => entry.id === id || entry.name === next.name)
      if (idx >= 0) list[idx] = next
      else list.push(next)
      await writeJson(path.join(root, 'custom-tools.json'), list)
    } else if (target.kind === 'memory') {
      const entry = JSON.parse(target.body) as MemoryEntry
      if (!entry?.id || !entry.content) throw new Error('Memory entry is incomplete')
      const store = await readJson<{ entries: MemoryEntry[]; userProfile?: unknown }>(path.join(root, 'memory.json'), { entries: [] })
      const entries = Array.isArray(store.entries) ? store.entries : []
      const saved = { ...entry, id }
      const idx = entries.findIndex((row) => row.id === id)
      if (idx >= 0) entries[idx] = saved
      else entries.push(saved)
      await writeJson(path.join(root, 'memory.json'), { ...store, entries })
    } else if (target.kind === 'memory-md' || target.kind === 'user-md') {
      await writeFileAtomic(path.join(root, target.id), target.body)
    }
    origins.items[`${target.kind}:${id}`] = peerId
  }

  if (decision.action === 'keep-local') {
    return {
      result: 'skipped',
      log: null,
      item: { id: item.id, kind: item.kind, title, direction: 'received', result: 'skipped', logId }
    }
  }
  if (decision.action === 'take-remote') {
    await writeOne(item)
    await writeJson(originPath(root), origins)
    const result: SyncApplyResult = local ? 'updated' : 'added'
    const log: SyncLogItem = { id: item.id, kind: item.kind, title, direction: 'received', peerId, at: Date.now(), result }
    return { result, log, item: { id: item.id, kind: item.kind, title, direction: 'received', result, logId } }
  }
  const copyId = bothCopyId(item.id, peerId)
  await writeOne(item, copyId)
  await writeJson(originPath(root), origins)
  const log: SyncLogItem = { id: copyId, kind: item.kind, title, direction: 'received', peerId, at: Date.now(), result: 'conflict' }
  return {
    result: 'conflict',
    log,
    item: { id: copyId, kind: item.kind, title, direction: 'received', result: 'conflict', logId }
  }
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)))
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
}

async function authorize(root: string, req: http.IncomingMessage, body: string): Promise<PairedPeer | null> {
  const file = await loadPeers(root)
  const peerId = String(req.headers['x-rosa-peer'] ?? '')
  const peer = file.peers.find((item) => item.id === peerId)
  if (!peer) return null
  const ok = verifyPeerRequest({
    secret: peer.secret,
    method: req.method || 'GET',
    path: req.url || '/',
    timestamp: String(req.headers['x-rosa-time'] ?? ''),
    body,
    signature: String(req.headers['x-rosa-mac'] ?? '')
  })
  return ok ? peer : null
}

async function beginInboundSync(root: string, peer: PairedPeer): Promise<{ syncId: string; peer: PairedPeer; sent: SyncEventItem[]; received: SyncEventItem[]; timer?: NodeJS.Timeout }> {
  const existing = inboundSync.get(peer.id)
  if (existing) {
    if (existing.timer) clearTimeout(existing.timer)
    existing.peer = peer
    return existing
  }
  const syncId = newSyncEventId()
  const created = { syncId, peer, sent: [] as SyncEventItem[], received: [] as SyncEventItem[] }
  inboundSync.set(peer.id, created)
  await emitSync(root, {
    kind: 'sync-started',
    peerId: peer.id,
    peerName: peer.name,
    host: peer.host,
    syncId,
    text: syncStartedText(peer.name, await readLocaleFromRoot(root))
  })
  return created
}

async function finishInboundSync(root: string, peerId: string): Promise<string> {
  const current = inboundSync.get(peerId)
  if (!current) return ''
  if (current.timer) clearTimeout(current.timer)
  inboundSync.delete(peerId)
  return finishSyncEvent(root, current.peer, current.syncId, current.received, current.sent)
}

async function handlePeerRequest(root: string, port: number, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const url = req.url || '/'
  const body = req.method === 'POST' ? await readBody(req) : ''
  if (req.method === 'GET' && url === '/rosa-peer/hello') {
    const file = await loadPeers(root)
    sendJson(res, 200, { deviceId: file.deviceId, name: file.deviceName, port })
    return
  }
  if (req.method === 'POST' && url === '/rosa-peer/pair') {
    const file = await loadPeers(root)
    const payload = JSON.parse(body || '{}') as { code?: string; deviceId?: string; name?: string; port?: number; host?: string }
    if (!pairingCodeValid(file.pairingCode, String(payload.code ?? ''), file.pairingExpiresAt)) {
      sendJson(res, 403, { error: 'pairing code rejected' })
      return
    }
    const secret = newPeerSecret()
    const peer: PairedPeer = {
      id: String(payload.deviceId || newDeviceId()),
      name: String(payload.name || 'Rosa'),
      host: recordedPeerHost(String(payload.host || ''), req.socket.remoteAddress || ''),
      port: Number(payload.port) || PEER_HTTP_PORT,
      secret,
      pairedAt: Date.now(),
      lastSyncAt: 0,
      lastDetail: ''
    }
    file.peers = file.peers.filter((item) => item.id !== peer.id)
    file.peers.push(peer)
    file.pairingCode = ''
    file.pairingExpiresAt = 0
    await savePeers(root, file)
    await noteConnected(root, peer)
    sendJson(res, 200, { secret, deviceId: file.deviceId, name: file.deviceName, port })
    return
  }
  const peer = await authorize(root, req, body)
  if (!peer) {
    sendJson(res, 401, { error: 'paired peer required' })
    return
  }
  if (req.method === 'GET' && url === '/rosa-peer/manifest') {
    await noteConnected(root, peer)
    const items = await collectItems(root)
    sendJson(res, 200, { items: items.map(({ body: _body, ...rest }) => rest) })
    return
  }
  if (req.method === 'POST' && url === '/rosa-peer/pull') {
    await noteConnected(root, peer)
    const payload = JSON.parse(body || '{}') as { ids?: { kind: SyncItem['kind']; id: string }[] }
    const items = await collectItems(root)
    const wanted = new Set((payload.ids ?? []).map((item) => `${item.kind}:${item.id}`))
    const pulled = items.filter((item) => wanted.has(`${item.kind}:${item.id}`))
    const inbound = await beginInboundSync(root, peer)
    for (const item of pulled) {
      const eventItem: SyncEventItem = {
        id: item.id,
        kind: item.kind,
        title: displayTitle(item),
        direction: 'sent',
        result: 'added'
      }
      inbound.sent.push(eventItem)
      await recordItemEvent(root, peer, inbound.syncId, eventItem)
    }
    await finishInboundSync(root, peer.id)
    sendJson(res, 200, { items: pulled })
    return
  }
  if (req.method === 'POST' && url === '/rosa-peer/push') {
    await noteConnected(root, peer)
    const payload = JSON.parse(body || '{}') as { items?: SyncItem[] }
    const backup = await backupKnowledge(root)
    const inbound = await beginInboundSync(root, peer)
    const received: SyncLogItem[] = []
    const logId = inbound.syncId
    for (const item of payload.items ?? []) {
      try {
        const saved = await applyRemoteItem(root, item, peer.id, logId)
        saved.item.logId = logId
        inbound.received.push(saved.item)
        await recordItemEvent(root, peer, inbound.syncId, saved.item)
        if (saved.log) received.push(saved.log)
      } catch (err) {
        const detail = readableSyncError(err instanceof Error ? err.message : String(err), await readLocaleFromRoot(root))
        await emitSync(root, {
          kind: 'error',
          peerId: peer.id,
          peerName: peer.name,
          host: peer.host,
          syncId: inbound.syncId,
          text: syncErrorText(peer.name, detail, await readLocaleFromRoot(root))
        })
      }
    }
    const detail = await finishInboundSync(root, peer.id)
    const entries = await loadLog(root)
    entries.unshift({
      id: logId,
      peerId: peer.id,
      peerName: peer.name,
      at: Date.now(),
      ok: true,
      detail: detail || syncFinishedText(peer.name, countsOf(received, 'received'), emptyCounts(), await readLocaleFromRoot(root)),
      backup,
      items: received
    })
    await saveLog(root, entries)
    sendJson(res, 200, { received: received.length })
    return
  }
  sendJson(res, 404, { error: 'not found' })
}

async function peerFetch(peer: PairedPeer, localId: string, method: string, pathname: string, body = ''): Promise<unknown> {
  const timestamp = String(Date.now())
  const mac = signPeerRequest(peer.secret, method, pathname, timestamp, body)
  const host = normalizePeerHost(peer.host)
  const res = await fetch(`http://${host}:${peer.port}${pathname}`, {
    method,
    headers: {
      'content-type': 'application/json',
      'x-rosa-peer': localId,
      'x-rosa-time': timestamp,
      'x-rosa-mac': mac
    },
    body: method === 'POST' ? body : undefined,
    signal: AbortSignal.timeout(15000)
  })
  const json = (await res.json()) as { error?: string }
  if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`)
  return json
}

export async function syncWithPeer(root: string, peerId: string): Promise<SyncLogEntry> {
  const file = await loadPeers(root)
  const peer = file.peers.find((item) => item.id === peerId)
  if (!peer) throw new Error('Peer is not paired')
  const syncId = newSyncEventId()
  try {
    const remoteManifest = (await peerFetch(peer, file.deviceId, 'GET', '/rosa-peer/manifest')) as { items: SyncItem[] }
    await noteConnected(root, peer)
    await emitSync(root, {
      kind: 'sync-started',
      peerId: peer.id,
      peerName: peer.name,
      host: peer.host,
      syncId,
      text: syncStartedText(peer.name, await readLocaleFromRoot(root))
    })
    const localItems = await collectItems(root)
    const pullIds: { kind: SyncItem['kind']; id: string }[] = []
    for (const remote of remoteManifest.items ?? []) {
      const local = localItems.find((item) => item.kind === remote.kind && item.id === remote.id)
      if (!local || remote.updatedAt !== local.updatedAt || remote.quality !== local.quality) {
        pullIds.push({ kind: remote.kind, id: remote.id })
      }
    }
    const pulled = pullIds.length
      ? ((await peerFetch(peer, file.deviceId, 'POST', '/rosa-peer/pull', JSON.stringify({ ids: pullIds }))) as { items: SyncItem[] })
      : { items: [] }
    const backup = await backupKnowledge(root)
    const received: SyncLogItem[] = []
    const receivedEvents: SyncEventItem[] = []
    for (const item of pulled.items ?? []) {
      try {
        const saved = await applyRemoteItem(root, item, peer.id, syncId)
        saved.item.logId = syncId
        receivedEvents.push(saved.item)
        await recordItemEvent(root, peer, syncId, saved.item)
        if (saved.log) received.push(saved.log)
      } catch (err) {
        const detail = readableSyncError(err instanceof Error ? err.message : String(err), await readLocaleFromRoot(root))
        await emitSync(root, {
          kind: 'error',
          peerId: peer.id,
          peerName: peer.name,
          host: peer.host,
          syncId,
          text: syncErrorText(peer.name, detail, await readLocaleFromRoot(root))
        })
      }
    }
    const pushItems: SyncItem[] = []
    const remoteByKey = new Map((remoteManifest.items ?? []).map((item) => [`${item.kind}:${item.id}`, item]))
    for (const local of await collectItems(root)) {
      const remote = remoteByKey.get(`${local.kind}:${local.id}`)
      if (!remote || local.updatedAt > remote.updatedAt || local.quality > remote.quality) pushItems.push(local)
    }
    const sentEvents: SyncEventItem[] = []
    if (pushItems.length) {
      await peerFetch(peer, file.deviceId, 'POST', '/rosa-peer/push', JSON.stringify({ items: pushItems }))
      for (const item of pushItems) {
        const eventItem: SyncEventItem = {
          id: item.id,
          kind: item.kind,
          title: displayTitle(item),
          direction: 'sent',
          result: 'added',
          logId: syncId
        }
        sentEvents.push(eventItem)
        await recordItemEvent(root, peer, syncId, eventItem)
      }
    }
    const detail = await finishSyncEvent(root, peer, syncId, receivedEvents, sentEvents)
    const entry: SyncLogEntry = {
      id: syncId,
      peerId: peer.id,
      peerName: peer.name,
      at: Date.now(),
      ok: true,
      detail,
      backup,
      items: [
        ...received,
        ...pushItems.map((item) => ({
          id: item.id,
          kind: item.kind,
          title: displayTitle(item),
          direction: 'sent' as const,
          peerId: peer.id,
          at: Date.now(),
          result: 'added' as const
        }))
      ]
    }
    const log = await loadLog(root)
    log.unshift(entry)
    await saveLog(root, log)
    peer.lastSyncAt = entry.at
    peer.lastDetail = detail
    peer.lastError = ''
    await savePeers(root, file)
    return entry
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err)
    const detail = readableSyncError(raw, await readLocaleFromRoot(root))
    peer.lastError = raw
    peer.lastDetail = syncErrorText(peer.name, detail, await readLocaleFromRoot(root))
    await savePeers(root, file)
    await noteDisconnected(root, peer)
    await emitSync(root, {
      kind: 'error',
      peerId: peer.id,
      peerName: peer.name,
      host: peer.host,
      syncId,
      text: syncErrorText(peer.name, detail, await readLocaleFromRoot(root))
    })
    throw err
  }
}

export async function showPairingCode(root: string): Promise<{ code: string; expiresAt: number }> {
  const file = await loadPeers(root)
  file.pairingCode = newPairingCode()
  file.pairingExpiresAt = Date.now() + PAIRING_TTL_MS
  await savePeers(root, file)
  return { code: file.pairingCode, expiresAt: file.pairingExpiresAt }
}

export async function pairWithPeer(root: string, address: string, code: string, localPort = httpPort): Promise<PairedPeer> {
  const target = parsePeerAddress(address)
  const file = await loadPeers(root)
  const res = await fetch(`${target.origin}/rosa-peer/pair`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code, deviceId: file.deviceId, name: file.deviceName, port: localPort, host: '' }),
    signal: AbortSignal.timeout(10000)
  })
  const json = (await res.json()) as { secret?: string; deviceId?: string; name?: string; port?: number; error?: string }
  if (!res.ok || !json.secret || !json.deviceId) throw new Error(json.error || 'pairing failed')
  const peer: PairedPeer = {
    id: json.deviceId,
    name: json.name || target.host,
    host: target.host,
    port: json.port || target.port,
    secret: json.secret,
    pairedAt: Date.now(),
    lastSyncAt: 0,
    lastDetail: ''
  }
  file.peers = file.peers.filter((item) => item.id !== peer.id)
  file.peers.push(peer)
  await savePeers(root, file)
  await noteConnected(root, peer)
  try {
    await syncWithPeer(root, peer.id)
  } catch {
    /* the peer is stored; the next reachable sync will retry */
  }
  return peer
}

export function localLanCandidates(): LanCandidate[] {
  const ifaces = Object.entries(os.networkInterfaces()).flatMap(([name, rows]) =>
    (rows ?? []).map((row) => ({ name, address: row.address, family: row.family, internal: row.internal }))
  )
  return listLanCandidates(ifaces)
}

export async function peerStatus(root: string): Promise<{
  deviceId: string
  deviceName: string
  port: number
  address: string
  addresses: LanCandidate[]
  inboundBlocked: boolean
  firewallCommand: string
  pairingCode: string
  pairingExpiresAt: number
  peers: (Omit<PairedPeer, 'secret'> & { online: boolean })[]
  discovered: DiscoveredPeer[]
  events: SyncEvent[]
  log: SyncLogEntry[]
}> {
  const file = await loadPeers(root)
  const addresses = localLanCandidates()
  const peers = file.peers.map(({ secret: _secret, ...peer }) => ({ ...peer, online: online.get(peer.id) === true }))
  const log = await loadLog(root)
  const undone = new Set(log.flatMap((entry) => entry.items.filter((item) => item.undone).map((item) => `${entry.id}:${item.id}`)))
  const events = (await loadSyncEvents(root)).map((event) => {
    if (!event.item?.logId) return event
    if (!undone.has(`${event.item.logId}:${event.item.id}`)) return event
    return { ...event, item: { ...event.item, undone: true } }
  })
  return {
    deviceId: file.deviceId,
    deviceName: file.deviceName,
    port: httpPort,
    address: preferredLanAddress(addresses),
    addresses,
    inboundBlocked: windowsInboundBlocked(file.peers.map((peer) => peer.lastError || '')),
    firewallCommand: process.platform === 'win32' ? firewallCommandForThisApp() : '',
    pairingCode: file.pairingExpiresAt > Date.now() ? file.pairingCode : '',
    pairingExpiresAt: file.pairingExpiresAt,
    peers,
    discovered: [...discovered.values()].filter((peer) => peer.id !== file.deviceId && !isUnusablePeerAddress(peer.host)),
    events,
    log
  }
}

export async function undoReceivedItem(root: string, logId: string, itemId: string): Promise<void> {
  const entries = await loadLog(root)
  const entry = entries.find((item) => item.id === logId)
  const item = entry?.items.find((row) => row.id === itemId && row.direction === 'received')
  if (!entry?.backup || !item) throw new Error('Nothing to undo')
  const backup = entry.backup
  if (item.kind === 'skill') {
    const from = path.join(backup, 'skills', ...item.id.split('/'), 'SKILL.md')
    const to = path.join(root, 'skills', ...item.id.split('/'), 'SKILL.md')
    try {
      await fs.copyFile(from, to)
    } catch {
      await fs.rm(to, { force: true })
    }
  } else if (item.kind === 'tool') {
    const previous = await readJson<CustomTool[]>(path.join(backup, 'custom-tools.json'), [])
    await writeJson(path.join(root, 'custom-tools.json'), previous)
  } else if (item.kind === 'memory') {
    const previous = await readJson(path.join(backup, 'memory.json'), { entries: [] })
    await writeJson(path.join(root, 'memory.json'), previous)
  } else {
    const name = item.kind === 'user-md' ? 'USER.md' : 'MEMORY.md'
    try {
      await fs.copyFile(path.join(backup, name), path.join(root, name))
    } catch {
      /* backup missing */
    }
  }
  item.undone = true
  await saveLog(root, entries)
  const events = await loadSyncEvents(root)
  let changed = false
  for (const event of events) {
    if (event.item && event.item.logId === logId && event.item.id === itemId) {
      event.item.undone = true
      changed = true
    }
  }
  if (changed) await saveSyncEvents(root, events)
}

function startDiscovery(root: string, discoveryPort: number): void {
  if (discovery) return
  const socket = createSocket('udp4')
  discovery = socket
  socket.on('error', () => {
    discovery = null
    try {
      socket.close()
    } catch {
      /* already closed */
    }
  })
  socket.on('message', (msg, rinfo) => {
    try {
      const payload = JSON.parse(msg.toString('utf8')) as { rosa?: number; deviceId?: string; name?: string; port?: number }
      if (payload.rosa !== 1 || !payload.deviceId) return
      const host = normalizePeerHost(rinfo.address)
      if (isUnusablePeerAddress(host)) return
      const previous = discovered.get(payload.deviceId)
      if (previous && !isUnusablePeerAddress(previous.host) && isUnusablePeerAddress(host)) return
      const peer = {
        id: payload.deviceId,
        name: payload.name || host,
        host,
        port: payload.port || httpPort,
        seenAt: Date.now()
      }
      discovered.set(payload.deviceId, peer)
      void noteDiscovery(root, peer)
    } catch {
      /* ignore foreign broadcasts */
    }
  })
  socket.bind(discoveryPort, () => {
    try {
      socket.setBroadcast(true)
    } catch {
      /* broadcast may be blocked */
    }
  })
  const announce = async (): Promise<void> => {
    if (discovery !== socket) return
    const file = await loadPeers(root)
    const payload = Buffer.from(JSON.stringify({ rosa: 1, deviceId: file.deviceId, name: file.deviceName, port: httpPort }))
    const candidates = localLanCandidates()
    if (candidates.length === 0) {
      socket.send(payload, discoveryPort, '255.255.255.255')
      return
    }
    for (const candidate of candidates) announceFrom(candidate.address, payload, discoveryPort)
  }
  void announce()
  setInterval(() => void announce(), 15000).unref()
}

/** Send the discovery packet from one LAN address so the peer sees that address, not a VPN adapter. */
function announceFrom(address: string, payload: Buffer, discoveryPort: number): void {
  const sock = createSocket('udp4')
  sock.on('error', () => {
    try {
      sock.close()
    } catch {
      /* already closed */
    }
  })
  sock.bind(0, address, () => {
    try {
      sock.setBroadcast(true)
    } catch {
      /* broadcast may be blocked */
    }
    sock.send(payload, discoveryPort, '255.255.255.255', () => {
      try {
        sock.close()
      } catch {
        /* already closed */
      }
    })
  })
}

export async function startPeerSync(
  root: string,
  opts?: { httpPort?: number; discoveryPort?: number; bind?: string }
): Promise<void> {
  dataRoot = root
  httpPort = opts?.httpPort ?? PEER_HTTP_PORT
  await loadPeers(root)
  if (!server) {
    server = http.createServer((req, res) => {
      void handlePeerRequest(root, httpPort, req, res).catch((err) => {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
      })
    })
    await new Promise<void>((resolve, reject) => {
      server!.once('error', reject)
      server!.listen(httpPort, opts?.bind ?? '0.0.0.0', () => resolve())
    })
  }
  startDiscovery(root, opts?.discoveryPort ?? PEER_DISCOVERY_PORT)
  if (!syncTimer) {
    syncTimer = setInterval(() => {
      void syncReachablePeers(root)
    }, 60000)
    syncTimer.unref()
  }
  void syncReachablePeers(root)
}

export async function stopPeerSync(): Promise<void> {
  if (syncTimer) clearInterval(syncTimer)
  syncTimer = null
  for (const pending of inboundSync.values()) {
    if (pending.timer) clearTimeout(pending.timer)
  }
  inboundSync.clear()
  discovery?.close()
  discovery = null
  await new Promise<void>((resolve) => {
    if (!server) return resolve()
    server.close(() => resolve())
    server = null
  })
}

export async function syncReachablePeers(root = dataRoot): Promise<void> {
  if (!root) return
  const file = await loadPeers(root)
  for (const peer of file.peers) {
    try {
      await syncWithPeer(root, peer.id)
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err)
      peer.lastError = raw
      if (!peer.lastDetail) peer.lastDetail = syncErrorText(peer.name, readableSyncError(raw, await readLocaleFromRoot(root)), await readLocaleFromRoot(root))
      await savePeers(root, file)
    }
  }
}

/** Start one peer listener. Tests use this so two Rosas can pair in one process. */
export async function openPeerServer(root: string, port = 0, bind = '127.0.0.1'): Promise<{ port: number; close: () => Promise<void> }> {
  await loadPeers(root)
  const server = http.createServer((req, res) => {
    const address = server.address()
    const listening = typeof address === 'object' && address ? address.port : port
    void handlePeerRequest(root, listening, req, res).catch((err) => {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, bind, () => resolve())
  })
  const address = server.address()
  const listening = typeof address === 'object' && address ? address.port : port
  return {
    port: listening,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve())
      })
  }
}

/** Used by tests to apply one remote item with the same rules as a live sync. */
export async function applyPeerItemForTest(root: string, item: SyncItem, peerId: string): Promise<SyncLogItem | null> {
  return (await applyRemoteItem(root, item, peerId)).log
}

export async function applyPeerItemResultForTest(root: string, item: SyncItem, peerId: string): Promise<SyncApplyResult> {
  return (await applyRemoteItem(root, item, peerId)).result
}

export interface PeerOriginNotice {
  kind: 'skill' | 'tool' | 'memory'
  id: string
  title: string
  peerName: string
  text: string
}

async function peerNameFor(root: string, peerId: string): Promise<string> {
  const file = await loadPeers(root)
  return file.peers.find((peer) => peer.id === peerId)?.name || translate(await readLocaleFromRoot(root), 'sync.otherRosa')
}

async function takeFirstOrigin(root: string, kind: SyncItemKind, id: string, title: string): Promise<PeerOriginNotice | null> {
  const origins = await loadOrigins(root)
  const peerId = origins.items[`${kind}:${id}`]
  if (!peerId) return null
  const seen = await readJson<{ items?: Record<string, number> }>(seenPath(root), { items: {} })
  const key = `${kind}:${id}`
  if (seen.items?.[key]) return null
  const next = { items: { ...(seen.items ?? {}), [key]: Date.now() } }
  await writeJson(seenPath(root), next)
  const peerName = await peerNameFor(root, peerId)
  const chipKind = kind === 'skill' || kind === 'tool' ? kind : 'memory'
  return { kind: chipKind, id, title, peerName, text: peerOriginChip(chipKind, peerName, await readLocaleFromRoot(root)) }
}

/** First chat use of a skill, tool, or memory that arrived from another Rosa. */
export async function notePeerToolUse(root: string, tool: string, args: Record<string, unknown>): Promise<PeerOriginNotice[]> {
  const notices: PeerOriginNotice[] = []
  if (tool === 'read_skill') {
    const id = String(args.id ?? '')
    const notice = id ? await takeFirstOrigin(root, 'skill', id, itemTitle(id)) : null
    if (notice) notices.push(notice)
  } else if (tool === 'memory') {
    const target = String(args.target ?? '')
    const id = target === 'user' ? 'USER.md' : 'MEMORY.md'
    const kind: SyncItemKind = target === 'user' ? 'user-md' : 'memory-md'
    const notice = await takeFirstOrigin(root, kind, id, id)
    if (notice) notices.push(notice)
  } else if (tool === 'recall') {
    const query = String(args.query ?? '').trim().toLowerCase()
    const memory = await readJson<{ entries?: MemoryEntry[] }>(path.join(root, 'memory.json'), { entries: [] })
    for (const entry of memory.entries ?? []) {
      const hay = `${entry.key} ${entry.content}`.toLowerCase()
      if (query && !hay.includes(query) && !query.split(/\s+/).some((term) => term.length > 1 && hay.includes(term))) continue
      const notice = await takeFirstOrigin(root, 'memory', entry.id, entry.key || entry.content.slice(0, 40))
      if (notice) notices.push(notice)
      if (notices.length >= 2) break
    }
  } else {
    const tools = await readJson<CustomTool[]>(path.join(root, 'custom-tools.json'), [])
    const custom = (Array.isArray(tools) ? tools : []).find((item) => item.name === tool || item.id === tool)
    if (custom) {
      const notice = await takeFirstOrigin(root, 'tool', custom.id || custom.name, custom.name)
      if (notice) notices.push(notice)
    }
  }
  return notices
}

export async function noteSessionMemoryUse(root: string): Promise<PeerOriginNotice[]> {
  const notices: PeerOriginNotice[] = []
  for (const [kind, id] of [
    ['memory-md', 'MEMORY.md'],
    ['user-md', 'USER.md']
  ] as const) {
    const notice = await takeFirstOrigin(root, kind, id, id)
    if (notice) notices.push(notice)
  }
  return notices
}

export async function authorizeForTest(root: string, req: http.IncomingMessage, body: string): Promise<boolean> {
  return Boolean(await authorize(root, req, body))
}
