/**
 * Decide how llama-server should run a GGUF pack.
 *
 * Strata keeps hot MoE experts in a GPU cache and reads the rest from RAM or
 * SSD. llama.cpp (the build Rosa ships) can do the same job with different
 * flags: --cpu-moe, --moe-cache-mib, mmap, and --lazy-mode. Rosa picks those
 * flags here. It cannot copy Strata's own kernels.
 *
 * A pack is `too-big` only when the KV cache cannot stay in RAM, or the
 * weights do not fit on disk. Weights larger than RAM+VRAM still run: experts
 * stay on the CPU with a GPU cache, or the file is mapped and read from disk.
 */

export type FitZone = 'great' | 'ok' | 'tight' | 'cpu' | 'stream' | 'too-big'
export type Placement = 'resident' | 'moe-cache' | 'disk-stream'
export type LoadMode = 'mmap' | 'mmap+mlock' | 'auto'
export type LazyMode = 'on' | 'auto' | 'off'

export interface MoeShape {
  /** Share of the file that is expert tensors. The rest is attention and routers. */
  expertShare: number
  totalExperts: number
  activeExperts: number
}

export interface PackShape {
  sizeGb: number
  layers: number
  contextMax: number
  /** KV cache gigabytes at 4096 tokens, for this architecture. */
  kvGbPer4k: number
  moe?: MoeShape
  /** Weights that stay on disk, such as the Qwen4 Engram table. */
  lazyGb?: number
  /** llama.cpp -ot override, applied with mmap and lazy reads. */
  overrideTensor?: string
}

export interface MachineBudget {
  ramGb: number
  vramGb: number
  /** Apple Silicon / no discrete GPU: one memory pool. */
  unified: boolean
  cpuCores: number
  diskFreeGb?: number
}

export interface RunPlan {
  contextLength: number
  gpuLayers: number
  threads: number
  batchSize: number
  flashAttn: boolean
  /** q8_0 saves KV memory on long contexts; f16 is the default otherwise. */
  cacheType: 'q8_0' | 'f16'
  zone: FitZone
  reason: string
  estimatedMemoryGb: number
  placement: Placement
  loadMode: LoadMode
  lazyMode: LazyMode
  /** All expert tensors start on the CPU. The GPU cache pulls the hot ones. */
  cpuMoe: boolean
  cpuMoeLayers: number
  /** GPU expert cache, MiB. 0 leaves the cache off. */
  moeCacheMib: number
  /** Dense FFN layers kept on the CPU (0 = none). */
  nCpuFfn: number
  overrideTensor: string
}

const OVERHEAD_GB = 1.2
const CTX_LADDER = [131072, 65536, 32768, 16384, 8192, 4096, 2048]

export function kvCacheGb(ctx: number, kvGbPer4k: number): number {
  return kvGbPer4k * (ctx / 4096)
}

/** RAM+VRAM the weights, KV cache and runtime overhead need when everything is resident. */
export function memoryBudgetGb(machine: MachineBudget): number {
  if (machine.unified) return Math.max(0, machine.ramGb * 0.7)
  return Math.max(0, machine.vramGb) + Math.max(0, machine.ramGb - 4)
}

/** RAM that can hold a resident working set (weights are allowed to stay on disk). */
export function ramHoldGb(machine: MachineBudget): number {
  return Math.max(0, machine.ramGb * (machine.unified ? 0.7 : 0.85))
}

/** Weights that must stay in RAM or VRAM. Lazy tensors are read from disk. */
export function residentGb(pack: PackShape): number {
  const lazy = Math.max(0, pack.lazyGb ?? 0)
  return Math.max(0.1, pack.sizeGb - lazy)
}

export function fitsAt(machine: MachineBudget, pack: PackShape, ctx: number): boolean {
  const need = residentGb(pack) + kvCacheGb(ctx, pack.kvGbPer4k) + OVERHEAD_GB
  return need <= memoryBudgetGb(machine)
}

export function suggestGpuLayers(machine: MachineBudget, pack: PackShape, ctx: number): number {
  const layers = Math.max(1, pack.layers)
  if (machine.unified) return layers
  if (machine.vramGb <= 0) return 0
  const kv = kvCacheGb(ctx, pack.kvGbPer4k)
  const kvOnGpu = Math.min(kv, machine.vramGb * 0.35)
  const budget = Math.max(0, machine.vramGb - 0.6 - kvOnGpu)
  const perLayer = residentGb(pack) / layers
  if (perLayer <= 0) return 0
  return Math.max(0, Math.min(layers, Math.floor(budget / perLayer)))
}

