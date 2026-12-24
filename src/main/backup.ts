/**
 * Backup/restore of Rosa stores. API keys are included because the file stays local.
 */
import { promises as fsp } from 'node:fs'
import * as net from 'node:net'
import * as path from 'node:path'
import {
  loadCustomTools,
  loadInstalledModels,
  loadMemory,
  loadModels,
  loadProviders,
  loadSettings,
  loadSkillState,
  loadTools,
  rosaRoot,
  saveCustomTools,
  saveInstalledModels,
  saveMemory,
  saveModels,
  saveProviders,
  saveSettings,
  saveSkillState,
  saveTools
} from './store'
import { errMsg } from './logger'
import { findServerBinary } from './engine'
import { writeFileAtomic } from '../shared/atomic-write'
import { modelsDir } from './paths'

const BACKUP_FILE = 'rosa-backup.json'
const BACKUP_VERSION = 2

interface BackupPayload {
  version: number
  exportedAt: number
  settings: unknown
  providers: unknown
  models: unknown
  profiles: unknown
  memory: unknown
  tools: unknown
  skills: unknown
  customTools: unknown
  skillFiles: Record<string, string>
  installedModels: unknown
}

async function collectProfiles(): Promise<unknown[]> {
  const { listProfileIds, loadProfile } = await import('./store')
  const ids = await listProfileIds()
  const out: unknown[] = []
  for (const id of ids) {
    const p = await loadProfile(id)
    if (p) out.push(p)
  }
  return out
}

async function collectSkillFiles(): Promise<Record<string, string>> {
  const root = path.join(rosaRoot(), 'skills')
  const out: Record<string, string> = {}
  async function walk(dir: string): Promise<void> {
    let entries
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) await walk(full)
      else if (entry.isFile() && entry.name === 'SKILL.md') {
        const rel = path.relative(root, full).replace(/\\/g, '/')
        out[rel] = await fsp.readFile(full, 'utf8')
      }
    }
  }
  await walk(root)
  return out
}

export async function exportBackup(dir: string): Promise<string> {
  const payload: BackupPayload = {
    version: BACKUP_VERSION,
    exportedAt: Date.now(),
    settings: await loadSettings(),
    providers: await loadProviders(),
    models: await loadModels(),
    profiles: await collectProfiles(),
    memory: await loadMemory(),
    tools: await loadTools(),
    skills: await loadSkillState(),
    customTools: await loadCustomTools(),
    skillFiles: await collectSkillFiles(),
    installedModels: await loadInstalledModels()
  }
  await fsp.mkdir(dir, { recursive: true })
  const filePath = path.join(dir, BACKUP_FILE)
  await writeFileAtomic(filePath, JSON.stringify(payload, null, 2))
  return filePath
}

export async function importBackup(filePath: string): Promise<void> {
  const raw = await fsp.readFile(filePath, 'utf8')
  const data = JSON.parse(raw) as Partial<BackupPayload> & { version?: number }
  if (typeof data !== 'object' || data === null || (data.version !== 1 && data.version !== 2)) {
    throw new Error('Not a valid Rosa backup file (version mismatch)')
  }
  if (data.settings) await saveSettings(data.settings as Record<string, unknown>)
  if (Array.isArray(data.providers)) await saveProviders(data.providers as never[])
  if (Array.isArray(data.models)) await saveModels(data.models as never[])
  if (Array.isArray(data.tools)) await saveTools(data.tools as never[])
  if (data.memory) await saveMemory(data.memory as never)
  if (data.skills) await saveSkillState(data.skills as never)
  if (Array.isArray(data.customTools)) await saveCustomTools(data.customTools as never[])
  if (Array.isArray(data.installedModels)) await saveInstalledModels(data.installedModels as never[])
  if (data.skillFiles && typeof data.skillFiles === 'object') {
    const root = path.join(rosaRoot(), 'skills')
    for (const [rel, text] of Object.entries(data.skillFiles)) {
      if (rel.includes('..') || !rel.endsWith('SKILL.md')) continue
      const dest = path.join(root, rel)
      await fsp.mkdir(path.dirname(dest), { recursive: true })
      await writeFileAtomic(dest, text)
    }
  }
  if (Array.isArray(data.profiles)) {
    const { saveProfile } = await import('./store')
    for (const p of data.profiles) {
      const profile = p as { id?: string }
      if (profile && typeof profile.id === 'string') await saveProfile(profile as never)
    }
  }
}

export interface DiagnosticCheck {
  name: string
  ok: boolean
  detail: string
}

function portFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.createServer()
    s.once('error', () => resolve(false))
    s.once('listening', () => s.close(() => resolve(true)))
    s.listen(port, '127.0.0.1')
  })
}

export async function diagnostics(): Promise<{ ok: boolean; checks: DiagnosticCheck[] }> {
  const checks: DiagnosticCheck[] = []
  const add = (name: string, ok: boolean, detail: string): void => {
    checks.push({ name, ok, detail })
  }

  try {
    await loadSettings()
    add('Settings', true, 'settings.json readable')
  } catch (err) {
    add('Settings', false, errMsg(err))
  }

  try {
    const probe = path.join(rosaRoot(), 'sessions', '.write-probe')
    await fsp.mkdir(path.dirname(probe), { recursive: true })
    await fsp.writeFile(probe, 'ok', 'utf8')
    await fsp.rm(probe, { force: true })
    add('Sessions directory', true, 'writable')
  } catch (err) {
    add('Sessions directory', false, errMsg(err))
  }

  try {
    const dir = modelsDir()
    await fsp.mkdir(dir, { recursive: true })
    const files = await fsp.readdir(dir)
    add('Models directory', true, `${dir} (${files.filter((f) => f.endsWith('.gguf')).length} GGUF files)`)
  } catch (err) {
    add('Models directory', false, errMsg(err))
  }

  try {
    const binary = await findServerBinary()
    add('Engine binary', !!binary, binary ?? 'llama-server not found — install the engine from Models')
  } catch (err) {
    add('Engine binary', false, errMsg(err))
  }

  try {
    const settings = await loadSettings()
    const free = await portFree(settings.servePort)
    add('Serve port', free, free ? `${settings.servePort} is free` : `${settings.servePort} already in use`)
  } catch (err) {
    add('Serve port', false, errMsg(err))
  }

  try {
    const [providers, settings, installed] = await Promise.all([loadProviders(), loadSettings(), loadInstalledModels()])
    const enabled = providers.filter((p) => p.enabled && (p.apiKey ?? '').length > 0)
    const ok = enabled.length > 0 || installed.length > 0 || settings.defaultModelId === 'rosa-local'
    add('Chat target', ok, ok ? 'A local model or a provider is ready' : 'Install a local model or add a provider key')
  } catch (err) {
    add('Chat target', false, errMsg(err))
  }

  return { ok: checks.every((c) => c.ok), checks }
}
