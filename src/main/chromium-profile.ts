/**
 * Chromium owns several names in the userData root, including Sessions.
 * On Windows that name is the same folder as Rosa's chat directory `sessions`.
 * Keep the Chromium profile in <data>/chromium and move only Chromium's own
 * files out of <data>. Rosa folders stay where they are.
 */
import { existsSync, mkdirSync, readdirSync, renameSync, rmdirSync, statSync } from 'node:fs'
import * as path from 'node:path'

/** Files and folders Rosa stores directly in <data>. Never moved into the Chromium profile. */
export const ROSA_DATA_NAMES = new Set([
  'sessions',
  'sessions.db',
  'sessions.db-wal',
  'sessions.db-shm',
  'settings.json',
  'providers.json',
  'models.json',
  'memory.json',
  'MEMORY.md',
  'USER.md',
  'workspaces.json',
  'profiles',
  'skills',
  'skills.json',
  'tools',
  'tools.json',
  'custom-tools.json',
  'installed-models.json',
  'logs',
  'crashDumps',
  'temp',
  'workspace',
  'migration.json',
  'todos',
  'trash',
  'backups',
  'peers.json',
  'sync-log.json',
  'sync-origin.json',
  'learn-sandbox',
  'prompt-cache',
  'bin',
  'chromium'
])

/**
 * Chromium and Electron profile entries. Unknown names stay in <data> so a
 * Rosa folder that is missing from the allowlist is never treated as profile data.
 * `sessions` is omitted on purpose: Windows maps it onto Rosa's chat folder.
 */
export const CHROMIUM_PROFILE_NAMES = new Set([
  'Local State',
  'Local Storage',
  'Session Storage',
  'Preferences',
  'Secure Preferences',
  'Cache',
  'Code Cache',
  'GPUCache',
  'GPUPersistentCache',
  'DawnCache',
  'DawnGraphiteCache',
  'DawnWebGPUCache',
  'GrShaderCache',
  'ShaderCache',
  'GraphiteDawnCache',
  'blob_storage',
  'databases',
  'IndexedDB',
  'File System',
  'Service Worker',
  'WebStorage',
  'SharedStorage',
  'Shared Dictionary',
  'Network',
  'Network Persistent State',
  'Cookies',
  'Cookies-journal',
  'Trust Tokens',
  'Trust Tokens-journal',
  'TransportSecurity',
  'Reporting and NEL',
  'OriginTrials',
  'DIPS',
  'QuotaManager',
  'QuotaManager-journal',
  'Dictionaries',
  'Crashpad',
  'Crash Reports',
  'BrowserMetrics',
  'BrowserMetrics-spare.pma',
  'LOCK',
  'lockfile',
  'SingletonLock',
  'SingletonCookie',
  'SingletonSocket',
  'DevToolsActivePort',
  'declarative_performance_observer.db',
  'first_party_sets.db',
  'heavy_ad_intervention_opt_out.db',
  'previews_opt_out.db',
  'VideoDecodeStats',
  'shared_proto_db',
  'Extension State',
  'Extensions',
  'Sync Data',
  'Web Data',
  'History',
  'Favicons',
  'Top Sites',
  'Login Data',
  'Bookmarks',
  'Visited Links',
  'Media History',
  'Platform Notifications',
  'BudgetDatabase',
  'GCM Store',
  'Feature Engagement Tracker',
  'optimization_guide_hint_cache_store',
  'Safe Browsing',
  'Certificate Revocation Lists',
  'SCT Auditing Pending Reports',
  'Download Service',
  'commerce_subscription_db',
  'discount_infos_db',
  'parcel_tracking_db',
  'AutofillStrikeDatabase',
  'AutofillAiModelCache',
  'Segmentation Platform',
  'Site Characteristics Database',
  'Storage',
  'InterestGroups',
  'Private Aggregation',
  'Attribution Reporting',
  'TrustTokenKeyCommitments',
  'PersistentOriginTrials',
  'Shared Dictionary'
])

const ROSA_DATA_NAMES_LOWER = new Set([...ROSA_DATA_NAMES].map((name) => name.toLowerCase()))
const CHROMIUM_PROFILE_NAMES_LOWER = new Set([...CHROMIUM_PROFILE_NAMES].map((name) => name.toLowerCase()))

export function chromiumProfileDir(dataDir: string): string {
  return path.join(dataDir, 'chromium')
}

function isRosaDataName(name: string): boolean {
  return ROSA_DATA_NAMES_LOWER.has(name.toLowerCase())
}

function chromiumStem(name: string): string {
  return name.replace(/-(journal|wal|shm)$/i, '')
}

/** True only for Chromium profile files. Rosa names, including `sessions`, stay put. */
export function isChromiumProfileEntry(name: string): boolean {
  if (!name || name === '.' || name === '..') return false
  if (isRosaDataName(name)) return false
  if (name.toLowerCase() === 'sessions') return false
  const lower = name.toLowerCase()
  if (CHROMIUM_PROFILE_NAMES_LOWER.has(lower)) return true
  return CHROMIUM_PROFILE_NAMES_LOWER.has(chromiumStem(name).toLowerCase())
}

function mergeWithoutOverwrite(from: string, to: string): void {
  if (!existsSync(from)) return
  if (!existsSync(to)) {
    try {
      renameSync(from, to)
    } catch {
      /* a locked file can move on the next start */
    }
    return
  }
  let fromDir = false
  let toDir = false
  try {
    fromDir = statSync(from).isDirectory()
    toDir = statSync(to).isDirectory()
  } catch {
    return
  }
  if (!fromDir || !toDir) return
  for (const name of readdirSync(from)) {
    mergeWithoutOverwrite(path.join(from, name), path.join(to, name))
  }
  try {
    if (readdirSync(from).length === 0) rmdirSync(from)
  } catch {
    /* leftover copies stay until a later start */
  }
}

/**
 * Move Rosa folders that an older migration placed under <data>/chromium
 * back into <data>. Existing destination files are kept.
 */
export function restoreRosaDataFromChromium(dataDir: string, profileDir = chromiumProfileDir(dataDir)): string[] {
  if (!existsSync(profileDir)) return []
  const restored: string[] = []
  for (const name of readdirSync(profileDir)) {
    if (!isRosaDataName(name) || name.toLowerCase() === 'chromium') continue
    const from = path.join(profileDir, name)
    const to = path.join(dataDir, name)
    const destExisted = existsSync(to)
    mergeWithoutOverwrite(from, to)
    if (!destExisted || existsSync(to)) restored.push(name)
  }
  return restored
}

/** Move Chromium profile entries out of the Rosa data root. Existing destination files stay. */
export function migrateChromiumProfile(dataDir: string, profileDir = chromiumProfileDir(dataDir)): string[] {
  mkdirSync(profileDir, { recursive: true })
  if (!existsSync(dataDir)) return []
  const moved: string[] = []
  for (const name of readdirSync(dataDir)) {
    if (!isChromiumProfileEntry(name)) continue
    const from = path.join(dataDir, name)
    const to = path.join(profileDir, name)
    if (existsSync(to)) continue
    try {
      if (!statSync(from)) continue
      renameSync(from, to)
      moved.push(name)
    } catch {
      /* a locked profile file can move on the next start */
    }
  }
  restoreRosaDataFromChromium(dataDir, profileDir)
  return moved
}