function contextCandidates(pack: PackShape, requested?: number): number[] {
  const cap = Math.max(2048, pack.contextMax)
  const start = requested && requested > 0 ? Math.min(requested, cap) : Math.min(8192, cap)
  const ladder = [start, ...CTX_LADDER.filter((n) => n < start && n <= cap)]
  const uniq = [...new Set(ladder.map((n) => Math.min(cap, Math.max(2048, n))))]
  return uniq.sort((a, b) => b - a)
}

function zoneFor(machine: MachineBudget, pack: PackShape, ctx: number, gpuLayers: number): FitZone {
  const layers = Math.max(1, pack.layers)
  const full = gpuLayers >= layers
  const kv = kvCacheGb(ctx, pack.kvGbPer4k)
  const used = residentGb(pack) + kv + OVERHEAD_GB
  const headroom = memoryBudgetGb(machine) - used
  if (machine.vramGb <= 0 && !machine.unified) return 'cpu'
  if (full && ctx >= 8192 && headroom >= 2) return 'great'
  if (full || gpuLayers >= layers * 0.5 || machine.unified) return headroom < 1.5 ? 'tight' : 'ok'
  if (gpuLayers > 0) return 'tight'
  return 'cpu'
}

function reasonFor(zone: FitZone, ctx: number, gpuLayers: number, layers: number, placement: Placement): string {
  const context = ctx.toLocaleString('en-US')
  switch (zone) {
    case 'great':
      return `Fits with the full model on the GPU and ${context} tokens of context.`
    case 'ok':
      return placement === 'moe-cache'
        ? `MoE experts stay off the GPU and a cache keeps the hot ones there. Context ${context}, ${gpuLayers}/${layers} layers.`
        : gpuLayers >= layers
          ? `Fits at ${context} context with every layer on the GPU.`
          : `Partial GPU offload (${gpuLayers}/${layers} layers) at ${context} context. The rest stays in RAM.`
    case 'tight':
      return `Runs, but memory is tight: ${gpuLayers}/${layers} GPU layers and context reduced to ${context}.`
    case 'cpu':
      return `No usable GPU memory. CPU inference at ${context} context will work and be slower.`
    case 'stream':
      return placement === 'moe-cache'
        ? `Larger than VRAM. Experts are cached on the GPU and the rest is read from RAM or the model file. Context ${context}.`
        : `Larger than RAM. Weights stay in the GGUF file and are read from disk as needed. Context ${context}. This is slower than a model that fits.`
    default:
      return 'The KV cache does not fit in RAM even at a 2K context, or the file is larger than the free disk. Pick a smaller quant.'
  }
}

function blank(
  zone: FitZone,
  ctx: number,
  layers: number,
  estimated: number,
  reason: string
): RunPlan {
  return {
    contextLength: ctx,
    gpuLayers: 0,
    threads: 1,
    batchSize: 256,
    flashAttn: false,
    cacheType: 'q8_0',
    zone,
    reason,
    estimatedMemoryGb: Math.round(estimated * 10) / 10,
    placement: 'resident',
    loadMode: 'auto',
    lazyMode: 'off',
    cpuMoe: false,
    cpuMoeLayers: 0,
    moeCacheMib: 0,
    nCpuFfn: 0,
    overrideTensor: ''
  }
}

function moeCacheMib(machine: MachineBudget, sharedGb: number, layers: number, gpuLayers: number, kv: number): number {
  const gpuBudget = machine.unified ? machine.ramGb * 0.45 : machine.vramGb
  if (gpuBudget <= 0 || gpuLayers <= 0) return 0
  const sharedOnGpu = (gpuLayers / layers) * sharedGb
  const kvOnGpu = Math.min(kv, gpuBudget * 0.35)
  const left = gpuBudget - sharedOnGpu - kvOnGpu - 0.5
  if (left < 0.25) return 0
  return Math.max(256, Math.min(8192, Math.floor(left * 1024)))
}

