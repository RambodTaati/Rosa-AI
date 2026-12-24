/**
 * Rosa main-process persistence layer.
 *
 * All data lives under <install>/data as JSON files. Writes use a unique temp
 * file, retry rename on Windows lock errors, and serialize per path.
 */
import { promises as fs } from 'node:fs'
import { randomUUID } from 'node:crypto'
import * as path from 'node:path'
import type {
  AppSettings,
  CustomTool,
  InstalledModel,
  MemoryEntry,
  Profile,
  ProviderConfig,
  SavedModel,
  Session,
  ToolsetStatus,
  UserProfileMemory
} from '../shared/types'
import { BUNDLED_TOOLS, CLOUD_PROVIDERS, DEFAULT_SOUL, ROSA_ENGINE_PORT, ROSA_SERVE_PORT } from '../shared/types'
import { defaultConnections, withConnections } from '../shared/connection'
import { DEFAULT_HUB_REPO } from '../shared/community'
import { normalizeLocale, type Locale } from '../shared/locale'
import { enqueuePath, writeFileAtomic } from '../shared/atomic-write'
import { dataDir, modelsDir, workspaceDir } from './paths'
import { assertSessionId, callSite, trashSessionFiles } from './session-trash'

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

export function rosaRoot(): string {
  return dataDir()
}

const file = (...parts: string[]): string => path.join(rosaRoot(), ...parts)

const SESSIONS_DIR = (): string => file('sessions')
const PROFILES_DIR = (): string => file('profiles')

export async function ensureDirs(): Promise<void> {
  await fs.mkdir(SESSIONS_DIR(), { recursive: true })
  await fs.mkdir(PROFILES_DIR(), { recursive: true })
  await fs.mkdir(modelsDir(), { recursive: true })
  await fs.mkdir(file('skills'), { recursive: true })
  await fs.mkdir(file('logs'), { recursive: true })
  await fs.mkdir(file('todos'), { recursive: true })
  await fs.mkdir(file('tools'), { recursive: true })
  await fs.mkdir(workspaceDir(), { recursive: true })
}

// ---------------------------------------------------------------------------
// Low-level JSON helpers
// ---------------------------------------------------------------------------

