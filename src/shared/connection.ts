/**
 * Connection endpoints for the local engine, the serve API, and custom
 * OpenAI-compatible servers. Validation is pure so tests can cover it
 * without Electron. Persistence stays in the existing settings.json.
 */

import type { AppSettings, RemoteEndpoint } from './types'
import { ROSA_ENGINE_PORT, ROSA_SERVE_PORT } from './types'

export type ConnectionIssue =
  | 'host'
  | 'port'
  | 'url'
  | 'name'
  | 'same-port'
  | 'engine-port-busy'
  | 'serve-port-busy'

export class ConnectionError extends Error {
  readonly issue: ConnectionIssue
  constructor(issue: ConnectionIssue, message: string) {
    super(message)
    this.name = 'ConnectionError'
    this.issue = issue
  }
}

const IPV4 = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/
const HOSTNAME =
  /^(?=.{1,253}$)(?!-)[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.(?!-)[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/

export function isPort(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 65535
}

export function parsePort(value: unknown): number | null {
  if (typeof value === 'number') return isPort(value) ? value : null
  if (typeof value === 'string' && /^\d{1,5}$/.test(value.trim())) {
    const n = Number(value.trim())
    return isPort(n) ? n : null
  }
  return null
}

function stripBrackets(host: string): string {
  const trimmed = host.trim()
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) return trimmed.slice(1, -1)
  return trimmed
}

export function isIpv4(host: string): boolean {
  return IPV4.test(stripBrackets(host))
}

export function isIpv6(host: string): boolean {
  const value = stripBrackets(host)
  if (!value.includes(':')) return false
  try {
    const url = new URL(`http://[${value}]`)
    return url.hostname.replace(/^\[|\]$/g, '').toLowerCase() === value.toLowerCase() || url.hostname.includes(':')
  } catch {
    return false
  }
}

export function isHostname(host: string): boolean {
  const value = stripBrackets(host)
  if (value.toLowerCase() === 'localhost') return true
  return HOSTNAME.test(value)
}

/** Host or IP the user typed. Bind-all addresses are allowed when `bind` is true. */
export function isHost(host: string, bind = false): boolean {
  const value = stripBrackets(host)
  if (!value) return false
  if (bind && (value === '0.0.0.0' || value === '::')) return true
  if (isIpv4(value) || isIpv6(value)) return true
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(value)) return false
  return isHostname(value)
}

export function clientHost(bind: string): string {
  const value = stripBrackets(bind)
  if (value === '0.0.0.0' || value === '::' || value === '') return '127.0.0.1'
  return value
}

export function formatHttpUrl(host: string, port: number, path = ''): string {
  const value = stripBrackets(host)
  const shown = value.includes(':') ? `[${value}]` : value
  return `http://${shown}:${port}${path}`
}

export interface ParsedBaseUrl {
  protocol: 'http:' | 'https:'
  host: string
  port: number
  baseUrl: string
}

/** Accept http(s) URLs. A missing path becomes `/v1` for OpenAI-compatible servers. */
export function parseBaseUrl(raw: string, openaiPath = true): ParsedBaseUrl {
  const text = raw.trim()
  let url: URL
  try {
    url = new URL(text)
  } catch {
    throw new ConnectionError('url', 'Enter a full URL that starts with http:// or https://.')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new ConnectionError('url', 'The URL must start with http:// or https://.')
  }
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (!isHost(host, true)) {
    throw new ConnectionError('host', 'The URL host must be an IP address or a hostname.')
  }
  const port = url.port ? parsePort(url.port) : url.protocol === 'https:' ? 443 : 80
  if (port == null) throw new ConnectionError('port', 'The URL port must be between 1 and 65535.')
  let path = url.pathname.replace(/\/+$/, '')
  if (openaiPath && (path === '' || path === '/')) path = '/v1'
  const baseUrl = `${url.protocol}//${url.host}${path}`
  return { protocol: url.protocol, host, port, baseUrl }
}

