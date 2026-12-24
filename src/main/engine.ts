/**
 * Local engine: hardware, catalog fit, resumable GGUF download, and a
 * llama.cpp llama-server process with a plan for context and GPU layers.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, promises as fsp } from 'node:fs'
import * as path from 'node:path'
import { CATALOG, catalogPackShape, findCatalogPack } from '../shared/catalog'
import { clientHost, engineOrigin } from '../shared/connection'
import { looksLikeGguf } from '../shared/download-plan'
import { firstShard, packShards } from '../shared/shards'
import { llamaServerArgs, planRun, type RunPlan } from '../shared/fit'
import { digestMatches } from '../shared/engine-digest'
import { enginePackageDir } from '../shared/install-layout'
import { writeFileAtomic } from '../shared/atomic-write'
import { LLAMA_CPP_BUILD, gpuVendorKind, pickLlamaAsset, type LlamaAsset } from '../shared/llama-assets'
import type {
  CatalogModel,
  EngineState,
  EngineStatus,
  HardwareInfo,
  InstalledModel,
  RunPlanInfo,
  RuntimeInfo
} from '../shared/types'
import { downloadToFile, readFileHeader } from './download'
import { pushEvent } from './events'
import { errMsg, getLogs, log } from './logger'
import { machineFromHardware, probeHardware } from './hardware'
import { currentLayout, engineDir, modelsDir } from './paths'
import { isInsideRoot } from '../shared/install-layout'
import { loadInstalledModels, loadSettings, rosaRoot, saveInstalledModels, saveSettings } from './store'

let hwCache: HardwareInfo | null = null
let child: ChildProcess | null = null
let state: EngineState = 'stopped'
let currentModelId: string | undefined
let currentModelName: string | undefined
let startedAt = 0
let lastError: string | undefined
let speedTokS: number | undefined
let appliedPlan: RunPlan | undefined
let appliedBackend: string | undefined
let downloadAbort: AbortController | null = null
let activeDownload: EngineStatus['download'] = null
let runtimeAbort: AbortController | null = null
let runtimePct = 0
let runtimeBusy = false
let listenPort = 8757

const TOK_S = /([\d.]+)\s+tokens per second/i

export async function hardware(): Promise<HardwareInfo> {
  if (hwCache) return hwCache
  hwCache = await probeHardware()
  log('engine', 'info', `hardware: ${hwCache.cpuName}, ${hwCache.ramGb} GB RAM, backend ${hwCache.recommendedBackend}`)
  return hwCache
}

export function clearHardwareCache(): void {
  hwCache = null
}

export async function catalog(): Promise<CatalogModel[]> {
  return CATALOG
}

function packShape(model: CatalogModel, pack: CatalogModel['packs'][number]) {
  return catalogPackShape(model, pack)
}

export async function planFor(
  catalogId: string,
  packId: string,
  opts?: { contextLength?: number; gpuLayers?: number }
): Promise<RunPlanInfo> {
  const found = findCatalogPack(catalogId, packId)
  if (!found) throw new Error(`Unknown pack ${catalogId}/${packId}`)
  const hw = await hardware()
  return planRun(machineFromHardware(hw), packShape(found.model, found.pack), {
    contextLength: opts?.contextLength,
    gpuLayers: opts?.gpuLayers
  })
}

export async function recommended(): Promise<CatalogModel[]> {
  const hw = await hardware()
  const machine = machineFromHardware(hw)
  const out: CatalogModel[] = []
  for (const model of CATALOG) {
    const packs = model.packs.filter((p) => planRun(machine, packShape(model, p)).zone !== 'too-big')
    if (packs.length) out.push({ ...model, packs })
  }
  return out
}

export async function installed(): Promise<InstalledModel[]> {
  return loadInstalledModels()
}

function emit(): void {
  pushEvent('engine', buildStatus())
}

function buildStatus(): EngineStatus {
  const st: EngineStatus = {
    state,
    port: listenPort,
    modelId: currentModelId,
    modelName: currentModelName,
    speedTokS,
    contextLength: appliedPlan?.contextLength,
    gpuLayers: appliedPlan?.gpuLayers,
    backend: appliedBackend,
    placement: appliedPlan?.placement,
    moeCacheMib: appliedPlan?.moeCacheMib,
    download: activeDownload
  }
  if (state === 'error') st.error = lastError
  if (child?.pid) st.pid = child.pid
  if (state === 'running' && startedAt > 0) st.uptimeS = Math.round((Date.now() - startedAt) / 1000)
  return st
}

export async function installModel(catalogId: string, packId: string): Promise<InstalledModel> {
  const found = findCatalogPack(catalogId, packId)
  if (!found) throw new Error(`Unknown pack ${catalogId}/${packId}`)
  if (downloadAbort) throw new Error('A download is already running')
  const settings = await loadSettings()
  const token = (settings.hfToken ?? '').trim()
  if (found.pack.gated && !token) {
    throw new Error('This model is gated on Hugging Face. Add a token in Settings and accept the license on the model page.')
  }
  const headers = token ? { Authorization: `Bearer ${token}` } : undefined
  const shards = packShards(found.pack)
  const dir = modelsDir()
  const folder = shards.length > 1 ? path.join(dir, `${catalogId}-${packId}`) : dir
  await fsp.mkdir(folder, { recursive: true })
  const ac = new AbortController()
  downloadAbort = ac
  const expected = shards.reduce((sum, shard) => sum + shard.sizeGb * 1e9, 0)
  activeDownload = {
    catalogId,
    packId,
    label: `${found.model.name} · ${found.pack.label}`,
    received: 0,
    total: expected,
    pct: 0,
    resumed: false
  }
  emit()
  try {
    const saved: string[] = []
    let bytes = 0
    let resumedAny = false
    let finished = 0
    for (let i = 0; i < shards.length; i++) {
      const shard = shards[i]!
      const fileName = path.basename(shard.fileName)
      const dest = path.join(folder, fileName)
      const label = shards.length > 1
        ? `${found.model.name} · ${found.pack.label} · ${i + 1}/${shards.length}`
        : `${found.model.name} · ${found.pack.label}`
      log('engine', 'info', `downloading ${fileName}`)
      const already = await completeGguf(dest, shard.sizeGb, shard.sha256)
      if (already > 0) {
        finished += already
        bytes += already
        saved.push(dest)
        activeDownload = { catalogId, packId, label, received: finished, total: expected, pct: Math.min(99, Math.round((finished / expected) * 100)), resumed: true }
        emit()
        continue
      }
      const result = await downloadToFile({
        url: shard.url,
        dest,
        signal: ac.signal,
        headers,
        onProgress: (received, total, resumed) => {
          const overall = finished + received
          const overallTotal = finished + (total > 0 ? total : shard.sizeGb * 1e9)
          const pct = overallTotal > 0 ? Math.min(99, Math.round((overall / Math.max(overallTotal, expected)) * 100)) : 0
          activeDownload = { catalogId, packId, label, received: overall, total: Math.max(overallTotal, expected), pct, resumed }
          emit()
        }
      })
      const header = await readFileHeader(dest, 4)
      if (!looksLikeGguf(header)) {
        await fsp.rm(dest, { force: true })
        throw new Error('Downloaded file is not a GGUF (the server may have returned an error page).')
      }
      if (shard.sha256) {
        const actual = await sha256File(dest)
        if (actual !== shard.sha256.toLowerCase()) {
          await fsp.rm(dest, { force: true })
          throw new Error(`The file ${fileName} does not match its published SHA-256, so it was not installed.`)
        }
      }
      finished += result.bytes
      bytes += result.bytes
      resumedAny = resumedAny || result.resumed
      saved.push(dest)
    }
    const lead = firstShard(shards)
    const leadPath = path.join(folder, path.basename(lead.fileName))
    const record: InstalledModel = {
      id: `${catalogId}:${packId}`,
      catalogId,
      packId,
      name: found.model.name,
      fileName: path.basename(lead.fileName),
      path: leadPath,
      sizeGb: Math.round((bytes / 1e9) * 100) / 100 || found.pack.sizeGb,
      installedAt: Date.now(),
      files: saved.length > 1 ? saved : undefined
    }
    const list = await loadInstalledModels()
    const idx = list.findIndex((m) => m.id === record.id)
    if (idx >= 0) list[idx] = record
    else list.push(record)
    await saveInstalledModels(list)
    log('engine', 'info', `installed ${record.fileName} (${record.sizeGb} GB, ${saved.length} file${saved.length === 1 ? '' : 's'})${resumedAny ? ' (resumed)' : ''}`)
    return record
  } finally {
    downloadAbort = null
    activeDownload = null
    emit()
  }
}

/** Bytes already on disk when the file is a complete-looking GGUF. 0 means download it. */
async function completeGguf(dest: string, sizeGb: number, sha256?: string): Promise<number> {
  try {
    const st = await fsp.stat(dest)
    if (st.size < sizeGb * 1e9 * 0.98) return 0
    const header = await readFileHeader(dest, 4)
    if (!looksLikeGguf(header)) return 0
    if (sha256) {
      const actual = await sha256File(dest)
      if (actual !== sha256.toLowerCase()) return 0
    }
    return st.size
  } catch {
    return 0
  }
}