export async function readJson<T>(f: string, fallback: T): Promise<T> {
  try {
    const raw = await fs.readFile(f, 'utf8')
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

export async function writeJsonNow(f: string, data: unknown): Promise<void> {
  await writeFileAtomic(f, JSON.stringify(data, null, 2), { queue: false })
}

export async function writeJson(f: string, data: unknown): Promise<void> {
  await writeFileAtomic(f, JSON.stringify(data, null, 2))
}

export function withFileLock<T>(f: string, task: () => Promise<T>): Promise<T> {
  return enqueuePath(f, task)
}

async function exists(f: string): Promise<boolean> {
  try {
    await fs.access(f)
    return true
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export function defaultSettings(): AppSettings {
  return {
    theme: 'light',
    locale: 'fa',
    backendMode: 'local',
    remoteUrl: '',
    remoteApiKey: '',
    defaultModelId: '',
    lastModelId: '',
    enginePort: ROSA_ENGINE_PORT,
    engineHost: defaultConnections().engineHost,
    engineBaseUrl: defaultConnections().engineBaseUrl,
    engineApiKey: '',
    modelsDir: modelsDir(),
    llamaServerPath: '',
    servePort: ROSA_SERVE_PORT,
    serveBind: defaultConnections().serveBind,
    serveBaseUrl: defaultConnections().serveBaseUrl,
    remoteEndpoints: [],
    activeRemoteId: '',
    sendTemperature: 0.7,
    sendMaxTokens: 4096,
    systemPrompt: '',
    firstRunComplete: false,
    agentMode: true,
    approvalPolicy: 'never',
    workspaceDir: workspaceDir(),
    learnFromChats: true,
    continuousLearning: false,
    contextLength: 0,
    gpuLayers: -1,
    hfToken: '',
    textDirection: 'auto',
    searchApiKey: '',
    syncNotifications: true,
    autoResumeInterrupted: true,
    hubRepo: DEFAULT_HUB_REPO,
    shareSuggestions: 'ask'
  }
}

const SETTINGS_FILE = (): string => file('settings.json')

/** Settings may carry extra runtime fields (e.g. serveApiKey); keep them loose. */
export type SettingsRecord = AppSettings & Record<string, unknown>

function pinOwnedPaths(settings: SettingsRecord): SettingsRecord {
  settings.modelsDir = modelsDir()
  settings.workspaceDir = workspaceDir()
  return settings
}

export async function loadSettings(): Promise<SettingsRecord> {
  const saved = await readJson<Partial<SettingsRecord>>(SETTINGS_FILE(), {})
  const merged = pinOwnedPaths(withConnections({ ...defaultSettings(), ...saved }) as SettingsRecord)
  if (merged.textDirection !== 'rtl' && merged.textDirection !== 'ltr') merged.textDirection = 'auto'
  if (typeof merged.searchApiKey !== 'string') merged.searchApiKey = ''
  if (typeof merged.lastModelId !== 'string') merged.lastModelId = ''
  if (typeof merged.syncNotifications !== 'boolean') merged.syncNotifications = true
  if (typeof merged.autoResumeInterrupted !== 'boolean') merged.autoResumeInterrupted = true
  merged.locale = normalizeLocale(merged.locale)
  if (typeof merged.hubRepo !== 'string' || !merged.hubRepo.trim() || merged.hubRepo.includes('<')) merged.hubRepo = DEFAULT_HUB_REPO
  if (merged.shareSuggestions !== 'off') merged.shareSuggestions = 'ask'
  return merged
}

export async function currentLocale(): Promise<Locale> {
  return normalizeLocale((await loadSettings()).locale)
}

/** Locale stored beside peer and run files. Missing settings stay Persian. */
export async function readLocaleFromRoot(root: string): Promise<Locale> {
  try {
    const raw = JSON.parse(await fs.readFile(path.join(root, 'settings.json'), 'utf8')) as { locale?: unknown }
    return normalizeLocale(raw.locale)
  } catch {
    return 'fa'
  }
}

export async function saveSettings(patch: Partial<SettingsRecord>): Promise<SettingsRecord> {
  const next = pinOwnedPaths(withConnections({ ...(await loadSettings()), ...patch }) as SettingsRecord)
  next.locale = normalizeLocale(next.locale)
  await writeJson(SETTINGS_FILE(), next)
  return next
}

// ---------------------------------------------------------------------------
// Providers + saved models
// ---------------------------------------------------------------------------

const PROVIDERS_FILE = (): string => file('providers.json')
const MODELS_FILE = (): string => file('models.json')

/** Seed well-known cloud providers (disabled, no keys) on first run. */
export async function loadProviders(): Promise<ProviderConfig[]> {
  const f = PROVIDERS_FILE()
  if (!(await exists(f))) {
    const seed: ProviderConfig[] = CLOUD_PROVIDERS.map((c) => ({
      id: c.id,
      name: c.name,
      kind: 'cloud',
      baseUrl: c.baseUrl,
      apiKey: '',
      anthropicStyle: c.anthropic === true,
      enabled: false,
      modelIds: []
    }))
    await writeJson(f, seed)
    return seed
  }
  return readJson<ProviderConfig[]>(f, [])
}

export async function saveProviders(list: ProviderConfig[]): Promise<void> {
  await writeJson(PROVIDERS_FILE(), list)
}

export async function loadModels(): Promise<SavedModel[]> {
  return readJson<SavedModel[]>(MODELS_FILE(), [])
}

export async function saveModels(list: SavedModel[]): Promise<void> {
  await writeJson(MODELS_FILE(), list)
}

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------

export const sessionFile = (id: string): string => path.join(SESSIONS_DIR(), `${id}.json`)

export async function listSessionIds(): Promise<string[]> {
  try {
    const entries = await fs.readdir(SESSIONS_DIR())
    return entries.filter((e) => e.endsWith('.json')).map((e) => e.slice(0, -'.json'.length))
  } catch {
    return []
  }
}

export async function loadSession(id: string): Promise<Session | null> {
  return readJson<Session | null>(sessionFile(id), null)
}

async function indexSavedSession(s: Session): Promise<void> {
  try {
    const { indexSession } = await import('./session-index')
    indexSession(s)
  } catch {
    /* the index opens at startup */
  }
}

export async function saveSession(s: Session): Promise<void> {
  await writeJson(sessionFile(s.id), s)
  await indexSavedSession(s)
}

export async function saveSessionNow(s: Session): Promise<void> {
  await writeJsonNow(sessionFile(s.id), s)
  await indexSavedSession(s)
}

export async function deleteSessionFile(id: string, reason = 'session file removed', site = callSite()): Promise<void> {
  assertSessionId(id)
  const target = sessionFile(id)
  await withFileLock(target, async () => {
    await trashSessionFiles(rosaRoot(), [id], reason, site)
  })
  try {
    const { removeIndexedSession } = await import('./session-index')
    removeIndexedSession(id)
  } catch {
    /* the index opens at startup */
  }
}

export async function loadAllSessions(): Promise<Session[]> {
  const ids = await listSessionIds()
  const out: Session[] = []
  for (const id of ids) {
    const s = await loadSession(id)
    if (s) out.push(s)
  }
  return out
}

// ---------------------------------------------------------------------------
// Profiles
// ---------------------------------------------------------------------------

const profileFile = (id: string): string => path.join(PROFILES_DIR(), `${id}.json`)
const soulFile = (id: string): string => path.join(PROFILES_DIR(), `${id}.soul.md`)
const ACTIVE_FILE = (): string => path.join(PROFILES_DIR(), 'active.json')

export async function listProfileIds(): Promise<string[]> {
  try {
    const entries = await fs.readdir(PROFILES_DIR())
    return entries.filter((e) => e.endsWith('.json') && e !== 'active.json').map((e) => e.slice(0, -'.json'.length))
  } catch {
    return []
  }
}

export async function loadProfile(id: string): Promise<Profile | null> {
  return readJson<Profile | null>(profileFile(id), null)
}

export async function saveProfile(p: Profile): Promise<void> {
  await writeJson(profileFile(p.id), p)
  // Mirror the soul to a readable markdown file as well.
  await writeText(soulFile(p.id), p.soul)
}

export async function deleteProfileFiles(id: string): Promise<void> {
  try {
    await fs.rm(profileFile(id), { force: true })
    await fs.rm(soulFile(id), { force: true })
  } catch {
    /* ignore */
  }
}

export async function loadSoulFile(id: string): Promise<string | null> {
  return readText(soulFile(id))
}

export async function loadActiveProfileId(): Promise<string | null> {
  const data = await readJson<{ id?: string }>(ACTIVE_FILE(), {})
  return data.id ?? null
}

export async function saveActiveProfileId(id: string): Promise<void> {
  await writeJson(ACTIVE_FILE(), { id })
}

// ---------------------------------------------------------------------------
// Memory / tools / skills / schedules / gateways / installed models
// ---------------------------------------------------------------------------

export interface MemoryStore {
  entries: MemoryEntry[]
  userProfile: UserProfileMemory
}

const MEMORY_FILE = (): string => file('memory.json')
const TOOLS_FILE = (): string => file('tools.json')
const SKILLS_FILE = (): string => file('skills.json')
const CUSTOM_TOOLS_FILE = (): string => file('custom-tools.json')
const INSTALLED_FILE = (): string => file('installed-models.json')

export interface SkillState {
  enabled: string[]
  seeded?: boolean
}

export async function loadMemory(): Promise<MemoryStore> {
  return readJson<MemoryStore>(MEMORY_FILE(), { entries: [], userProfile: { text: '', updatedAt: 0 } })
}

export async function saveMemory(m: MemoryStore): Promise<void> {
  await writeJson(MEMORY_FILE(), m)
}

export async function loadTools(): Promise<ToolsetStatus[]> {
  const f = TOOLS_FILE()
  if (!(await exists(f))) {
    await writeJson(f, BUNDLED_TOOLS)
    return [...BUNDLED_TOOLS]
  }
  const saved = await readJson<ToolsetStatus[]>(f, [])
  // Merge: keep bundled tools even if the file predates one.
  const byId = new Map(saved.map((t) => [t.id, t]))
  for (const t of BUNDLED_TOOLS) if (!byId.has(t.id)) byId.set(t.id, { ...t })
  return [...byId.values()]
}

export async function saveTools(list: ToolsetStatus[]): Promise<void> {
  await writeJson(TOOLS_FILE(), list)
}

export async function loadSkillState(): Promise<SkillState> {
  const raw = await readJson<SkillState & { installed?: string[] }>(SKILLS_FILE(), { enabled: [] })
  const enabled = Array.isArray(raw.enabled) ? raw.enabled : []
  return { enabled, seeded: raw.seeded === true }
}

export async function saveSkillState(s: SkillState): Promise<void> {
  await writeJson(SKILLS_FILE(), s)
}

export async function loadCustomTools(): Promise<CustomTool[]> {
  const dir = file('tools')
  try {
    const names = await fs.readdir(dir)
    const fromFiles: CustomTool[] = []
    for (const name of names) {
      if (!name.endsWith('.json')) continue
      const tool = await readJson<CustomTool | null>(path.join(dir, name), null)
      if (tool?.name) fromFiles.push(tool)
    }
    if (fromFiles.length) return fromFiles
  } catch {
    /* fall back to the legacy list */
  }
  return readJson<CustomTool[]>(CUSTOM_TOOLS_FILE(), [])
}

export async function saveCustomTools(list: CustomTool[]): Promise<void> {
  await writeJson(CUSTOM_TOOLS_FILE(), list)
  const dir = file('tools')
  await fs.mkdir(dir, { recursive: true })
  const keep = new Set(list.map((tool) => `${tool.name}.json`))
  for (const tool of list) {
    await writeJson(path.join(dir, `${tool.name}.json`), tool)
    await writeFileAtomic(path.join(dir, `${tool.name}.template`), tool.template)
  }
  try {
    for (const name of await fs.readdir(dir)) {
      if ((name.endsWith('.json') || name.endsWith('.template')) && !keep.has(name.replace(/\.template$/, '.json'))) {
        await fs.rm(path.join(dir, name), { force: true })
      }
    }
  } catch {
    /* directory is created above */
  }
}

export async function loadInstalledModels(): Promise<InstalledModel[]> {
  return readJson<InstalledModel[]>(INSTALLED_FILE(), [])
}

export async function saveInstalledModels(list: InstalledModel[]): Promise<void> {
  await writeJson(INSTALLED_FILE(), list)
}

// ---------------------------------------------------------------------------
// Plain-text helpers (soul.md)
// ---------------------------------------------------------------------------

export async function writeText(f: string, text: string): Promise<void> {
  await writeFileAtomic(f, text)
}

export async function readText(f: string): Promise<string | null> {
  try {
    return await fs.readFile(f, 'utf8')
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------

/** Create directories + defaults. Must run after app is ready. */
export async function initStore(): Promise<void> {
  await ensureDirs()
  if (!(await exists(SETTINGS_FILE()))) await writeJson(SETTINGS_FILE(), defaultSettings())
  await loadProviders() // seeds cloud providers
  await loadTools() // seeds bundled tools
  // Ensure at least one profile with the default soul.
  const ids = await listProfileIds()
  if (ids.length === 0) {
    const profile: Profile = { id: randomUUID(), name: 'Default', createdAt: Date.now(), soul: DEFAULT_SOUL }
    await saveProfile(profile)
    await saveActiveProfileId(profile.id)
  } else if (!(await loadActiveProfileId())) {
    await saveActiveProfileId(ids[0])
  }
}
