/**
 * Rosa keeps every file it owns inside the install folder:
 *   <root>/data    settings, sessions, skills, memory, profiles, logs
 *   <root>/data/chromium  Electron and Chromium profile files
 *   <root>/engine  llama.cpp
 *   <root>/models  GGUF downloads and copied imports
 *
 * Path joining stays free of node:path so the setup screen can import this file.
 */

function sep(platform: string): string {
  return platform === 'win32' ? '\\' : '/'
}

export function joinPath(platform: string, ...parts: string[]): string {
  const slash = sep(platform)
  return parts
    .filter((part) => part.length > 0)
    .map((part, index) => (index === 0 ? part.replace(/[\\/]+$/, '') : part.replace(/^[\\/]+|[\\/]+$/g, '')))
    .join(slash)
}

export interface InstallLayout {
  root: string
  data: string
  engine: string
  models: string
  /** Chromium profile. Kept apart from Rosa files so Windows cannot mix `sessions` with `Sessions`. */
  chromium: string
}

/** electron-builder's unpacked output. A rebuild deletes this folder, so user data must not live here. */
export function isBuildOutputPath(execPath: string): boolean {
  const normalized = execPath.replace(/\\/g, '/').toLowerCase()
  return (
    normalized.includes('/dist/win-unpacked/') ||
    normalized.endsWith('/dist/win-unpacked') ||
    normalized.includes('/dist/linux-unpacked/') ||
    normalized.endsWith('/dist/linux-unpacked')
  )
}

/** Preferred per-user install folder. The setup program may still install somewhere else the user can write. */
export function preferredWindowsInstallRoot(input: { localAppData?: string; home: string }): string {
  const base = input.localAppData?.trim() ? input.localAppData : joinPath('win32', input.home, 'AppData', 'Local')
  return joinPath('win32', base, 'Rosa AI')
}

/** Default Linux folder for the AppImage and the data that lives beside it. */
export function preferredLinuxInstallRoot(home: string): string {
  return joinPath('linux', home, '.local', 'share', 'rosa-ai')
}

/**
 * Packaged builds use the folder that contains rosa.exe.
 * Portable builds set PORTABLE_EXECUTABLE_DIR.
 * A packaged exe still sitting in dist\win-unpacked uses stableRoot, because that folder is wiped on rebuild.
 */
export function resolveInstallRoot(input: {
  packaged: boolean
  execPath: string
  portableDir?: string
  cwd: string
  platform: string
  stableRoot?: string
  /** AppImage path. Data lives next to the .AppImage file, not inside the mount. */
  appImagePath?: string
  /** Folder chosen at first run when the binary folder is not writable. */
  chosenRoot?: string
}): string {
  const chosen = input.chosenRoot?.trim()
  if (chosen) return chosen
  const appImage = input.appImagePath?.trim()
  if (appImage) {
    const normalized = appImage.replace(/[\\/]+$/, '')
    const cut = Math.max(normalized.lastIndexOf('/'), normalized.lastIndexOf('\\'))
    return cut >= 0 ? normalized.slice(0, cut) : normalized
  }
  const portable = input.portableDir?.trim()
  if (portable) return portable
  if (input.packaged) {
    const stable = input.stableRoot?.trim()
    if (stable && isBuildOutputPath(input.execPath)) return stable
    const normalized = input.execPath.replace(/[\\/]+$/, '')
    const cut = Math.max(normalized.lastIndexOf('/'), normalized.lastIndexOf('\\'))
    return cut >= 0 ? normalized.slice(0, cut) : normalized
  }
  return input.cwd
}

export function layoutForRoot(root: string, platform: string): InstallLayout {
  return {
    root,
    data: joinPath(platform, root, 'data'),
    engine: joinPath(platform, root, 'engine'),
    models: joinPath(platform, root, 'models'),
    chromium: joinPath(platform, root, 'data', 'chromium')
  }
}