export async function cancelDownload(): Promise<void> {
  downloadAbort?.abort()
  runtimeAbort?.abort()
}

export async function removeInstalled(id: string): Promise<void> {
  const list = await loadInstalledModels()
  const model = list.find((m) => m.id === id)
  if (!model) throw new Error(`Installed model "${id}" not found`)
  if (state === 'running' && currentModelId === id) await engineStop()
  if (model.storage !== 'inplace') {
    const paths = model.files && model.files.length > 0 ? model.files : [model.path]
    for (const file of paths) {
      await fsp.rm(file, { force: true })
      await fsp.rm(`${file}.part`, { force: true })
    }
    if (model.files && model.files.length > 1) {
      await fsp.rm(path.dirname(model.path), { recursive: true, force: true })
    }
  }
  await saveInstalledModels(list.filter((m) => m.id !== id))
}

export function rosaComponentsDir(): string {
  return engineDir()
}

export async function findServerBinary(): Promise<string | null> {
  const settings = await loadSettings()
  const root = currentLayout().root
  const owned = (candidate: string): boolean => existsSync(candidate) && isInsideRoot(root, candidate)
  if (settings.llamaServerPath && owned(settings.llamaServerPath)) return settings.llamaServerPath
  const names = process.platform === 'win32' ? ['llama-server.exe', 'llama-server'] : ['llama-server']
  const componentEngine = rosaComponentsDir()
  const dirs = [componentEngine, path.join(rosaRoot(), 'bin')]
  for (const dir of dirs) {
    if (!dir || !existsSync(dir)) continue
    for (const name of names) {
      const full = path.join(dir, name)
      if (owned(full)) return full
    }
    if (dir === componentEngine) {
      const nested = await findExtractedBinary(dir).catch(() => null)
      if (nested && owned(nested)) return nested
    }
  }
  return null
}

