import { realpathSync } from 'node:fs'
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import * as path from 'node:path'
import { describe, expect, it } from 'vitest'
import { layoutForRoot } from '../src/shared/install-layout'
import { canonicalPath, clearForeignLocalFlags, defaultMigrationSources, migrateLegacyData } from '../src/main/migrate'
import { makeTestTemp } from './temp-dir'

/** Expand 8.3 short names such as ROSAAI~1 before comparing Windows paths. */
function longPath(value: string): string {
  const resolved = path.resolve(value)
  try {
    return realpathSync.native(resolved)
  } catch {
    const parent = path.dirname(resolved)
    if (parent === resolved) return resolved
    return path.join(longPath(parent), path.basename(resolved))
  }
}

function samePath(actual: string, expected: string): void {
  const slash = (value: string): string => longPath(canonicalPath(value)).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  expect(slash(actual)).toBe(slash(expected))
}

describe('legacy migration', () => {
  it('copies Rosa data and the engine, leaves Hermes files alone, and rewrites model paths', async () => {
    const root = await makeTestTemp('rosa-migrate-')
    const layout = layoutForRoot(path.join(root, 'install'), 'linux')
    const legacyData = path.join(root, 'legacy', 'rosa')
    const hermes = path.join(root, 'Local', 'rosa')
    const engine = path.join(hermes, 'components', 'engine', 'b13465-linux-x64-cpu')
    const models = path.join(root, 'Documents', 'Rosa', 'Models')
    const strata = path.join(root, 'Strata', 'models')
    await mkdir(layout.data, { recursive: true })
    await mkdir(layout.engine, { recursive: true })
    await mkdir(layout.models, { recursive: true })
    await mkdir(legacyData, { recursive: true })
    await mkdir(path.join(hermes, 'memories'), { recursive: true })
    await mkdir(engine, { recursive: true })
    await mkdir(models, { recursive: true })
    await mkdir(strata, { recursive: true })
    await writeFile(path.join(legacyData, 'settings.json'), JSON.stringify({ modelsDir: models, llamaServerPath: path.join(engine, 'llama-server') }))
    await writeFile(path.join(legacyData, 'memory.json'), '{"entries":[]}')
    await writeFile(
      path.join(legacyData, 'installed-models.json'),
      JSON.stringify([
        { id: 'local:q4', catalogId: 'local', packId: 'q4', name: 'Local', fileName: 'a.gguf', path: path.join(models, 'a.gguf'), sizeGb: 1, installedAt: 1 },
        {
          id: 'strata:q6',
          catalogId: 'strata',
          packId: 'q6',
          name: 'Strata',
          fileName: 's.gguf',
          path: path.join(strata, 's.gguf'),
          sizeGb: 1,
          installedAt: 1,
          storage: 'inplace'
        }
      ])
    )
    await writeFile(path.join(hermes, 'memories', 'MEMORY.md'), 'hermes')
    await writeFile(path.join(engine, 'llama-server'), 'engine')
    await writeFile(path.join(models, 'a.gguf'), 'gguf')
    await writeFile(path.join(strata, 's.gguf'), 'strata')

    const result = await migrateLegacyData(layout, {
      dataDirs: [legacyData],
      profileDirs: [],
      engineDir: path.join(hermes, 'components', 'engine'),
      modelsDirs: [models, strata],
      workspaceDirs: []
    })

    expect(result.migrated).toBe(true)
    expect(result.sources.map((item) => longPath(item))).toContain(longPath(legacyData))
    expect(await readFile(path.join(layout.data, 'memory.json'), 'utf8')).toContain('entries')
    expect(await readFile(path.join(layout.engine, 'b13465-linux-x64-cpu', 'llama-server'), 'utf8')).toBe('engine')
    expect(await readFile(path.join(layout.models, 'a.gguf'), 'utf8')).toBe('gguf')
    expect(await readFile(path.join(strata, 's.gguf'), 'utf8')).toBe('strata')
    await expect(readFile(path.join(layout.data, 'MEMORY.md'), 'utf8')).rejects.toThrow()
    const settings = JSON.parse(await readFile(path.join(layout.data, 'settings.json'), 'utf8')) as { modelsDir: string; llamaServerPath: string }
    samePath(settings.modelsDir, layout.models)
    samePath(settings.llamaServerPath, path.join(layout.engine, 'b13465-linux-x64-cpu', 'llama-server'))
    const installed = JSON.parse(await readFile(path.join(layout.data, 'installed-models.json'), 'utf8')) as { path: string }[]
    samePath(installed[0]?.path ?? '', path.join(layout.models, 'a.gguf'))
    samePath(installed[1]?.path ?? '', path.join(strata, 's.gguf'))
    expect(await readFile(path.join(legacyData, 'settings.json'), 'utf8')).toContain('modelsDir')
    expect(await readFile(path.join(hermes, 'memories', 'MEMORY.md'), 'utf8')).toBe('hermes')
    await rm(root, { recursive: true, force: true })
  })

  it('lists the default Rosa AI folder as a migration source', () => {
    const sources = defaultMigrationSources({
      platform: 'win32',
      home: 'C:\\Users\\me',
      appData: 'C:\\Users\\me\\AppData\\Roaming',
      localAppData: 'C:\\Users\\me\\AppData\\Local'
    })
    expect(sources.dataDirs).toContain(path.join('C:\\Users\\me\\AppData\\Local', 'Rosa AI', 'data'))
    expect(sources.modelsDirs).toContain(path.join('C:\\Users\\me\\AppData\\Local', 'Rosa AI', 'models'))
  })

  it('copies settings from a previous install data folder', async () => {
    const root = await makeTestTemp('rosa-app-data-')
    const layout = layoutForRoot(path.join(root, 'new-install'), 'linux')
    const previous = path.join(root, 'rosa', 'app', 'data')
    await mkdir(layout.data, { recursive: true })
    await mkdir(layout.engine, { recursive: true })
    await mkdir(layout.models, { recursive: true })
    await mkdir(previous, { recursive: true })
    await writeFile(path.join(previous, 'settings.json'), JSON.stringify({ locale: 'fa', theme: 'dark' }))
    await writeFile(path.join(previous, 'MEMORY.md'), 'kept')
    const result = await migrateLegacyData(layout, {
      dataDirs: [previous],
      profileDirs: [],
      engineDir: path.join(root, 'missing-engine'),
      modelsDirs: [],
      workspaceDirs: []
    })
    expect(result.sources.map((item) => longPath(item))).toContain(longPath(previous))
    expect(await readFile(path.join(layout.data, 'MEMORY.md'), 'utf8')).toBe('kept')
    const settings = JSON.parse(await readFile(path.join(layout.data, 'settings.json'), 'utf8')) as { locale: string }
    expect(settings.locale).toBe('fa')
    await rm(root, { recursive: true, force: true })
  })

  it('clears local:true on a migrated Strata model and leaves the engine model alone', async () => {
    const root = await makeTestTemp('rosa-local-flag-')
    await writeFile(
      path.join(root, 'models.json'),
      JSON.stringify([
        { id: 'qwen4-35b-a3b-ud-q6_k_xl', name: 'Qwen4', providerId: 'strata', local: true },
        { id: 'rosa-local', name: 'Rosa Local Engine', providerId: 'rosa-engine', local: true }
      ])
    )
    expect(await clearForeignLocalFlags(root)).toBe(1)
    const models = JSON.parse(await readFile(path.join(root, 'models.json'), 'utf8')) as { id: string; local?: boolean; providerId: string }[]
    expect(models.find((model) => model.providerId === 'strata')?.local).toBeUndefined()
    expect(models.find((model) => model.id === 'rosa-local')?.local).toBe(true)
    await rm(root, { recursive: true, force: true })
  })
})
