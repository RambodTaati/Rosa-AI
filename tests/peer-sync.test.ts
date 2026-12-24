import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import * as path from 'node:path'
import { makeTestTemp } from './temp-dir'
import { describe, expect, it } from 'vitest'
import { newPairingCode, pairingCodeValid, parsePeerAddress, signPeerRequest, verifyPeerRequest } from '../src/shared/peer-auth'
import { mergeSyncItem } from '../src/shared/peer-merge'
import { validatePeerSkill, validatePeerTool } from '../src/shared/peer-validate'
import { applyPeerItemForTest, openPeerServer, pairWithPeer, showPairingCode, syncWithPeer } from '../src/main/peer-sync'

describe('peer pairing auth', () => {
  it('accepts a matching code and rejects a wrong or expired code', () => {
    const code = newPairingCode()
    expect(code).toMatch(/^\d{6}$/)
    expect(pairingCodeValid(code, code, Date.now() + 1000)).toBe(true)
    expect(pairingCodeValid(code, '000000', Date.now() + 1000)).toBe(false)
    expect(pairingCodeValid(code, code, Date.now() - 1)).toBe(false)
  })

  it('accepts only a current HMAC from a paired secret', () => {
    const secret = 'a'.repeat(64)
    const timestamp = String(Date.now())
    const body = '{"items":[]}'
    const mac = signPeerRequest(secret, 'POST', '/rosa-peer/push', timestamp, body)
    expect(verifyPeerRequest({ secret, method: 'POST', path: '/rosa-peer/push', timestamp, body, signature: mac })).toBe(true)
    expect(verifyPeerRequest({ secret, method: 'POST', path: '/rosa-peer/push', timestamp, body, signature: '00' })).toBe(false)
    expect(verifyPeerRequest({ secret: 'b'.repeat(64), method: 'POST', path: '/rosa-peer/push', timestamp, body, signature: mac })).toBe(false)
    expect(
      verifyPeerRequest({
        secret,
        method: 'POST',
        path: '/rosa-peer/push',
        timestamp: String(Date.now() - 10 * 60 * 1000),
        body,
        signature: signPeerRequest(secret, 'POST', '/rosa-peer/push', String(Date.now() - 10 * 60 * 1000), body)
      })
    ).toBe(false)
  })

  it('reads a peer address from a host, a port, or a URL', () => {
    expect(parsePeerAddress('10.1.2.20')).toEqual({ host: '10.1.2.20', port: 8758, origin: 'http://10.1.2.20:8758' })
    expect(parsePeerAddress('10.1.2.20:9000').origin).toBe('http://10.1.2.20:9000')
    expect(parsePeerAddress('http://rosa-peer.local:8758/').host).toBe('rosa-peer.local')
    expect(parsePeerAddress('::ffff:10.1.2.8').host).toBe('10.1.2.8')
  })

  it('pairs two Rosas and rejects a sync request that is not from the paired peer', async () => {
    const left = await makeTestTemp('rosa-peer-a-')
    const right = await makeTestTemp('rosa-peer-b-')
    const serverA = await openPeerServer(left)
    const serverB = await openPeerServer(right)
    try {
      const shown = await showPairingCode(left)
      await expect(pairWithPeer(right, `127.0.0.1:${serverA.port}`, '000000', serverB.port)).rejects.toThrow()
      await pairWithPeer(right, `http://127.0.0.1:${serverA.port}`, shown.code, serverB.port)
      const denied = await fetch(`http://127.0.0.1:${serverA.port}/rosa-peer/manifest`)
      expect(denied.status).toBe(401)
      await mkdir(path.join(left, 'skills', 'learned', 'lan-note'), { recursive: true })
      await writeFile(
        path.join(left, 'skills', 'learned', 'lan-note', 'SKILL.md'),
        '---\nname: lan-note\ndescription: from the other Rosa\n---\nRemember the LAN note.\n'
      )
      const peers = JSON.parse(await readFile(path.join(right, 'peers.json'), 'utf8')) as { peers: { id: string }[] }
      await syncWithPeer(right, peers.peers[0]!.id)
      const copied = await readFile(path.join(right, 'skills', 'learned', 'lan-note', 'SKILL.md'), 'utf8')
      expect(copied).toContain('Remember the LAN note.')
      const backupNames = await readdir(path.join(right, 'backups'))
      expect(backupNames.some((name) => name.startsWith('sync-'))).toBe(true)
    } finally {
      await serverA.close()
      await serverB.close()
      await rm(left, { recursive: true, force: true })
      await rm(right, { recursive: true, force: true })
    }
  })
})

describe('sync merge', () => {
  it('lets a newer higher-quality item win and keeps both when unsure', () => {
    const local = { id: 'memory/a', kind: 'skill' as const, updatedAt: 10, quality: 2, body: 'short' }
    const better = { id: 'memory/a', kind: 'skill' as const, updatedAt: 20, quality: 8, body: 'a longer and clearer skill body' }
    expect(mergeSyncItem(local, better).action).toBe('take-remote')
    expect(mergeSyncItem(better, local).action).toBe('keep-local')
    const unsure = { id: 'memory/a', kind: 'skill' as const, updatedAt: 30, quality: 1, body: 'newer but thinner' }
    expect(mergeSyncItem(better, unsure).action).toBe('keep-both')
    expect(mergeSyncItem(undefined, better).action).toBe('take-remote')
  })

  it('validates a peer skill and tool without executing the tool', () => {
    const skill = validatePeerSkill('learned/lan-notes', '---\nname: lan-notes\ndescription: notes\n---\nKeep the note.\n')
    expect(skill.id).toBe('learned/lan-notes')
    const tool = validatePeerTool({
      name: 'list_notes',
      description: 'list notes',
      kind: 'shell',
      template: 'ls {{path}}',
      createdBy: 'agent'
    })
    expect(tool.name).toBe('list_notes')
    expect(() => validatePeerTool({ name: 'bad', description: 'x', kind: 'shell', template: '' })).toThrow()
  })

  it('stores a received skill and keeps the local copy when the peer version is unsure', async () => {
    const root = await makeTestTemp('rosa-sync-')
    const local = '---\nname: notes\ndescription: local\n---\nLocal skill body that is already useful.\n'
    await applyPeerItemForTest(
      root,
      { id: 'learned/notes', kind: 'skill', updatedAt: 10, quality: 8, body: local },
      'peer-a'
    )
    const saved = await readFile(path.join(root, 'skills', 'learned', 'notes', 'SKILL.md'), 'utf8')
    expect(saved).toContain('Local skill body')
    await applyPeerItemForTest(
      root,
      { id: 'learned/notes', kind: 'skill', updatedAt: Date.now() + 60_000, quality: 1, body: '---\nname: notes\ndescription: peer\n---\nthin\n' },
      'peer-a'
    )
    expect(await readFile(path.join(root, 'skills', 'learned', 'notes', 'SKILL.md'), 'utf8')).toContain('Local skill body')
    const copy = await readFile(path.join(root, 'skills', 'learned', 'notes-from-peer-a', 'SKILL.md'), 'utf8')
    expect(copy).toContain('thin')
    await rm(root, { recursive: true, force: true })
  })
})
