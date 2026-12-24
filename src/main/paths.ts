/**
 * Resolve the install root and pin Electron's own folders inside <root>/data.
 * Must run before app ready. There is no AppData fallback.
 */
import { app } from 'electron'
import { existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { layoutForRoot, preferredLinuxInstallRoot, preferredWindowsInstallRoot, resolveInstallRoot, type InstallLayout } from '../shared/install-layout'
import { migrateChromiumProfile } from './chromium-profile'
import { setLogDirectory } from './logger'

let layout: InstallLayout | null = null

export const UNWRITABLE_ROOT_FA =
  'رزا نمی‌تواند در پوشه نصب بنویسد.\n' +
  'همه داده‌ها باید داخل پوشه خود برنامه بمانند و رزا به AppData برنمی‌گردد.\n' +
  'برنامه را از پوشه‌ای اجرا کنید که این کاربر بتواند در آن بنویسد.'

export function unwritableRootMessage(locale: string = 'fa'): string {
  return locale === 'fa' ? UNWRITABLE_ROOT_FA : 'Rosa cannot write in the install folder.\nAll data must stay inside the app folder, and Rosa does not fall back to AppData.\nRun the app from a folder this user can write to.'
}

export function currentLayout(): InstallLayout {
  if (!layout) throw new Error('Install paths are not ready')
  return layout
}

export function dataDir(): string {
  return currentLayout().data
}

export function engineDir(): string {
  return currentLayout().engine
}

export function modelsDir(): string {
  return currentLayout().models
}

export function workspaceDir(): string {
  return path.join(currentLayout().data, 'workspace')
}

function probeWritable(dir: string): void {
  mkdirSync(dir, { recursive: true })
  const probe = path.join(dir, `.rosa-write-${process.pid}`)
  writeFileSync(probe, 'ok', 'utf8')
  unlinkSync(probe)
}

function launchDir(): string {
  const appImage = process.env.APPIMAGE?.trim()
  if (appImage) return path.dirname(appImage)
  return path.dirname(process.execPath)
}

function readChosenRoot(): string | undefined {
  const fromEnv = process.env.ROSA_INSTALL_ROOT?.trim()
  if (fromEnv) return fromEnv
  const flag = process.argv.find((item) => item.startsWith('--rosa-install-root='))
  if (flag) {
    const chosen = flag.slice('--rosa-install-root='.length).trim()
    if (chosen) return chosen
  }
  try {
    const marker = path.join(launchDir(), '.rosa-root')
    const saved = readFileSync(marker, 'utf8').trim()
    return saved || undefined
  } catch {
    return undefined
  }
}

export function rememberInstallRoot(root: string): void {
  try {
    writeFileSync(path.join(launchDir(), '.rosa-root'), root, 'utf8')
  } catch {
    /* the binary folder may be read-only; the chosen folder still holds the data */
  }
}

export function prepareInstallPaths(): { ok: true; layout: InstallLayout } | { ok: false; root: string; detail: string } {
  const root = resolveInstallRoot({
    packaged: app.isPackaged,
    execPath: process.execPath,
    portableDir: process.env.PORTABLE_EXECUTABLE_DIR,
    cwd: process.cwd(),
    platform: process.platform,
    appImagePath: process.env.APPIMAGE,
    chosenRoot: readChosenRoot(),
    stableRoot:
      process.platform === 'win32'
        ? preferredWindowsInstallRoot({
            localAppData: process.env.LOCALAPPDATA,
            home: os.homedir()
          })
        : preferredLinuxInstallRoot(os.homedir())
  })
  const next = layoutForRoot(root, process.platform)
  try {
    probeWritable(next.root)
    probeWritable(next.data)
    probeWritable(next.engine)
    probeWritable(next.models)
    mkdirSync(path.join(next.data, 'logs'), { recursive: true })
    mkdirSync(path.join(next.data, 'crashDumps'), { recursive: true })
    mkdirSync(path.join(next.data, 'temp'), { recursive: true })
    mkdirSync(path.join(next.data, 'workspace'), { recursive: true })
    mkdirSync(next.chromium, { recursive: true })
    migrateChromiumProfile(next.data, next.chromium)
    setLogDirectory(path.join(next.data, 'logs'))
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err)
    return { ok: false, root, detail }
  }

  app.setPath('userData', next.chromium)
  app.setPath('sessionData', next.chromium)
  app.setPath('logs', path.join(next.data, 'logs'))
  app.setPath('crashDumps', path.join(next.data, 'crashDumps'))
  app.setPath('temp', path.join(next.data, 'temp'))
  layout = next
  return { ok: true, layout: next }
}