export function normalizeRemote(input: Partial<RemoteEndpoint> & { name?: string }): RemoteEndpoint {
  const name = (input.name ?? '').trim()
  if (!name) throw new ConnectionError('name', 'Give this endpoint a name.')
  let host = stripBrackets(input.host ?? '')
  let port = parsePort(input.port)
  let baseUrl = (input.baseUrl ?? '').trim()
  if (baseUrl) {
    const parsed = parseBaseUrl(baseUrl, true)
    host = host || parsed.host
    port = port ?? parsed.port
    baseUrl = parsed.baseUrl
    if (host !== parsed.host) {
      throw new ConnectionError('host', 'The host does not match the base URL.')
    }
    if (port !== parsed.port) {
      throw new ConnectionError('port', 'The port does not match the base URL.')
    }
  } else {
    if (!isHost(host, false)) throw new ConnectionError('host', 'Enter an IP address or a hostname.')
    if (port == null) throw new ConnectionError('port', 'Enter a port between 1 and 65535.')
    baseUrl = formatHttpUrl(host, port, '/v1')
  }
  if (!isHost(host, false)) throw new ConnectionError('host', 'Enter an IP address or a hostname.')
  if (port == null) throw new ConnectionError('port', 'Enter a port between 1 and 65535.')
  return {
    id: (input.id ?? '').trim() || `remote-${Date.now().toString(36)}`,
    name,
    host,
    port,
    baseUrl,
    apiKey: (input.apiKey ?? '').trim()
  }
}

export interface EngineConnection {
  engineHost: string
  enginePort: number
  engineBaseUrl: string
  engineApiKey: string
}

export interface ServeConnection {
  serveBind: string
  servePort: number
  serveBaseUrl: string
}

export function normalizeEngine(input: Partial<EngineConnection>): EngineConnection {
  let host = stripBrackets(input.engineHost ?? '127.0.0.1') || '127.0.0.1'
  let port = input.enginePort == null || input.enginePort === ('' as unknown) ? ROSA_ENGINE_PORT : parsePort(input.enginePort)
  if (port == null) throw new ConnectionError('port', 'The engine port must be between 1 and 65535.')
  let baseUrl = (input.engineBaseUrl ?? '').trim()
  if (baseUrl) {
    const parsed = parseBaseUrl(baseUrl, false)
    if (!input.engineHost) host = parsed.host === '0.0.0.0' || parsed.host === '::' ? '127.0.0.1' : parsed.host
    if (input.enginePort == null) port = parsed.port
    baseUrl = formatHttpUrl(clientHost(host), port)
    if (parsed.port !== port) throw new ConnectionError('port', 'The engine port does not match the base URL.')
  }
  if (!isHost(host, true)) throw new ConnectionError('host', 'Enter an engine IP address or hostname.')
  if (!isPort(port)) throw new ConnectionError('port', 'The engine port must be between 1 and 65535.')
  return {
    engineHost: host,
    enginePort: port,
    engineBaseUrl: formatHttpUrl(clientHost(host), port),
    engineApiKey: (input.engineApiKey ?? '').trim()
  }
}

export function normalizeServe(input: Partial<ServeConnection>): ServeConnection {
  let bind = stripBrackets(input.serveBind ?? '127.0.0.1') || '127.0.0.1'
  let port = input.servePort == null ? ROSA_SERVE_PORT : parsePort(input.servePort)
  if (port == null) throw new ConnectionError('port', 'The serve port must be between 1 and 65535.')
  const baseUrl = (input.serveBaseUrl ?? '').trim()
  if (baseUrl) {
    const parsed = parseBaseUrl(baseUrl, false)
    if (!input.serveBind) bind = parsed.host
    if (input.servePort == null) port = parsed.port
    if (parsed.port !== port) throw new ConnectionError('port', 'The serve port does not match the base URL.')
  }
  if (!isHost(bind, true)) throw new ConnectionError('host', 'Enter a serve bind address such as 127.0.0.1 or 0.0.0.0.')
  if (!isPort(port)) throw new ConnectionError('port', 'The serve port must be between 1 and 65535.')
  return {
    serveBind: bind,
    servePort: port,
    serveBaseUrl: formatHttpUrl(clientHost(bind), port)
  }
}

