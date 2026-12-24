/**
 * One-time copy from the old AppData / Local AppData / Documents locations
 * into <root>/data, <root>/engine and <root>/models. Legacy folders stay.
 *
 * %LOCALAPPDATA%\Rosa is the same folder as %LOCALAPPDATA%\rosa on Windows.
 * That tree also holds the old Hermes app. Only components\engine is read.
 */
import { promises as fs, realpathSync } from 'node:fs'
import * as path from 'node:path'
import {
  isExternalLibrary,
  isInsideRoot,
  legacyDataDir,
  legacyEngineDir,
  legacyModelsCandidates,
  legacyUserDataDir,
  rewritePrefix,
  type InstallLayout
} from '../shared/install-layout'
import type { InstalledModel, SavedModel } from '../shared/types'
import { withoutForeignLocalFlag } from '../shared/chat-model'
import { writeFileAtomic } from '../shared/atomic-write'

const MARKER = 'migration.json'
const USEFUL_PROFILE = ['Local Storage', 'Session Storage', 'Preferences']

export interface MigrationSources {
  dataDirs: string[]
  profileDirs: string[]
  engineDir: string
  modelsDirs: string[]
  workspaceDirs: string[]
}

export interface MigrationResult {
  migrated: boolean
  sources: string[]
}

async function exists(target: string): Promise<boolean> {
  try {
    await fs.access(target)
    return true
  } catch {
    return false
  }
}

async function copyMissing(src: string, dest: string): Promise<void> {
  const st = await fs.stat(src)
  if (st.isDirectory()) {
    await fs.mkdir(dest, { recursive: true })
    const entries = await fs.readdir(src)
    for (const name of entries) {
      await copyMissing(path.join(src, name), path.join(dest, name))
    }
    return
  }
  if (await exists(dest)) return
  await fs.mkdir(path.dirname(dest), { recursive: true })
  await fs.copyFile(src, dest)
}

function sameVolume(a: string, b: string): boolean {
  if (process.platform === 'win32') {
    return path.parse(path.resolve(a)).root.toLowerCase() === path.parse(path.resolve(b)).root.toLowerCase()
  }
  return true
}

async function moveOrCopy(src: string, dest: string): Promise<void> {
  if (await exists(dest)) return
  await fs.mkdir(path.dirname(dest), { recursive: true })
  if (sameVolume(src, dest)) {
    try {
      await fs.rename(src, dest)
      return
    } catch {
      /* cross-device or a lock; copy instead */
    }
  }
  const st = await fs.stat(src)
  if (st.isDirectory()) await copyMissing(src, dest)
  else await fs.copyFile(src, dest)
}

async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8')) as T
  } catch {
    return fallback
  }
}

/** Expand 8.3 short names and mixed slashes so a Windows path compares as the same folder. */
export function canonicalPath(value: string): string {
  const resolved = path.resolve(value)
  try {
    return realpathSync.native(resolved)
  } catch {
    const parent = path.dirname(resolved)
    if (parent === resolved) return resolved
    return path.join(canonicalPath(parent), path.basename(resolved))
  }
}

function sameFolder(a: string, b: string): boolean {
  const left = canonicalPath(a).replace(/[\\/]+$/, '').toLowerCase()
  const right = canonicalPath(b).replace(/[\\/]+$/, '').toLowerCase()
  return left === right
}

function rewriteModel(model: InstalledModel, fromDirs: string[], toDir: string, root: string): InstalledModel {
  const modelPath = canonicalPath(model.path)
  const rootPath = canonicalPath(root)
  if (model.storage === 'inplace' && !fromDirs.some((dir) => isInsideRoot(canonicalPath(dir), modelPath))) return model
  if (!isInsideRoot(rootPath, modelPath) && !fromDirs.some((dir) => isInsideRoot(canonicalPath(dir), modelPath))) return model
  const rewrite = (value?: string): string | undefined => {
    if (!value) return value
    let next = canonicalPath(value)
    for (const dir of fromDirs) next = rewritePrefix(next, canonicalPath(dir), toDir)
    return next
  }
  return {
    ...model,
    path: rewrite(model.path) ?? model.path,
    files: model.files?.map((file) => rewrite(file) ?? file),
    mmprojPath: rewrite(model.mmprojPath),
    draftPath: rewrite(model.draftPath)
  }
}

