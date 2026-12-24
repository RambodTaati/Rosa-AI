import * as path from 'node:path'

/**
 * Resolve `userPath` against `root` and reject anything that escapes it.
 * Absolute paths are allowed only when they stay inside the root.
 */
export function resolveSafe(root: string, userPath: string): string {
  if (typeof userPath !== 'string' || !userPath.trim()) {
    throw new Error('Path must be a non-empty string')
  }
  const base = path.resolve(root)
  const abs = path.isAbsolute(userPath) ? path.resolve(userPath) : path.resolve(base, userPath)
  if (abs !== base && !abs.startsWith(base + path.sep)) {
    throw new Error(`Path "${userPath}" escapes the workspace (${base})`)
  }
  return abs
}