export function planRun(
  machine: MachineBudget,
  pack: PackShape,
  opts?: { contextLength?: number; gpuLayers?: number }
): RunPlan {
  const layers = Math.max(1, pack.layers)
  const threads = Math.max(1, machine.cpuCores - 1)
  const kvMin = kvCacheGb(2048, pack.kvGbPer4k)
  if (machine.diskFreeGb != null && pack.sizeGb > machine.diskFreeGb - 1) {
    return blank('too-big', 2048, layers, pack.sizeGb, reasonFor('too-big', 2048, 0, layers, 'resident'))
  }
  if (kvMin + OVERHEAD_GB > ramHoldGb(machine)) {
    return blank('too-big', 2048, layers, kvMin + OVERHEAD_GB, reasonFor('too-big', 2048, 0, layers, 'resident'))
  }

  const contexts = contextCandidates(pack, opts?.contextLength)
  let chosen = contexts[contexts.length - 1] ?? 2048
  let resident = false
  for (const ctx of contexts) {
    if (fitsAt(machine, pack, ctx)) {
      chosen = ctx
      resident = true
      break
    }
  }
  if (!resident) {
    const room = Math.max(0, ramHoldGb(machine) - OVERHEAD_GB)
    for (const ctx of contexts) {
      if (kvCacheGb(ctx, pack.kvGbPer4k) <= room) {
        chosen = ctx
        break
      }
    }
  }

  const kv = kvCacheGb(chosen, pack.kvGbPer4k)
  const tightKv = chosen >= 32768
  let gpuLayers = resident ? suggestGpuLayers(machine, pack, chosen) : 0
  if (opts?.gpuLayers != null && opts.gpuLayers >= 0) {
    gpuLayers = Math.max(0, Math.min(layers, Math.floor(opts.gpuLayers)))
  }

  if (resident) {
    const zone = zoneFor(machine, pack, chosen, gpuLayers)
    const tight = zone === 'tight' || zone === 'cpu'
    return {
      contextLength: chosen,
      gpuLayers,
      threads: gpuLayers > 0 ? Math.min(8, Math.max(1, machine.cpuCores)) : threads,
      batchSize: tight ? 256 : 512,
      flashAttn: gpuLayers > 0,
      cacheType: tightKv || tight ? 'q8_0' : 'f16',
      zone,
      reason: reasonFor(zone, chosen, gpuLayers, layers, 'resident'),
      estimatedMemoryGb: Math.round((residentGb(pack) + kv + OVERHEAD_GB) * 10) / 10,
      placement: 'resident',
      loadMode: (pack.lazyGb ?? 0) > 0 || pack.overrideTensor ? 'mmap' : zone === 'great' ? 'mmap+mlock' : 'mmap',
      lazyMode: (pack.lazyGb ?? 0) > 0 || pack.overrideTensor ? 'on' : 'auto',
      cpuMoe: false,
      cpuMoeLayers: 0,
      moeCacheMib: 0,
      nCpuFfn: 0,
      overrideTensor: pack.overrideTensor ?? ''
    }
  }

  const weights = residentGb(pack)
  const weightsAndKv = weights + kv + OVERHEAD_GB
  const fitsInRam = weightsAndKv <= ramHoldGb(machine) + (machine.unified ? 0 : Math.max(0, machine.vramGb))
  const lazy = (pack.lazyGb ?? 0) > 0 || !!pack.overrideTensor

  if (pack.moe) {
    const share = Math.min(0.98, Math.max(0.5, pack.moe.expertShare))
    const shared = weights * (1 - share)
    if (opts?.gpuLayers == null || opts.gpuLayers < 0) {
      const fake: PackShape = { ...pack, sizeGb: Math.max(shared, 0.1) }
      gpuLayers = suggestGpuLayers(machine, fake, chosen)
      if (machine.unified || (machine.vramGb > 0 && shared + kv < machine.vramGb)) gpuLayers = layers
    }
    const cache = moeCacheMib(machine, shared, layers, gpuLayers, kv)
    const placement: Placement = fitsInRam ? 'moe-cache' : 'disk-stream'
    const zone: FitZone = placement === 'disk-stream' ? 'stream' : gpuLayers > 0 ? 'ok' : 'cpu'
    return {
      contextLength: chosen,
      gpuLayers,
      threads: Math.min(8, Math.max(1, machine.cpuCores)),
      batchSize: 256,
      flashAttn: gpuLayers > 0,
      cacheType: 'q8_0',
      zone,
      reason: reasonFor(zone, chosen, gpuLayers, layers, placement),
      estimatedMemoryGb: Math.round((shared + kv + OVERHEAD_GB) * 10) / 10,
      placement,
      loadMode: 'mmap',
      lazyMode: lazy || placement === 'disk-stream' ? 'on' : 'auto',
      cpuMoe: true,
      cpuMoeLayers: 0,
      moeCacheMib: cache,
      nCpuFfn: 0,
      overrideTensor: pack.overrideTensor ?? ''
    }
  }

  if (opts?.gpuLayers == null || opts.gpuLayers < 0) gpuLayers = suggestGpuLayers(machine, pack, chosen)
  const nCpuFfn = Math.max(0, layers - gpuLayers)
  const zone: FitZone = fitsInRam ? (gpuLayers > 0 ? 'tight' : 'cpu') : 'stream'
  return {
    contextLength: chosen,
    gpuLayers,
    threads,
    batchSize: 256,
    flashAttn: gpuLayers > 0,
    cacheType: 'q8_0',
    zone,
    reason: reasonFor(zone, chosen, gpuLayers, layers, fitsInRam ? 'resident' : 'disk-stream'),
    estimatedMemoryGb: Math.round((kv + OVERHEAD_GB + Math.min(weights, ramHoldGb(machine))) * 10) / 10,
    placement: fitsInRam ? 'resident' : 'disk-stream',
    loadMode: 'mmap',
    lazyMode: lazy || !fitsInRam ? 'on' : 'auto',
    cpuMoe: false,
    cpuMoeLayers: 0,
    moeCacheMib: 0,
    nCpuFfn: fitsInRam ? 0 : nCpuFfn,
    overrideTensor: pack.overrideTensor ?? ''
  }
}