function recommendedAsset(hw: HardwareInfo) {
  const gpu = hw.gpus.find((g) => g.vendor === 'nvidia')
    ?? hw.gpus.find((g) => g.vendor === 'amd')
    ?? hw.gpus.find((g) => g.vendor === 'intel')
    ?? hw.gpus.find((g) => g.vendor === 'apple')
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64'
  const platform = process.platform === 'win32' || process.platform === 'darwin' || process.platform === 'linux' ? process.platform : 'linux'
  return pickLlamaAsset({
    platform,
    arch,
    gpu: gpuVendorKind(gpu?.vendor, process.platform),
    nvidiaDriverMajor: hw.nvidiaDriverMajor
  })
}

async function installedBuild(binary: string | null): Promise<string> {
  if (!binary) return ''
  let dir = path.dirname(binary)
  for (let i = 0; i < 4; i++) {
    const marker = path.join(dir, 'engine.json')
    try {
      const raw = JSON.parse(await fsp.readFile(marker, 'utf8')) as { build?: string }
      if (raw.build) return raw.build
    } catch {
      /* look one folder up */
    }
    const parent = path.dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  const fromPath = /(?:^|[\\/])(b\d+)(?:-|[\\/]|$)/.exec(binary)
  return fromPath?.[1] ?? ''
}

export async function runtimeInfo(): Promise<RuntimeInfo> {
  const hw = await hardware()
  const binary = await findServerBinary()
  const asset = recommendedAsset(hw)
  const buildOnDisk = await installedBuild(binary)
  return {
    installed: !!binary,
    path: binary ?? '',
    build: LLAMA_CPP_BUILD,
    installedBuild: buildOnDisk || undefined,
    updateAvailable: !!binary && !!buildOnDisk && buildOnDisk !== LLAMA_CPP_BUILD,
    recommended: asset
      ? {
          backend: asset.backend,
          filename: asset.filename,
          url: asset.url,
          note: asset.note,
          bytes: asset.bytes + (asset.runtimeBytes ?? 0),
          sha256: asset.sha256,
          runtimeBytes: asset.runtimeBytes
        }
      : null,
    downloading: runtimeBusy,
    downloadPct: runtimeBusy ? runtimePct : undefined,
    componentsDir: rosaComponentsDir()
  }
}

async function findExtractedBinary(dir: string): Promise<string | null> {
  const names = new Set(process.platform === 'win32' ? ['llama-server.exe', 'llama-server'] : ['llama-server'])
  const stack = [dir]
  while (stack.length) {
    const current = stack.pop()!
    const entries = await fsp.readdir(current, { withFileTypes: true })
    for (const entry of entries) {
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) stack.push(full)
      else if (names.has(entry.name)) return full
    }
  }
  return null
}

