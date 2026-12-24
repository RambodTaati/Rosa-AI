import type { CatalogModel, FitZone, RunPlanInfo } from './types'

const ZONE_RANK: Record<FitZone, number> = {
  great: 0,
  ok: 1,
  tight: 2,
  cpu: 3,
  stream: 4,
  'too-big': 5
}

/** A pack fits when the weights that must stay in memory are within RAM plus VRAM. */
export function packFitsMemory(pack: { sizeGb: number; lazyGb?: number }, ramGb: number, vramGb: number): boolean {
  return pack.sizeGb - (pack.lazyGb ?? 0) <= ramGb + vramGb
}

/** Large models that fit this computer come first. Tiny check models stay at the end. */
export function rankCatalog(
  models: CatalogModel[],
  plans: Record<string, RunPlanInfo>,
  pickedPack: Record<string, string>
): CatalogModel[] {
  return [...models].sort((a, b) => score(b, plans, pickedPack) - score(a, plans, pickedPack))
}

function score(model: CatalogModel, plans: Record<string, RunPlanInfo>, pickedPack: Record<string, string>): number {
  const packId = pickedPack[model.id] ?? model.packs[0]?.id ?? ''
  const plan = plans[`${model.id}:${packId}`]
  const zone = plan?.zone ?? 'ok'
  const pack = model.packs.find((item) => item.id === packId) ?? model.packs[0]
  const size = pack?.sizeGb ?? 0
  const qwen4 = model.id === 'qwen4-35b-a3b' ? 400 : 0
  const recommended = model.recommended ? 40 : 0
  return qwen4 + recommended + (5 - ZONE_RANK[zone]) * 50 + Math.min(size, 80)
}

export function preferredQwen4Pack(model: CatalogModel): string {
  const order = ['ud-q4-k-xl', 'ud-q4-k-m', 'ud-q3-k-xl', 'ud-iq3-xxs', 'ud-q2-k-xl']
  for (const id of order) {
    if (model.packs.some((pack) => pack.id === id)) return id
  }
  return model.packs[0]?.id ?? ''
}
