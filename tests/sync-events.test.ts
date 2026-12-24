import { readFile, rm, writeFile, mkdir } from 'node:fs/promises'
import * as path from 'node:path'
import { describe, expect, it } from 'vitest'
import { makeTestTemp } from './temp-dir'
import {
  capSyncEvents,
  connectedText,
  groupSyncTimeline,
  peerOriginChip,
  shouldToastSyncEvent,
  syncFinishedText,
  type SyncEvent
} from '../src/shared/sync-events'
import { loadSyncEvents, recordSyncEvent } from '../src/main/sync-events'
import {
  applyPeerItemResultForTest,
  notePeerToolUse,
  openPeerServer,
  pairWithPeer,
  peerStatus,
  showPairingCode,
  syncWithPeer
} from '../src/main/peer-sync'

function event(partial: Partial<SyncEvent> & Pick<SyncEvent, 'id' | 'kind' | 'text'>): SyncEvent {
  return {
    at: 1,
    peerId: 'peer-a',
    peerName: 'Desk-PC',
    ...partial
  }
}

describe('sync event text', () => {
  it('writes Persian connect and finished-sync sentences with counts', () => {
    expect(connectedText('Desk-PC')).toBe('به رزای Desk-PC وصل شدم')
    expect(syncFinishedText('Desk-PC', { skills: 3, tools: 1, memory: 5 }, { skills: 0, tools: 0, memory: 0 })).toBe(
      'از Desk-PC ۳ مهارت، ۱ ابزار و ۵ حافظه دریافت شد'
    )
    expect(peerOriginChip('skill', 'Desk-PC')).toBe('این مهارت از Desk-PC آمده')
    expect(shouldToastSyncEvent('connected')).toBe(true)
    expect(shouldToastSyncEvent('item')).toBe(false)
  })

  it('caps the persisted event list and keeps the file under data/logs', async () => {
    const root = await makeTestTemp('rosa-sync-events-')
    const many = Array.from({ length: 520 }, (_, index) =>
      event({ id: String(index), kind: 'discovered', text: `رویداد ${index}` })
    )
    expect(capSyncEvents(many)).toHaveLength(500)
    expect(capSyncEvents(many)[0]?.id).toBe('20')
    for (const item of many.slice(0, 3)) await recordSyncEvent(root, item)
    const saved = await loadSyncEvents(root)
    expect(saved).toHaveLength(3)
    const raw = await readFile(path.join(root, 'logs', 'sync-events.json'), 'utf8')
    expect(raw).toContain('رویداد 2')
    await rm(root, { recursive: true, force: true })
  })

  it('groups a sync with the items learned from the other Rosa', () => {
    const groups = groupSyncTimeline([
      event({ id: '1', kind: 'connected', text: connectedText('Desk-PC') }),
      event({ id: '2', kind: 'sync-started', syncId: 's1', text: 'همگام‌سازی با Desk-PC شروع شد' }),
      event({
        id: '3',
        kind: 'item',
        syncId: 's1',
        text: 'مهارت lan-note از Desk-PC افزوده شد',
        item: { id: 'learned/lan-note', kind: 'skill', title: 'lan-note', direction: 'received', result: 'added', logId: 's1' }
      }),
      event({ id: '4', kind: 'sync-finished', syncId: 's1', text: 'از Desk-PC ۱ مهارت دریافت شد' })
    ])
    expect(groups[0]?.kind).toBe('sync')
    expect(groups[0]?.text).toBe('از Desk-PC ۱ مهارت دریافت شد')
    expect(groups[0]?.items).toHaveLength(1)
    expect(groups[1]?.text).toBe('به رزای Desk-PC وصل شدم')
  })
})

describe('sync apply results and live events', () => {
  it('records added, updated, skipped, and conflict results', async () => {
    const root = await makeTestTemp('rosa-sync-apply-')
    const skill = (updatedAt: number, quality: number, body: string) => ({
      id: 'learned/notes',
      kind: 'skill' as const,
      updatedAt,
      quality,
      body
    })
    expect(await applyPeerItemResultForTest(root, skill(10, 8, '---\nname: notes\ndescription: local\n---\nA useful local skill body.\n'), 'peer-a')).toBe('added')
    expect(
      await applyPeerItemResultForTest(
        root,
        skill(Date.now() + 30_000, 40, '---\nname: notes\ndescription: newer\n---\nA newer and much longer skill body from the peer that should replace the local copy.\n'),
        'peer-a'
      )
    ).toBe('updated')
    expect(await applyPeerItemResultForTest(root, skill(5, 1, '---\nname: notes\ndescription: old\n---\nthin\n'), 'peer-a')).toBe('skipped')
    expect(
      await applyPeerItemResultForTest(
        root,
        skill(Date.now() + 60_000, 1, '---\nname: notes\ndescription: peer\n---\nthin\n'),
        'peer-a'
      )
    ).toBe('conflict')
    await rm(root, { recursive: true, force: true })
  })

  it('records connect, item, and finished counts when two Rosas sync', { timeout: 30_000 }, async () => {
    const left = await makeTestTemp('rosa-live-a-')
    const right = await makeTestTemp('rosa-live-b-')
    const serverA = await openPeerServer(left)
    const serverB = await openPeerServer(right)
    try {
      const shown = await showPairingCode(left)
      await pairWithPeer(right, `127.0.0.1:${serverA.port}`, shown.code, serverB.port)
      await mkdir(path.join(left, 'skills', 'learned', 'lan-note'), { recursive: true })
      await writeFile(
        path.join(left, 'skills', 'learned', 'lan-note', 'SKILL.md'),
        '---\nname: lan-note\ndescription: from the other Rosa\n---\nRemember the LAN note.\n'
      )
      const peers = JSON.parse(await readFile(path.join(right, 'peers.json'), 'utf8')) as { peers: { id: string; name: string }[] }
      await syncWithPeer(right, peers.peers[0]!.id)
      const status = await peerStatus(right)
      const kinds = status.events.map((item) => item.kind)
      expect(kinds).toContain('connected')
      expect(kinds).toContain('sync-started')
      expect(kinds).toContain('item')
      expect(kinds).toContain('sync-finished')
      const finished = [...status.events].reverse().find((item) => item.kind === 'sync-finished')
      expect(finished?.text).toMatch(/مهارت/)
      expect(finished?.text).toMatch(/[۰-۹]/)
      const received = status.events.find((item) => item.kind === 'item' && item.item?.direction === 'received')
      expect(received?.item?.title).toBe('lan-note')
      expect(received?.item?.result).toBe('added')
      const file = await readFile(path.join(right, 'logs', 'sync-events.json'), 'utf8')
      expect(file).toContain('sync-finished')
      const chip = await notePeerToolUse(right, 'read_skill', { id: 'learned/lan-note' })
      expect(chip[0]?.text).toContain('آمده')
      expect(await notePeerToolUse(right, 'read_skill', { id: 'learned/lan-note' })).toEqual([])
    } finally {
      await serverA.close()
      await serverB.close()
      await rm(left, { recursive: true, force: true })
      await rm(right, { recursive: true, force: true })
    }
  })

  it('turns desktop sync notifications on by default', async () => {
    const source = await readFile(path.join(process.cwd(), 'src/main/store.ts'), 'utf8')
    expect(source).toContain('syncNotifications: true')
    expect(source).toContain("typeof merged.syncNotifications !== 'boolean'")
  })
})
