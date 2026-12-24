/** Register a GGUF the user already has, including split shards and the Strata Qwen4 path. */
import { promises as fsp } from 'node:fs'
import * as path from 'node:path'
import { looksLikeGguf } from '../shared/download-plan'
import { guessCatalogId, guessPackId, leadShardName, shardSiblings, STRATA_QWEN4_Q6 } from '../shared/gguf-import'
import type { InstalledModel, ModelStorage, SpecType } from '../shared/types'
import { readFileHeader } from './download'
import { engineStart, engineStatus, engineStop } from './engine'
import { modelsDir as installModelsDir } from './paths'
import { loadInstalledModels, saveInstalledModels } from './store'

async function assertGguf(file: string): Promise<number> {
  const header = await readFileHeader(file, 4)
  if (!looksLikeGguf(header)) throw new Error(`${path.basename(file)} is not a GGUF file`)
  const st = await fsp.stat(file)
  return st.size
}

async function collectShards(picked: string): Promise<string[]> {
  const dir = path.dirname(picked)
  const names = await fsp.readdir(dir)
  const siblings = shardSiblings(path.basename(picked), names)
  return siblings.map((name) => path.join(dir, name))
}

async function placeFile(src: string, dest: string, storage: ModelStorage): Promise<void> {
  if (storage === 'inplace') return
  await fsp.mkdir(path.dirname(dest), { recursive: true })
  if (path.resolve(src) === path.resolve(dest)) return
  if (storage === 'link') {
    try {
      await fsp.link(src, dest)
      return
    } catch {
      /* cross-device hardlink failed; copy instead */
    }
  }
  await fsp.copyFile(src, dest)
}

export async function detectStrataQwen4(): Promise<{ path: string; present: boolean }> {
  const candidates = [
    STRATA_QWEN4_Q6,
    '/opt/strata/models/models/qwen4-35b-a3b/Qwen4-35B-A3B-UD-Q6_K_XL-00001-of-00002.gguf',
    path.join(process.env.HOME || '', 'Strata', 'models', 'models', 'qwen4-35b-a3b', 'Qwen4-35B-A3B-UD-Q6_K_XL-00001-of-00002.gguf')
  ]
  for (const candidate of candidates) {
    try {
      await fsp.access(candidate)
      return { path: candidate, present: true }
    } catch {
      /* try the next known Strata location */
    }
  }
  return { path: candidates[process.platform === 'win32' ? 0 : 1]!, present: false }
}

export async function importModel(input: {
  path: string
  storage: ModelStorage
  catalogId?: string
  packId?: string
  name?: string
}): Promise<InstalledModel> {
  const picked = path.resolve(input.path)
  const shards = await collectShards(picked)
  let bytes = 0
  for (const shard of shards) bytes += await assertGguf(shard)
  const leadName = leadShardName(path.basename(picked))
  const catalogId = input.catalogId || guessCatalogId(leadName) || 'imported'
  const packId = input.packId || guessPackId(leadName)
  const modelsDir = installModelsDir()
  const folder = shards.length > 1 ? path.join(modelsDir, `${catalogId}-${packId}`) : modelsDir
  const placed: string[] = []
  for (const shard of shards) {
    const dest = input.storage === 'inplace' ? shard : path.join(folder, path.basename(shard))
    await placeFile(shard, dest, input.storage)
    placed.push(dest)
  }
  const lead = placed.find((file) => path.basename(file) === leadName) ?? placed[0]!
  const record: InstalledModel = {
    id: `${catalogId}:${packId}`,
    catalogId,
    packId,
    name: input.name?.trim() || leadName.replace(/\.gguf$/i, ''),
    fileName: path.basename(lead),
    path: lead,
    sizeGb: Math.round((bytes / 1e9) * 100) / 100,
    installedAt: Date.now(),
    files: placed.length > 1 ? placed : undefined,
    storage: input.storage
  }
  const list = await loadInstalledModels()
  const idx = list.findIndex((model) => model.id === record.id)
  if (idx >= 0) list[idx] = { ...list[idx], ...record }
  else list.push(record)
  await saveInstalledModels(list)
  return record
}

export async function setModelExtras(
  id: string,
  patch: { mmprojPath?: string; draftPath?: string; specType?: SpecType; specDraftNMax?: number }
): Promise<InstalledModel> {
  const list = await loadInstalledModels()
  const model = list.find((item) => item.id === id)
  if (!model) throw new Error(`Installed model "${id}" not found`)
  if (patch.mmprojPath !== undefined) {
    if (patch.mmprojPath) await assertGguf(patch.mmprojPath)
    model.mmprojPath = patch.mmprojPath || undefined
  }
  if (patch.draftPath !== undefined) {
    if (patch.draftPath) await assertGguf(patch.draftPath)
    model.draftPath = patch.draftPath || undefined
  }
  if (patch.specType !== undefined) model.specType = patch.specType
  if (patch.specDraftNMax !== undefined) model.specDraftNMax = patch.specDraftNMax
  await saveInstalledModels(list)
  const status = engineStatus()
  if ((status.state === 'running' || status.state === 'starting') && status.modelId === id) {
    await engineStop()
    await engineStart(id)
  }
  return model
}

export async function runningHasVision(): Promise<boolean> {
  const status = engineStatus()
  if (status.state !== 'running' || !status.modelId) return false
  const list = await loadInstalledModels()
  const model = list.find((item) => item.id === status.modelId)
  return !!model?.mmprojPath
}
