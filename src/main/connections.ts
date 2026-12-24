/**
 * Apply connection settings, probe ports, and talk to custom OpenAI-compatible servers.
 */
import * as net from 'node:net'
import type { AppSettings, RemoteEndpoint } from '../shared/types'
import {
  ConnectionError,
  assertDistinctPorts,
  engineChatKey,
  engineOrigin,
  normalizeEngine,
  normalizeRemote,
  normalizeServe,
  serveOrigin
} from '../shared/connection'
import { engineStart, engineStatus, engineStop } from './engine'
import { discoverModels, removeProvider, saveModel, saveProvider } from './providers'
import { serveStart, serveStatus, serveStop } from './serve'
import { loadModels, loadSettings, saveModels, saveSettings, type SettingsRecord } from './store'
import { translate } from '../shared/i18n'
import { normalizeLocale } from '../shared/locale'

const CONNECTION_KEYS = [
  'engineHost',
  'enginePort',
  'engineBaseUrl',
  'engineApiKey',
  'serveBind',
  'servePort',
  'serveBaseUrl'
] as const

export function touchesConnections(patch: Partial<AppSettings>): boolean {
  return CONNECTION_KEYS.some((key) => key in patch)
}

function portFree(port: number, host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer()
    server.once('error', () => resolve(false))
    server.once('listening', () => server.close(() => resolve(true)))
    server.listen(port, host)
  })
}

async function assertPortAvailable(
  port: number,
  host: string,
  owned: boolean,
  issue: 'engine-port-busy' | 'serve-port-busy',
  label: string
): Promise<void> {
  if (owned) return
  const free = await portFree(port, host === '::' ? '::' : host)
  if (!free) {
    throw new ConnectionError(issue, `${label} port ${port} is already in use on ${host}.`)
  }
}

export async function applyConnections(patch: Partial<AppSettings>): Promise<SettingsRecord> {
  const current = await loadSettings()
  const engine = normalizeEngine({
    engineHost: patch.engineHost ?? current.engineHost,
    enginePort: patch.enginePort ?? current.enginePort,
    engineBaseUrl: patch.engineBaseUrl ?? (patch.engineHost || patch.enginePort ? '' : current.engineBaseUrl),
    engineApiKey: patch.engineApiKey ?? current.engineApiKey
  })
  const serve = normalizeServe({
    serveBind: patch.serveBind ?? current.serveBind,
    servePort: patch.servePort ?? current.servePort,
    serveBaseUrl: patch.serveBaseUrl ?? (patch.serveBind || patch.servePort ? '' : current.serveBaseUrl)
  })
  assertDistinctPorts(engine.enginePort, serve.servePort)

  const engineState = engineStatus().state
  const serveState = await serveStatus()
  const engineOwned =
    (engineState === 'running' || engineState === 'starting') &&
    current.enginePort === engine.enginePort &&
    current.engineHost === engine.engineHost
  const serveOwned = serveState.running && current.servePort === serve.servePort && current.serveBind === serve.serveBind
  await assertPortAvailable(engine.enginePort, engine.engineHost, engineOwned, 'engine-port-busy', 'Engine')
  await assertPortAvailable(serve.servePort, serve.serveBind, serveOwned, 'serve-port-busy', 'Serve')

  const engineChanged =
    current.engineHost !== engine.engineHost ||
    current.enginePort !== engine.enginePort ||
    current.engineApiKey !== engine.engineApiKey
  const serveChanged = current.serveBind !== serve.serveBind || current.servePort !== serve.servePort
  const runningModel = engineStatus().modelId

  if (engineChanged && (engineState === 'running' || engineState === 'starting')) await engineStop()
  if (serveChanged && serveState.running) await serveStop()

  const saved = await saveSettings({ ...engine, ...serve })

  if (engineChanged && runningModel && (engineState === 'running' || engineState === 'starting')) {
    await engineStart(runningModel)
  }
  if (serveChanged && serveState.running) await serveStart()
  return saved
}

function say(locale: string, key: string, vars?: Record<string, string | number>): string {
  return translate(normalizeLocale(locale), key, vars)
}

export async function testEngine(): Promise<{ ok: boolean; detail: string }> {
  const settings = await loadSettings()
  const origin = engineOrigin(settings)
  try {
    const headers: Record<string, string> = {}
    const key = settings.engineApiKey?.trim()
    if (key) headers.authorization = `Bearer ${key}`
    const res = await fetch(`${origin}/health`, { headers, signal: AbortSignal.timeout(8000) })
    if (res.ok) return { ok: true, detail: say(settings.locale, 'conn.engineOk', { origin }) }
    return { ok: false, detail: say(settings.locale, 'conn.httpStatus', { status: res.status, text: res.statusText }) }
  } catch {
    return { ok: false, detail: say(settings.locale, 'conn.engineDown', { origin }) }
  }
}