async function archiveReady(file: string, bytes: number): Promise<boolean> {
  try {
    const st = await fsp.stat(file)
    return st.size === bytes
  } catch {
    return false
  }
}

async function sha256File(file: string): Promise<string> {
  const hash = createHash('sha256')
  const handle = await fsp.open(file, 'r')
  try {
    const buf = Buffer.alloc(1024 * 1024)
    for (;;) {
      const { bytesRead } = await handle.read(buf, 0, buf.length, null)
      if (bytesRead <= 0) break
      hash.update(buf.subarray(0, bytesRead))
    }
  } finally {
    await handle.close()
  }
  return hash.digest('hex')
}

async function assertDigest(file: string, filename: string, removeOnMismatch: boolean): Promise<void> {
  const actual = await sha256File(file)
  if (!digestMatches(filename, actual)) {
    if (removeOnMismatch) await fsp.rm(file, { force: true })
    throw new Error(`The engine file ${filename} does not match its published SHA-256, so it was not installed.`)
  }
}

function platformTag(): string {
  if (process.platform === 'win32') return 'windows'
  if (process.platform === 'darwin') return 'macos'
  return 'linux'
}

async function installVerifiedArchive(
  asset: LlamaAsset,
  archive: string,
  runtimeArchive: string | undefined,
  removeOnMismatch: boolean
): Promise<string> {
  await assertDigest(archive, asset.filename, removeOnMismatch)
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64'
  const dest = enginePackageDir(rosaComponentsDir(), LLAMA_CPP_BUILD, platformTag(), arch, asset.backend)
  await fsp.rm(dest, { recursive: true, force: true })
  await fsp.mkdir(dest, { recursive: true })
  await extractArchive(archive, dest)
  if (asset.runtimeFilename) {
    if (!runtimeArchive) throw new Error('The CUDA runtime archive is missing.')
    await assertDigest(runtimeArchive, asset.runtimeFilename, removeOnMismatch)
    await extractArchive(runtimeArchive, dest)
  }
  const binary = await findExtractedBinary(dest)
  if (!binary) throw new Error('The llama.cpp archive did not contain llama-server.')
  if (process.platform !== 'win32') await fsp.chmod(binary, 0o755)
  await writeFileAtomic(
    path.join(dest, 'engine.json'),
    JSON.stringify(
      {
        build: LLAMA_CPP_BUILD,
        backend: asset.backend,
        filename: asset.filename,
        sha256: asset.sha256,
        runtimeFilename: asset.runtimeFilename ?? null,
        runtimeSha256: asset.runtimeSha256 ?? null,
        binary
      },
      null,
      2
    )
  )
  await saveSettings({ llamaServerPath: binary })
  log('engine', 'info', `llama-server installed at ${binary}`)
  return binary
}

