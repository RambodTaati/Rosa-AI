/**
 * electron-builder's NSIS template copies the setup exe to
 * %LOCALAPPDATA%\\rosa-updater\\installer.exe. Move that file into the install
 * data folder and remove the outside cache.
 */
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import * as path from 'node:path'

export function updaterCacheDir(localAppData = process.env.LOCALAPPDATA): string | null {
  const base = localAppData?.trim()
  if (!base) return null
  return path.join(base, 'rosa-updater')
}

export function relocateUpdaterCache(dataDir: string, localAppData = process.env.LOCALAPPDATA): string | null {
  const outside = updaterCacheDir(localAppData)
  if (!outside || !existsSync(outside)) return null
  const inside = path.join(dataDir, 'updater')
  mkdirSync(inside, { recursive: true })
  let moved: string | null = null
  for (const name of readdirSync(outside)) {
    const from = path.join(outside, name)
    const to = path.join(inside, name)
    try {
      if (!statSync(from).isFile()) continue
      if (existsSync(to)) rmSync(to, { force: true })
      renameSync(from, to)
      if (name.toLowerCase() === 'installer.exe') moved = to
    } catch {
      /* the installer may still hold the file; the next start retries */
    }
  }
  try {
    if (readdirSync(outside).length === 0) rmSync(outside, { recursive: true, force: true })
  } catch {
    /* leave a folder we could not empty */
  }
  return moved
}