/** llama-server argv (without the binary). Extra flags can be dropped on retry. */
export function llamaServerArgs(input: {
  modelPath: string
  port: number
  plan: RunPlan
  host?: string
  apiKey?: string
  /** Directory for the experimental on-disk prompt cache. Omit to leave it off. */
  promptCacheDir?: string
  /** Minimal set for older binaries that reject newer flags. */
  minimal?: boolean
  mmprojPath?: string
  draftPath?: string
  specType?: string
  specDraftNMax?: number
}): string[] {
  const { modelPath, port, plan, minimal } = input
  const args = [
    '-m',
    modelPath,
    '--host',
    input.host?.trim() || '127.0.0.1',
    '--port',
    String(port),
    '-c',
    String(plan.contextLength),
    '-ngl',
    String(plan.gpuLayers),
    '-t',
    String(plan.threads),
    '-b',
    String(plan.batchSize),
    '-np',
    '1'
  ]
  if (!minimal) {
    args.push('--cache-type-k', plan.cacheType, '--cache-type-v', plan.cacheType, '--jinja')
    if (plan.flashAttn) args.push('--flash-attn', 'on')
    args.push('--load-mode', plan.loadMode, '--lazy-mode', plan.lazyMode)
    if (plan.cpuMoe) args.push('--cpu-moe')
    else if (plan.cpuMoeLayers > 0) args.push('--n-cpu-moe', String(plan.cpuMoeLayers))
    if (plan.moeCacheMib > 0) {
      args.push('--moe-cache-mib', String(plan.moeCacheMib))
      // Misses stay partly on the CPU so a full cache does not stall every token on the PCIe upload.
      if (plan.gpuLayers > 0) args.push('--moe-cache-cpu-share', '0.35')
    }
    if (plan.nCpuFfn > 0) args.push('--n-cpu-ffn', String(plan.nCpuFfn))
    if (plan.overrideTensor) args.push('-ot', plan.overrideTensor)
    if (input.promptCacheDir && plan.placement === 'disk-stream') {
      args.push('--cache-disk', input.promptCacheDir)
    }
  }
  if (input.mmprojPath) args.push('--mmproj', input.mmprojPath)
  if (input.draftPath) {
    args.push('--model-draft', input.draftPath)
    const spec = input.specType === 'draft-mtp' ? 'draft-mtp' : 'draft-dflash'
    args.push('--spec-type', spec)
    const nMax = input.specDraftNMax && input.specDraftNMax > 0 ? Math.min(16, Math.floor(input.specDraftNMax)) : 7
    args.push('--spec-draft-n-max', String(nMax))
  }
  if (input.apiKey) args.push('--api-key', input.apiKey)
  return args
}