/** Legacy engine folder. Only this components tree may be read under Local AppData. */
export function legacyEngineDir(input: { platform: string; home: string; localAppData?: string; xdgDataHome?: string }): string {
  if (input.platform === 'win32') {
    const base = input.localAppData?.trim() ? input.localAppData : joinPath('win32', input.home, 'AppData', 'Local')
    return joinPath('win32', base, 'Rosa', 'components', 'engine')
  }
  const base = input.xdgDataHome?.trim() ? input.xdgDataHome : joinPath('linux', input.home, '.local', 'share')
  return joinPath('linux', base, 'rosa', 'components', 'engine')
}

/** Legacy Electron profile and the rosa data folder inside it. */
export function legacyUserDataDir(input: { platform: string; home: string; appData?: string }): string {
  if (input.platform === 'win32') {
    const base = input.appData?.trim() ? input.appData : joinPath('win32', input.home, 'AppData', 'Roaming')
    return joinPath('win32', base, 'Rosa')
  }
  return joinPath('linux', input.home, '.config', 'rosa')
}

export function legacyDataDir(input: { platform: string; home: string; appData?: string }): string {
  return joinPath(input.platform === 'win32' ? 'win32' : 'linux', legacyUserDataDir(input), 'rosa')
}

export function enginePackageDir(engineRoot: string, build: string, platform: string, arch: string, backend: string): string {
  const kind = engineRoot.includes('\\') ? 'win32' : 'linux'
  return joinPath(kind, engineRoot, `${build}-${platform}-${arch}-${backend}`)
}

export function defaultModelsDir(modelsRoot: string): string {
  return modelsRoot
}

/** Readable label for a library path. */
export function modelFolderLabel(dir: string): string {
  return dir
}

export function isInsideRoot(root: string, candidate: string): boolean {
  const norm = (value: string): string => value.replace(/[\\/]+$/, '').replace(/\//g, '\\').toLowerCase()
  const base = norm(root)
  const target = norm(candidate)
  return target === base || target.startsWith(`${base}\\`)
}

/** Rewrite an absolute path that lived under an old folder so it points at the new folder. */
export function rewritePrefix(value: string, from: string, to: string): string {
  if (!value || !from) return value
  const left = value.replace(/\//g, '\\')
  const prefix = from.replace(/[\\/]+$/, '').replace(/\//g, '\\')
  if (left.toLowerCase() === prefix.toLowerCase()) return to
  if (left.toLowerCase().startsWith(`${prefix.toLowerCase()}\\`)) {
    const rest = left.slice(prefix.length).replace(/^[\\/]+/, '')
    const slash = to.includes('\\') ? '\\' : '/'
    return `${to.replace(/[\\/]+$/, '')}${slash}${rest.replace(/[\\/]/g, slash)}`
  }
  return value
}

/** Old model libraries that migration may move. Strata and other in-place folders stay put. */
export function legacyModelsCandidates(input: {
  platform: string
  home: string
  documents?: string
  savedModelsDir?: string
}): string[] {
  const out: string[] = []
  const add = (value?: string): void => {
    const trimmed = value?.trim()
    if (trimmed && !out.some((item) => item.replace(/[\\/]+$/, '').toLowerCase() === trimmed.replace(/[\\/]+$/, '').toLowerCase())) {
      out.push(trimmed)
    }
  }
  add(input.savedModelsDir)
  if (input.platform === 'win32') {
    const docs = input.documents?.trim() || joinPath('win32', input.home, 'Documents')
    add(joinPath('win32', docs, 'Rosa', 'Models'))
    add(joinPath('win32', input.home, 'Documents', 'Rosa', 'Models'))
    add(joinPath('win32', input.home, 'OneDrive', 'Documents', 'Rosa', 'Models'))
  } else {
    const docs = input.documents?.trim() || joinPath('linux', input.home, 'Documents')
    add(joinPath('linux', docs, 'Rosa', 'Models'))
  }
  return out
}

export function isExternalLibrary(dir: string): boolean {
  const norm = dir.replace(/\//g, '\\').toLowerCase()
  return /(^|\\)strata(\\|$)/.test(norm)
}