export function defaultMigrationSources(input: {
  platform: string
  home: string
  appData?: string
  localAppData?: string
  xdgDataHome?: string
  documents?: string
  savedModelsDir?: string
}): MigrationSources {
  const profile = legacyUserDataDir(input)
  const data = legacyDataDir(input)
  const profiles = [profile]
  const dataDirs = [data]
  if (input.platform === 'linux') {
    profiles.push(path.join(input.home, '.config', 'Rosa'))
    dataDirs.push(path.join(input.home, '.config', 'Rosa', 'rosa'))
  }
  const modelsDirs = legacyModelsCandidates({ ...input, documents: input.documents?.trim() || path.join(input.home, 'Documents') })
  if (input.platform === 'win32') {
    const local = input.localAppData?.trim()
    if (local) {
      dataDirs.push(path.join(local, 'Rosa AI', 'data'))
      modelsDirs.push(path.join(local, 'Rosa AI', 'models'))
      dataDirs.push(path.join(local, 'Programs', 'Rosa', 'data'))
      modelsDirs.push(path.join(local, 'Programs', 'Rosa', 'models'))
    }
  }
  if (input.platform === 'linux') {
    dataDirs.push(path.join(input.home, '.local', 'share', 'rosa-ai', 'data'))
    modelsDirs.push(path.join(input.home, '.local', 'share', 'rosa-ai', 'models'))
    dataDirs.push(path.join(input.home, 'rosa', 'data'))
    modelsDirs.push(path.join(input.home, 'rosa', 'models'))
  }
  const docs = input.documents?.trim() || path.join(input.home, 'Documents')
  return {
    dataDirs,
    profileDirs: profiles,
    engineDir: legacyEngineDir(input),
    modelsDirs,
    workspaceDirs: [path.join(docs, 'rosa-workspace'), path.join(input.home, 'Documents', 'rosa-workspace')]
  }
}

export async function migrateLegacyData(layout: InstallLayout, sources: MigrationSources): Promise<MigrationResult> {
  const marker = path.join(layout.data, MARKER)
  const settingsFile = path.join(layout.data, 'settings.json')
  // A marker from an earlier empty run must not hide data that later appears in a previous install folder.
  if ((await exists(marker)) && (await exists(settingsFile))) return { migrated: false, sources: [] }

  const alreadyNew = await exists(settingsFile)
  const used: string[] = []

  if (!alreadyNew) {
    for (const dir of sources.dataDirs) {
      if (!(await exists(dir))) continue
      if (sameFolder(dir, layout.data)) continue
      await copyMissing(dir, layout.data)
      used.push(canonicalPath(dir))
    }
    for (const profile of sources.profileDirs) {
      if (!(await exists(profile))) continue
      for (const name of USEFUL_PROFILE) {
        const src = path.join(profile, name)
        if (await exists(src)) {
          await copyMissing(src, path.join(layout.chromium, name))
          used.push(canonicalPath(src))
        }
      }
    }
  }

  const engineDirs = [sources.engineDir]
  for (const engineDir of engineDirs) {
    if (!(await exists(engineDir))) continue
    if (sameFolder(engineDir, layout.engine)) continue
    await copyMissing(engineDir, layout.engine)
    used.push(canonicalPath(engineDir))
  }

  const settings = await readJson<Record<string, unknown>>(settingsFile, {})
  const savedModels = typeof settings.modelsDir === 'string' ? settings.modelsDir : ''
  const modelDirs = [...sources.modelsDirs]
  if (savedModels && !modelDirs.some((dir) => dir.toLowerCase() === savedModels.toLowerCase())) modelDirs.unshift(savedModels)

  const movedFrom: string[] = []
  for (const dir of modelDirs) {
    if (!(await exists(dir))) continue
    if (isInsideRoot(canonicalPath(layout.root), canonicalPath(dir))) continue
    if (isExternalLibrary(dir)) continue
    const entries = await fs.readdir(dir)
    for (const name of entries) {
      await moveOrCopy(path.join(dir, name), path.join(layout.models, name))
    }
    movedFrom.push(canonicalPath(dir))
    used.push(canonicalPath(dir))
  }

  for (const dir of sources.workspaceDirs) {
    if (!(await exists(dir))) continue
    await copyMissing(dir, path.join(layout.data, 'workspace'))
    used.push(canonicalPath(dir))
  }

  if (await exists(settingsFile)) {
    const next = { ...settings }
    if (typeof next.llamaServerPath === 'string') {
      next.llamaServerPath = rewritePrefix(canonicalPath(next.llamaServerPath), canonicalPath(sources.engineDir), canonicalPath(layout.engine))
    }
    next.modelsDir = canonicalPath(layout.models)
    next.workspaceDir = canonicalPath(path.join(layout.data, 'workspace'))
    await writeFileAtomic(settingsFile, JSON.stringify(next, null, 2))
  }

  const installedFile = path.join(layout.data, 'installed-models.json')
  if (await exists(installedFile)) {
    const list = await readJson<InstalledModel[]>(installedFile, [])
    const rewritten = list.map((model) => rewriteModel(model, movedFrom, canonicalPath(layout.models), canonicalPath(layout.root)))
    await writeFileAtomic(installedFile, JSON.stringify(rewritten, null, 2))
  }

  await writeFileAtomic(
    marker,
    JSON.stringify({ version: 1, migratedAt: Date.now(), sources: used, keptLegacy: true }, null, 2)
  )
  return { migrated: used.length > 0, sources: used }
}

/**
 * Older builds marked some Strata and remote models local:true.
 * Those chats must stay on the provider URL, so the flag is cleared in place.
 */
export async function clearForeignLocalFlags(dataDir: string): Promise<number> {
  const file = path.join(dataDir, 'models.json')
  if (!(await exists(file))) return 0
  const list = await readJson<SavedModel[]>(file, [])
  let changed = 0
  const next = list.map((model) => {
    const cleaned = withoutForeignLocalFlag(model)
    if (cleaned !== model) changed += 1
    return cleaned
  })
  if (changed > 0) await writeFileAtomic(file, JSON.stringify(next, null, 2))
  return changed
}