export async function installRuntime(): Promise<RuntimeInfo> {
  if (runtimeBusy) return runtimeInfo()
  if (state === 'running' || state === 'starting') await engineStop()
  const hw = await hardware()
  const asset = recommendedAsset(hw)
  if (!asset) throw new Error('llama.cpp does not publish a build for this operating system and CPU.')
  const downloadDir = path.join(rosaComponentsDir(), 'downloads')
  await fsp.mkdir(downloadDir, { recursive: true })
  const archive = path.join(downloadDir, asset.filename)
  runtimeBusy = true
  runtimePct = 0
  const ac = new AbortController()
  runtimeAbort = ac
  log('engine', 'info', `downloading llama.cpp ${LLAMA_CPP_BUILD} (${asset.backend})`)
  emit()
  try {
    const engineShare = asset.runtimeBytes ? asset.bytes / (asset.bytes + asset.runtimeBytes) : 1
    if (!(await archiveReady(archive, asset.bytes))) {
      await downloadToFile({
        url: asset.url,
        dest: archive,
        signal: ac.signal,
        onProgress: (received, total) => {
          const pct = total > 0 ? received / total : 0
          runtimePct = Math.min(99, Math.round(pct * engineShare * 100))
          emit()
        }
      })
    }
    let runtimeArchive: string | undefined
    if (asset.runtimeFilename && asset.runtimeUrl && asset.runtimeBytes) {
      runtimeArchive = path.join(downloadDir, asset.runtimeFilename)
      if (!(await archiveReady(runtimeArchive, asset.runtimeBytes))) {
        await downloadToFile({
          url: asset.runtimeUrl,
          dest: runtimeArchive,
          signal: ac.signal,
          onProgress: (received, total) => {
            const pct = total > 0 ? received / total : 0
            runtimePct = Math.min(99, Math.round((engineShare + pct * (1 - engineShare)) * 100))
            emit()
          }
        })
      }
    }
    runtimePct = 99
    emit()
    await installVerifiedArchive(asset, archive, runtimeArchive, true)
    return runtimeInfo()
  } finally {
    runtimeBusy = false
    runtimeAbort = null
    runtimePct = 0
    emit()
  }
}

/** Install an engine archive the user already downloaded. The digest must match this PC's package. */
export async function installRuntimeFromFile(archivePath: string): Promise<RuntimeInfo> {
  if (runtimeBusy) return runtimeInfo()
  const hw = await hardware()
  const asset = recommendedAsset(hw)
  if (!asset) throw new Error('llama.cpp does not publish a build for this operating system and CPU.')
  const name = path.basename(archivePath)
  if (name !== asset.filename) {
    throw new Error(`Choose ${asset.filename} for this computer.`)
  }
  runtimeBusy = true
  runtimePct = 0
  emit()
  try {
    let runtimeArchive: string | undefined
    if (asset.runtimeFilename) {
      const beside = path.join(path.dirname(archivePath), asset.runtimeFilename)
      if (!existsSync(beside)) {
        throw new Error(`Place ${asset.runtimeFilename} in the same folder as the engine archive.`)
      }
      runtimeArchive = beside
    }
    await installVerifiedArchive(asset, archivePath, runtimeArchive, false)
    return runtimeInfo()
  } finally {
    runtimeBusy = false
    runtimePct = 0
    emit()
  }
}

