import { mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import * as path from 'node:path'
import { describe, expect, it } from 'vitest'
import { firewallAllowCommand, inboundLooksBlocked, peerErrorLooksBlocked } from '../src/shared/firewall-rule'
import { isRfc1918, isUnusablePeerAddress, listLanCandidates, preferredLanAddress } from '../src/shared/lan-address'
import { relocateUpdaterCache } from '../src/main/updater-cache'
import { makeTestTemp } from './temp-dir'

describe('LAN address selection', () => {
  it('prefers the Wi-Fi RFC1918 address and skips the VPN benchmark adapter', () => {
    const candidates = listLanCandidates([
      { name: 'Local Area Connection', address: '198.18.0.11', family: 'IPv4', internal: false },
      { name: 'Wi-Fi', address: '10.1.2.3', family: 'IPv4', internal: false },
      { name: 'Ethernet', address: '10.0.0.8', family: 'IPv4', internal: false },
      { name: 'vEthernet (WSL)', address: '172.22.0.1', family: 'IPv4', internal: false },
      { name: 'WireGuard', address: '10.8.0.2', family: 'IPv4', internal: false },
      { name: 'Wi-Fi', address: '169.254.10.2', family: 'IPv4', internal: false },
      { name: 'Loopback', address: '127.0.0.1', family: 'IPv4', internal: true }
    ])
    expect(candidates.map((item) => item.address)).toEqual(['10.0.0.8', '10.1.2.3'])
    expect(preferredLanAddress(candidates)).toBe('10.0.0.8')
    expect(candidates.every((item) => item.preferred)).toBe(true)
    expect(isRfc1918('10.1.2.3')).toBe(true)
    expect(isRfc1918('172.16.0.1')).toBe(true)
    expect(isRfc1918('172.31.255.1')).toBe(true)
    expect(isRfc1918('198.18.0.11')).toBe(false)
    expect(isUnusablePeerAddress('198.18.0.11')).toBe(true)
    expect(isUnusablePeerAddress('10.1.2.3')).toBe(false)
  })
})

describe('Windows firewall command', () => {
  it('removes Block rules and allows the peer ports on Private LocalSubnet', () => {
    const command = firewallAllowCommand('C:\\Users\\me\\AppData\\Local\\Rosa AI\\rosa.exe')
    expect(command).toContain("Remove-NetFirewallRule")
    expect(command).toContain("Action -eq 'Block'")
    expect(command).toContain('-LocalPort 8758')
    expect(command).toContain('-LocalPort 8759')
    expect(command).toContain('-Profile Private')
    expect(command).toContain('-RemoteAddress LocalSubnet')
    expect(command).toContain('C:\\Users\\me\\AppData\\Local\\Rosa AI\\rosa.exe')
    expect(command).not.toContain('Start-Process')
    expect(
      inboundLooksBlocked(
        [{ direction: 'Inbound', action: 'Block', enabled: 'True', program: 'C:\\Users\\me\\AppData\\Local\\Rosa AI\\rosa.exe' }],
        'C:\\Users\\me\\AppData\\Local\\Rosa AI\\rosa.exe'
      )
    ).toBe(true)
    expect(peerErrorLooksBlocked('connect ETIMEDOUT')).toBe(true)
  })
})

describe('updater cache stays inside the install data folder', () => {
  it('moves installer.exe out of the Local AppData updater folder', async () => {
    const root = await makeTestTemp('rosa-updater-')
    const local = path.join(root, 'Local')
    const data = path.join(root, 'install', 'data')
    await mkdir(path.join(local, 'rosa-updater'), { recursive: true })
    await mkdir(data, { recursive: true })
    await writeFile(path.join(local, 'rosa-updater', 'installer.exe'), 'setup')
    const moved = relocateUpdaterCache(data, local)
    expect(moved).toBe(path.join(data, 'updater', 'installer.exe'))
    expect(await readFile(path.join(data, 'updater', 'installer.exe'), 'utf8')).toBe('setup')
    await expect(readFile(path.join(local, 'rosa-updater', 'installer.exe'), 'utf8')).rejects.toThrow()
    await rm(root, { recursive: true, force: true })
  })
})
