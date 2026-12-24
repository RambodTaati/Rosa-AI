/** Pairing codes and request authentication for Rosa peer sync. */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

export const PEER_HTTP_PORT = 8758
export const PEER_DISCOVERY_PORT = 8759
export const PAIRING_TTL_MS = 10 * 60 * 1000
export const AUTH_SKEW_MS = 5 * 60 * 1000

export function newPairingCode(): string {
  const n = randomBytes(4).readUInt32BE(0) % 1_000_000
  return String(n).padStart(6, '0')
}

export function newPeerSecret(): string {
  return randomBytes(32).toString('hex')
}

export function newDeviceId(): string {
  return randomBytes(8).toString('hex')
}

export function pairingCodeValid(expected: string, given: string, expiresAt: number, now = Date.now()): boolean {
  if (!expected || now > expiresAt) return false
  const a = Buffer.from(expected)
  const b = Buffer.from(String(given ?? '').trim())
  return a.length === b.length && timingSafeEqual(a, b)
}

export function signPeerRequest(secret: string, method: string, path: string, timestamp: string, body: string): string {
  return createHmac('sha256', secret).update(`${method}\n${path}\n${timestamp}\n${body}`).digest('hex')
}

export function verifyPeerRequest(input: {
  secret: string
  method: string
  path: string
  timestamp: string
  body: string
  signature: string
  now?: number
}): boolean {
  const now = input.now ?? Date.now()
  const ts = Number(input.timestamp)
  if (!input.secret || !Number.isFinite(ts) || Math.abs(now - ts) > AUTH_SKEW_MS) return false
  const expected = signPeerRequest(input.secret, input.method, input.path, input.timestamp, input.body)
  const a = Buffer.from(expected)
  const b = Buffer.from(String(input.signature ?? ''))
  return a.length === b.length && timingSafeEqual(a, b)
}

/** Turn an IPv6-mapped or loopback address into a host fetch can use. */
export function normalizePeerHost(host: string): string {
  const trimmed = host.trim().replace(/^\[|\]$/g, '')
  if (trimmed.startsWith('::ffff:')) return trimmed.slice('::ffff:'.length)
  if (trimmed === '::1') return '127.0.0.1'
  return trimmed
}

/** Accept a host, host:port, or full URL and return the peer HTTP origin. */
export function parsePeerAddress(raw: string, defaultPort = PEER_HTTP_PORT): { host: string; port: number; origin: string } {
  const text = raw.trim()
  if (!text) throw new Error('Peer address is empty')
  if (/^https?:\/\//i.test(text)) {
    const url = new URL(text)
    const port = url.port ? Number(url.port) : defaultPort
    const host = normalizePeerHost(url.hostname)
    return { host, port, origin: `http://${host}:${port}` }
  }
  const cut = text.lastIndexOf(':')
  if (cut > 0 && /^\d+$/.test(text.slice(cut + 1)) && !text.includes('::')) {
    const host = normalizePeerHost(text.slice(0, cut))
    const port = Number(text.slice(cut + 1))
    return { host, port, origin: `http://${host}:${port}` }
  }
  const host = normalizePeerHost(text)
  return { host, port: defaultPort, origin: `http://${host}:${defaultPort}` }
}