async function extractArchive(archive: string, dest: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const proc = spawn('tar', ['-xf', archive, '-C', dest], { windowsHide: true })
    let err = ''
    proc.stderr?.on('data', (d: Buffer) => {
      err += d.toString()
    })
    proc.on('error', reject)
    proc.on('close', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`Could not extract ${path.basename(archive)} (tar exit ${code}). ${err.slice(0, 200)}`))
    })
  })
}

async function pollHealth(port: number, attempts: number, signal?: AbortSignal): Promise<boolean> {
  for (let i = 0; i < attempts; i++) {
    if (signal?.aborted) return false
    try {
      const settings = await loadSettings()
      const res = await fetch(`${engineOrigin({ ...settings, enginePort: port })}/health`, { signal: AbortSignal.timeout(2000) })
      if (res.ok) return true
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 1500))
  }
  return false
}

function watchOutput(proc: ChildProcess): void {
  const onData = (data: Buffer | string): void => {
    for (const line of data.toString().split(/\r?\n/)) {
      if (!line.trim()) continue
      const speed = TOK_S.exec(line)
      if (speed) speedTokS = Number(speed[1])
      log('engine', 'debug', line)
    }
  }
  proc.stdout?.on('data', onData)
  proc.stderr?.on('data', onData)
}

async function spawnServer(binary: string, args: string[]): Promise<ChildProcess> {
  log('engine', 'info', `spawning ${path.basename(binary)} ${args.join(' ')}`)
  const proc = spawn(binary, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
  watchOutput(proc)
  proc.on('exit', (code) => {
    if (child !== proc) return
    if (state === 'starting' || state === 'running') {
      state = 'error'
      lastError = `llama-server exited with code ${code}`
      log('engine', 'error', lastError)
    } else {
      state = 'stopped'
    }
    child = null
    emit()
  })
  return proc
}

async function killChild(proc: ChildProcess): Promise<void> {
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      try {
        proc.kill('SIGKILL')
      } catch {
        /* already gone */
      }
      resolve()
    }, 5000)
    proc.once('exit', () => {
      clearTimeout(timer)
      resolve()
    })
    try {
      proc.kill()
    } catch {
      clearTimeout(timer)
      resolve()
    }
  })
}