export function defaultConnections(): EngineConnection &
  ServeConnection & { remoteEndpoints: RemoteEndpoint[]; activeRemoteId: string } {
  return {
    engineHost: '127.0.0.1',
    enginePort: ROSA_ENGINE_PORT,
    engineBaseUrl: formatHttpUrl('127.0.0.1', ROSA_ENGINE_PORT),
    engineApiKey: '',
    serveBind: '127.0.0.1',
    servePort: ROSA_SERVE_PORT,
    serveBaseUrl: formatHttpUrl('127.0.0.1', ROSA_SERVE_PORT),
    remoteEndpoints: [],
    activeRemoteId: ''
  }
}

function asRemoteList(value: unknown): RemoteEndpoint[] {
  if (!Array.isArray(value)) return []
  const out: RemoteEndpoint[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    try {
      out.push(normalizeRemote(item as RemoteEndpoint))
    } catch {
      /* drop a corrupt saved endpoint rather than refuse to start */
    }
  }
  return out
}

/** Fill missing connection fields on a settings record loaded from disk. */
export function withConnections<T extends Partial<AppSettings>>(saved: T): T & ReturnType<typeof defaultConnections> {
  const defaults = defaultConnections()
  let engine = {
    engineHost: defaults.engineHost,
    enginePort: defaults.enginePort,
    engineBaseUrl: defaults.engineBaseUrl,
    engineApiKey: typeof saved.engineApiKey === 'string' ? saved.engineApiKey : ''
  }
  let serve = {
    serveBind: defaults.serveBind,
    servePort: defaults.servePort,
    serveBaseUrl: defaults.serveBaseUrl
  }
  try {
    engine = normalizeEngine({
      engineHost: typeof saved.engineHost === 'string' ? saved.engineHost : defaults.engineHost,
      enginePort: parsePort(saved.enginePort) ?? defaults.enginePort,
      engineApiKey: typeof saved.engineApiKey === 'string' ? saved.engineApiKey : ''
    })
  } catch {
    /* keep defaults when a saved engine endpoint is unreadable */
  }
  try {
    serve = normalizeServe({
      serveBind: typeof saved.serveBind === 'string' ? saved.serveBind : defaults.serveBind,
      servePort: parsePort(saved.servePort) ?? defaults.servePort
    })
  } catch {
    /* keep defaults when a saved serve endpoint is unreadable */
  }
  const remoteEndpoints = asRemoteList(saved.remoteEndpoints)
  const activeRemoteId =
    typeof saved.activeRemoteId === 'string' && remoteEndpoints.some((item) => item.id === saved.activeRemoteId)
      ? saved.activeRemoteId
      : ''
  return { ...saved, ...engine, ...serve, remoteEndpoints, activeRemoteId }
}

export function assertDistinctPorts(enginePort: number, servePort: number): void {
  if (enginePort === servePort) {
    throw new ConnectionError('same-port', 'The engine and the serve API cannot use the same port.')
  }
}

export function engineOrigin(settings: Pick<AppSettings, 'engineHost' | 'enginePort' | 'engineBaseUrl'>): string {
  if (settings.engineBaseUrl) {
    try {
      const parsed = parseBaseUrl(settings.engineBaseUrl, false)
      return formatHttpUrl(clientHost(parsed.host), parsed.port)
    } catch {
      /* fall through */
    }
  }
  return formatHttpUrl(clientHost(settings.engineHost || '127.0.0.1'), settings.enginePort || ROSA_ENGINE_PORT)
}

export function serveOrigin(settings: Pick<AppSettings, 'serveBind' | 'servePort'>): string {
  return formatHttpUrl(clientHost(settings.serveBind || '127.0.0.1'), settings.servePort || ROSA_SERVE_PORT)
}

export function engineChatKey(settings: Pick<AppSettings, 'engineApiKey'>): string {
  return settings.engineApiKey?.trim() || 'rosa-local'
}