export async function testServe(): Promise<{ ok: boolean; detail: string }> {
  const settings = await loadSettings()
  const origin = serveOrigin(settings)
  try {
    const res = await fetch(`${origin}/health`, { signal: AbortSignal.timeout(8000) })
    if (res.ok) return { ok: true, detail: say(settings.locale, 'conn.serveOk', { origin }) }
    return { ok: false, detail: say(settings.locale, 'conn.httpStatus', { status: res.status, text: res.statusText }) }
  } catch {
    return { ok: false, detail: say(settings.locale, 'conn.serveDown', { origin }) }
  }
}

async function syncRemoteProvider(endpoint: RemoteEndpoint): Promise<void> {
  await saveProvider({
    id: endpoint.id,
    name: endpoint.name,
    kind: 'local',
    baseUrl: endpoint.baseUrl,
    apiKey: endpoint.apiKey,
    enabled: true,
    modelIds: []
  })
}

export async function saveRemote(input: Partial<RemoteEndpoint> & { name: string }): Promise<SettingsRecord> {
  const endpoint = normalizeRemote(input)
  const settings = await loadSettings()
  const list = [...(settings.remoteEndpoints ?? [])]
  const idx = list.findIndex((item) => item.id === endpoint.id)
  if (idx >= 0) list[idx] = endpoint
  else list.push(endpoint)
  await syncRemoteProvider(endpoint)
  const patch: Partial<SettingsRecord> = { remoteEndpoints: list }
  if (settings.activeRemoteId === endpoint.id) {
    patch.remoteUrl = endpoint.baseUrl
    patch.remoteApiKey = endpoint.apiKey
  }
  return saveSettings(patch)
}

export async function removeRemote(id: string): Promise<SettingsRecord> {
  const settings = await loadSettings()
  const list = (settings.remoteEndpoints ?? []).filter((item) => item.id !== id)
  await removeProvider(id)
  const models = (await loadModels()).filter((model) => model.providerId !== id)
  await saveModels(models)
  const patch: Partial<SettingsRecord> = { remoteEndpoints: list }
  if (settings.activeRemoteId === id) {
    patch.activeRemoteId = ''
    patch.backendMode = 'local'
    patch.remoteUrl = ''
    patch.remoteApiKey = ''
    patch.defaultModelId = 'rosa-local'
    patch.lastModelId = 'rosa-local'
  }
  return saveSettings(patch)
}

async function remoteById(id: string): Promise<RemoteEndpoint> {
  const settings = await loadSettings()
  const found = (settings.remoteEndpoints ?? []).find((item) => item.id === id)
  if (!found) throw new Error('That remote endpoint is not saved.')
  return found
}

export async function listRemoteModels(id: string): Promise<{ id: string; name?: string }[]> {
  const endpoint = await remoteById(id)
  await syncRemoteProvider(endpoint)
  const models = await discoverModels(endpoint.id)
  for (const model of models) {
    await saveModel({
      id: `${endpoint.id}:${model.id}`,
      name: `${endpoint.name} · ${model.name || model.id}`,
      providerId: endpoint.id
    })
  }
  return models
}

export async function testRemote(
  id: string
): Promise<{ ok: boolean; detail: string; models?: { id: string; name?: string }[] }> {
  try {
    const endpoint = await remoteById(id)
    const t0 = Date.now()
    const headers: Record<string, string> = {}
    if (endpoint.apiKey) headers.authorization = `Bearer ${endpoint.apiKey}`
    const res = await fetch(`${endpoint.baseUrl.replace(/\/$/, '')}/models`, {
      headers,
      signal: AbortSignal.timeout(15000)
    })
    const settings = await loadSettings()
    if (!res.ok) {
      return { ok: false, detail: say(settings.locale, 'conn.httpStatus', { status: res.status, text: res.statusText }) }
    }
    const models = await listRemoteModels(id)
    const ms = Date.now() - t0
    return {
      ok: true,
      detail: models.length
        ? say(settings.locale, 'conn.remoteOk', { count: models.length, ms })
        : say(settings.locale, 'conn.remoteNoModels', { ms }),
      models
    }
  } catch {
    const settings = await loadSettings()
    return { ok: false, detail: say(settings.locale, 'conn.remoteDown') }
  }
}

export async function selectRemote(id: string): Promise<SettingsRecord> {
  const endpoint = await remoteById(id)
  await syncRemoteProvider(endpoint)
  const models = await listRemoteModels(id).catch(() => [])
  const first = models[0] ? `${endpoint.id}:${models[0].id}` : ''
  return saveSettings({
    backendMode: 'remote',
    activeRemoteId: endpoint.id,
    remoteUrl: endpoint.baseUrl,
    remoteApiKey: endpoint.apiKey,
    defaultModelId: first || endpoint.id,
    lastModelId: first || endpoint.id
  })
}

export async function selectLocal(): Promise<SettingsRecord> {
  return saveSettings({
    backendMode: 'local',
    activeRemoteId: '',
    defaultModelId: 'rosa-local',
    lastModelId: 'rosa-local'
  })
}

export { engineChatKey }