export async function engineStart(
  modelId: string,
  opts?: { contextLength?: number; gpuLayers?: number }
): Promise<EngineStatus> {
  const settings = await loadSettings()
  if (state === 'running' || state === 'starting') return { ...buildStatus(), port: settings.enginePort }
  const list = await loadInstalledModels()
  const model = list.find((m) => m.id === modelId) ?? list.find((m) => m.catalogId === modelId)
  if (!model) {
    state = 'error'
    lastError = `Model "${modelId}" is not installed.`
    emit()
    return buildStatus()
  }
  const binary = await findServerBinary()
  if (!binary) {
    state = 'error'
    lastError = 'llama-server is not installed. Download the engine for this computer from Models, or set the binary path in Settings.'
    log('engine', 'error', lastError)
    emit()
    return buildStatus()
  }
  const catalogModel = CATALOG.find((m) => m.id === model.catalogId)
  const catalogPack =
    catalogModel?.packs.find((pack) => pack.id === model.packId) ??
    catalogModel?.packs.find((pack) => pack.files?.some((file) => file.fileName === model.fileName) || pack.url.endsWith(model.fileName))
  const shape = catalogModel
    ? catalogPack
      ? packShape(catalogModel, catalogPack)
      : {
          sizeGb: model.sizeGb,
          layers: catalogModel.layers,
          contextMax: catalogModel.contextLength,
          kvGbPer4k: catalogModel.kvGbPer4k,
          moe: catalogModel.moe,
          overrideTensor: catalogModel.overrideTensor
        }
    : { sizeGb: model.sizeGb, layers: 32, contextMax: 8192, kvGbPer4k: 0.5 }
  const hw = await hardware()
  const requestedCtx = opts?.contextLength && opts.contextLength > 0 ? opts.contextLength : settings.contextLength
  const requestedLayers = opts?.gpuLayers != null && opts.gpuLayers >= 0 ? opts.gpuLayers : settings.gpuLayers
  const plan = planRun(machineFromHardware(hw), shape, {
    contextLength: requestedCtx > 0 ? requestedCtx : undefined,
    gpuLayers: requestedLayers >= 0 ? requestedLayers : undefined
  })
  if (plan.zone === 'too-big') {
    state = 'error'
    lastError = plan.reason
    emit()
    return buildStatus()
  }

  const port = settings.enginePort
  listenPort = port
  state = 'starting'
  lastError = undefined
  speedTokS = undefined
  currentModelId = model.id
  currentModelName = model.name || model.fileName
  appliedPlan = plan
  appliedBackend = hw.recommendedBackend
  emit()

  const promptCacheDir = path.join(rosaRoot(), 'prompt-cache')
  if (plan.placement === 'disk-stream') await fsp.mkdir(promptCacheDir, { recursive: true })
  log(
    'engine',
    'info',
    `plan ${plan.placement} ctx ${plan.contextLength} gpu ${plan.gpuLayers} load ${plan.loadMode} lazy ${plan.lazyMode}` +
      (plan.cpuMoe ? ` cpu-moe cache ${plan.moeCacheMib} MiB` : '')
  )
  const host = settings.engineHost || '127.0.0.1'
  const apiKey = settings.engineApiKey?.trim() || undefined
  const extras = {
    mmprojPath: model.mmprojPath,
    draftPath: model.draftPath,
    specType: model.specType,
    specDraftNMax: model.specDraftNMax
  }
  const full = llamaServerArgs({
    modelPath: model.path,
    port,
    plan,
    host,
    apiKey,
    promptCacheDir: plan.placement === 'disk-stream' ? promptCacheDir : undefined,
    ...extras
  })
  child = await spawnServer(binary, full)
  let healthy = await pollHealth(port, 40)
  if (!healthy && child && state === 'starting') {
    log('engine', 'warn', 'llama-server did not become healthy with the full flag set; retrying with the basic flags')
    const failed = child
    child = null
    await killChild(failed)
    state = 'starting'
    const minimal = llamaServerArgs({ modelPath: model.path, port, plan, host, apiKey, minimal: true, ...extras })
    child = await spawnServer(binary, minimal)
    healthy = await pollHealth(port, 40)
  }
  if (healthy) {
    state = 'running'
    startedAt = Date.now()
    log('engine', 'info', `engine running ${currentModelName} on ${clientHost(host)}:${port} (ctx ${plan.contextLength}, gpu layers ${plan.gpuLayers})`)
  } else if (state === 'starting') {
    state = 'error'
    lastError = 'llama-server did not become healthy. See the engine log for the reason.'
    log('engine', 'error', lastError)
    if (child) {
      const failed = child
      child = null
      await killChild(failed)
    }
  }
  emit()
  return buildStatus()
}

export async function engineStop(): Promise<EngineStatus> {
  if (child) {
    state = 'stopping'
    emit()
    const proc = child
    child = null
    await killChild(proc)
    log('engine', 'info', 'engine stopped')
  }
  state = 'stopped'
  startedAt = 0
  speedTokS = undefined
  emit()
  return buildStatus()
}

export function engineStatus(): EngineStatus {
  return buildStatus()
}

export function engineLogs(limit?: number): ReturnType<typeof getLogs> {
  return getLogs({ source: 'engine', limit })
}
