/** Pick LAN addresses a peer can type. VPN, TAP, and benchmark ranges are left out. */

export interface LanInterface {
  name: string
  address: string
  family: string | number
  internal: boolean
}

export interface LanCandidate {
  address: string
  name: string
  preferred: boolean
}

const VIRTUAL_ADAPTER =
  /tap|tun|wintun|wireguard|wg\d|hyper-?v|vethernet|wsl|virtualbox|vbox|docker|veth|vmware|vpn|tailscale|zerotier|hamachi|bluetooth|loopback|npcap|pseudo|teredo|isatap|nordlynx|openvpn|anyconnect|fortinet|pangp|globalprotect|local area connection\*/i

function octets(ip: string): number[] | null {
  const parts = ip.split('.')
  if (parts.length !== 4) return null
  const nums = parts.map((part) => Number(part))
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null
  return nums
}

export function isRfc1918(ip: string): boolean {
  const parts = octets(ip)
  if (!parts) return false
  if (parts[0] === 10) return true
  if (parts[0] === 192 && parts[1] === 168) return true
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true
  return false
}

/** Benchmark, link-local, loopback, and unspecified addresses are not LAN candidates. */
export function isSkippedLanAddress(ip: string): boolean {
  const parts = octets(ip)
  if (!parts) return true
  if (parts[0] === 0 || parts[0] === 127) return true
  if (parts[0] === 169 && parts[1] === 254) return true
  if (parts[0] === 198 && (parts[1] === 18 || parts[1] === 19)) return true
  return false
}

/** VPN and link-local sources should not be shown as a peer address. Loopback stays usable for local tests. */
export function isUnusablePeerAddress(ip: string): boolean {
  const parts = octets(ip)
  if (!parts) return false
  if (parts[0] === 169 && parts[1] === 254) return true
  if (parts[0] === 198 && (parts[1] === 18 || parts[1] === 19)) return true
  return false
}

export function isVirtualAdapter(name: string): boolean {
  return VIRTUAL_ADAPTER.test(name)
}

function isIpv4(family: string | number): boolean {
  return family === 'IPv4' || family === 4
}

/** Real Wi-Fi and Ethernet addresses. RFC1918 addresses come first. */
export function listLanCandidates(ifaces: LanInterface[]): LanCandidate[] {
  const seen = new Set<string>()
  const out: LanCandidate[] = []
  for (const iface of ifaces) {
    if (iface.internal || !isIpv4(iface.family)) continue
    if (isVirtualAdapter(iface.name) || isSkippedLanAddress(iface.address)) continue
    if (seen.has(iface.address)) continue
    seen.add(iface.address)
    out.push({ address: iface.address, name: iface.name, preferred: isRfc1918(iface.address) })
  }
  out.sort((a, b) => Number(b.preferred) - Number(a.preferred) || a.address.localeCompare(b.address))
  return out
}

export function preferredLanAddress(candidates: LanCandidate[]): string {
  return candidates.find((item) => item.preferred)?.address ?? candidates[0]?.address ?? ''
}
