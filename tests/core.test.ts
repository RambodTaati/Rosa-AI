import { describe, expect, it } from 'vitest'
import { interpretDownloadStatus, looksLikeGguf, rangeRequestHeaders, totalBytesFromHeaders } from '../src/shared/download-plan'
import { llamaServerArgs, planRun } from '../src/shared/fit'
import { parseLspci, parseNvidiaDriverMajor, parseNvidiaSmi, parseWindowsVideoJson, vramGbFromBytes } from '../src/shared/hardware-parse'
import { pickLlamaAsset } from '../src/shared/llama-assets'
import { digestMatches, cudartArchive } from '../src/shared/engine-digest'
import {
  enginePackageDir,
  layoutForRoot,
  legacyDataDir,
  legacyEngineDir,
  modelFolderLabel,
  resolveInstallRoot,
  rewritePrefix
} from '../src/shared/install-layout'
import { readFileSync } from 'node:fs'
import { resolveSafe } from '../src/shared/path-safe'
import { parseSkillMarkdown, serializeSkillMarkdown, skillSlug } from '../src/shared/skill-md'
import { renderToolTemplate } from '../src/shared/tool-template'
import { toAnthropicMessages, toOpenAiMessages } from '../src/shared/wire-messages'
import { CATALOG } from '../src/shared/catalog'
import {
  clearQueue,
  emptyQueue,
  enqueue,
  holdQueue,
  moveQueued,
  peekSend,
  releaseQueue,
  removeQueued,
  updateQueued
} from '../src/shared/message-queue'
import { firstShard, packShards, splitShard } from '../src/shared/shards'
import { localeTables } from '../src/shared/i18n'

describe('fit planner', () => {
  const pack = { sizeGb: 5, layers: 36, contextMax: 32768, kvGbPer4k: 0.5 }

  it('offloads every layer when VRAM is ample', () => {
    const plan = planRun({ ramGb: 32, vramGb: 24, unified: false, cpuCores: 8 }, pack)
    expect(plan.zone).not.toBe('too-big')
    expect(plan.gpuLayers).toBe(36)
    expect(plan.contextLength).toBeGreaterThanOrEqual(8192)
    expect(plan.flashAttn).toBe(true)
  })

  it('uses the CPU when there is no GPU memory', () => {
    const plan = planRun({ ramGb: 16, vramGb: 0, unified: false, cpuCores: 4 }, pack)
    expect(plan.gpuLayers).toBe(0)
    expect(plan.zone).toBe('cpu')
  })

  it('streams a dense pack that is larger than RAM when the KV cache still fits', () => {
    const plan = planRun({ ramGb: 8, vramGb: 0, unified: false, cpuCores: 4 }, { ...pack, sizeGb: 40 })
    expect(plan.zone).toBe('stream')
    expect(plan.placement).toBe('disk-stream')
    expect(plan.loadMode).toBe('mmap')
    expect(plan.lazyMode).toBe('on')
    expect(plan.nCpuFfn).toBe(36)
    const args = llamaServerArgs({ modelPath: 'C:/models/big.gguf', port: 8757, plan })
    expect(args).toContain('--lazy-mode')
    expect(args[args.indexOf('--lazy-mode') + 1]).toBe('on')
    expect(args).toContain('--n-cpu-ffn')
  })

  it('refuses a pack whose KV cache cannot stay in RAM', () => {
    const plan = planRun(
      { ramGb: 2, vramGb: 0, unified: false, cpuCores: 4 },
      { ...pack, sizeGb: 4, kvGbPer4k: 8 }
    )
    expect(plan.zone).toBe('too-big')
  })

  it('refuses a pack that does not fit on the free disk', () => {
    const plan = planRun({ ramGb: 32, vramGb: 24, unified: false, cpuCores: 8, diskFreeGb: 10 }, { ...pack, sizeGb: 40 })
    expect(plan.zone).toBe('too-big')
  })

  it('keeps MoE experts on the CPU and sizes a GPU expert cache', () => {
    const moe = { ...pack, sizeGb: 19, layers: 48, moe: { expertShare: 0.9, totalExperts: 128, activeExperts: 8 } }
    const plan = planRun({ ramGb: 16, vramGb: 8, unified: false, cpuCores: 8 }, moe)
    expect(plan.placement).toBe('moe-cache')
    expect(plan.cpuMoe).toBe(true)
    expect(plan.moeCacheMib).toBeGreaterThanOrEqual(256)
    expect(plan.zone).not.toBe('too-big')
    const args = llamaServerArgs({ modelPath: 'C:/models/moe.gguf', port: 8757, plan })
    expect(args).toContain('--cpu-moe')
    expect(args[args.indexOf('--moe-cache-mib') + 1]).toBe(String(plan.moeCacheMib))
    expect(args).toContain('--moe-cache-cpu-share')
  })

  it('maps a MoE pack that is larger than RAM and reads it from disk', () => {
    const moe = {
      sizeGb: 86,
      layers: 94,
      contextMax: 40960,
      kvGbPer4k: 0.8,
      moe: { expertShare: 0.92, totalExperts: 128, activeExperts: 8 }
    }
    const plan = planRun({ ramGb: 16, vramGb: 0, unified: false, cpuCores: 8, diskFreeGb: 200 }, moe)
    expect(plan.zone).toBe('stream')
    expect(plan.placement).toBe('disk-stream')
    expect(plan.cpuMoe).toBe(true)
    expect(plan.lazyMode).toBe('on')
    expect(plan.moeCacheMib).toBe(0)
  })

  it('emits llama-server flags for a planned run', () => {
    const plan = planRun({ ramGb: 32, vramGb: 12, unified: false, cpuCores: 8 }, pack)
    const args = llamaServerArgs({ modelPath: 'C:/models/qwen.gguf', port: 8757, plan })
    expect(args).toContain('-ngl')
    expect(args).toContain('--jinja')
    expect(args).toContain('--load-mode')
    expect(args[args.indexOf('--port') + 1]).toBe('8757')
  })
})

describe('sharded GGUF packs', () => {
  it('reads llama.cpp split names and points the server at the first shard', () => {
    expect(splitShard('Qwen3-235B-A22B-Q2_K-00002-of-00002.gguf')).toEqual({ index: 2, total: 2 })
    expect(splitShard('model.gguf')).toBeNull()
    const pack = CATALOG.find((model) => model.id === 'qwen3-235b-a22b')?.packs[0]
    expect(pack?.files?.length).toBe(2)
    const shards = packShards(pack!)
    expect(firstShard(shards).fileName).toContain('00001-of-00002')
    expect(shards.every((shard) => shard.url.includes('.gguf'))).toBe(true)
  })

  it('keeps the gated Llama pack behind a token flag', () => {
    const pack = CATALOG.find((model) => model.id === 'llama-3.1-8b')?.packs[0]
    expect(pack?.gated).toBe(true)
  })
})

describe('message queue', () => {
  it('sends queued messages in order and keeps them when stopped', () => {
    let queue = emptyQueue()
    queue = enqueue(queue, { id: 'a', text: 'اول' })
    queue = enqueue(queue, { id: 'b', text: 'second' })
    queue = enqueue(queue, { id: 'c', text: 'سوم' })
    expect(peekSend(queue)?.id).toBe('a')
    queue = holdQueue(queue)
    expect(peekSend(queue)).toBeNull()
    expect(queue.items.map((item) => item.id)).toEqual(['a', 'b', 'c'])
    queue = releaseQueue(queue)
    expect(peekSend(queue)?.text).toBe('اول')
  })

  it('edits, reorders, removes, and clears without dropping the hold rules', () => {
    let queue = emptyQueue()
    queue = enqueue(queue, { id: 'a', text: 'one' })
    queue = enqueue(queue, { id: 'b', text: 'two' })
    queue = updateQueued(queue, 'b', 'دو')
    queue = moveQueued(queue, 'b', -1)
    expect(queue.items.map((item) => item.text)).toEqual(['دو', 'one'])
    queue = removeQueued(queue, 'a')
    expect(queue.items).toHaveLength(1)
    queue = holdQueue(queue)
    queue = clearQueue()
    expect(queue.items).toEqual([])
    expect(queue.held).toBe(false)
  })
})

describe('downloads', () => {
  it('resumes with a Range header and accepts 206', () => {
    expect(rangeRequestHeaders(100)).toEqual({ Range: 'bytes=100-' })
    expect(interpretDownloadStatus(206, 100)).toBe('append')
    expect(interpretDownloadStatus(200, 100)).toBe('overwrite')
    expect(interpretDownloadStatus(416, 100)).toBe('already-complete')
    expect(totalBytesFromHeaders(206, 'bytes 100-199/500', '100', 100)).toBe(500)
  })

  it('recognizes GGUF magic', () => {
    expect(looksLikeGguf(Uint8Array.from([0x47, 0x47, 0x55, 0x46]))).toBe(true)
    expect(looksLikeGguf(Uint8Array.from([0x00, 0x01, 0x02, 0x03]))).toBe(false)
  })
})

describe('llama assets', () => {
  it('picks CUDA 12.4 on Windows when the driver is older than 580', () => {
    const asset = pickLlamaAsset({ platform: 'win32', arch: 'x64', gpu: 'nvidia', nvidiaDriverMajor: 560 })
    expect(asset?.filename).toContain('win-cuda-12.4-x64')
  })

  it('picks CUDA 13.5 when the driver is 580 or newer', () => {
    const asset = pickLlamaAsset({ platform: 'win32', arch: 'x64', gpu: 'nvidia', nvidiaDriverMajor: 580 })
    expect(asset?.backend).toBe('cuda13')
  })

  it('has no Intel Mac build', () => {
    expect(pickLlamaAsset({ platform: 'darwin', arch: 'x64', gpu: 'intel' })).toBeNull()
  })

  it('pins a SHA-256 and, on Windows CUDA, the matching runtime archive', () => {
    const cpu = pickLlamaAsset({ platform: 'linux', arch: 'x64', gpu: 'none' })
    expect(cpu?.sha256).toHaveLength(64)
    expect(digestMatches(cpu!.filename, cpu!.sha256)).toBe(true)
    expect(digestMatches(cpu!.filename, '0'.repeat(64))).toBe(false)
    const cuda = pickLlamaAsset({ platform: 'win32', arch: 'x64', gpu: 'nvidia', nvidiaDriverMajor: 560 })
    expect(cuda?.runtimeFilename).toBe('cudart-llama-bin-win-cuda-12.4-x64.zip')
    expect(cudartArchive(cuda!.filename)).toBe(cuda?.runtimeFilename)
    expect(cuda?.bytes).toBeGreaterThan(1_000_000)
  })
})

describe('install layout', () => {
  it('keeps data, engine and models inside the install folder', () => {
    expect(
      resolveInstallRoot({
        packaged: true,
        execPath: 'C:\\Users\\me\\AppData\\Local\\Rosa AI\\dist\\win-unpacked\\rosa.exe',
        cwd: 'C:\\Users\\me\\AppData\\Local\\Rosa AI',
        platform: 'win32',
        stableRoot: 'C:\\Users\\me\\AppData\\Local\\Rosa AI'
      })
    ).toBe('C:\\Users\\me\\AppData\\Local\\Rosa AI')
    expect(resolveInstallRoot({ packaged: true, execPath: 'C:\\Users\\me\\AppData\\Local\\Rosa AI\\rosa.exe', cwd: 'C:\\Users\\me', platform: 'win32' })).toBe('C:\\Users\\me\\AppData\\Local\\Rosa AI')
    expect(
      resolveInstallRoot({
        packaged: true,
        execPath: '/tmp/.mount_rosa/rosa',
        cwd: '/tmp',
        platform: 'linux',
        appImagePath: '/home/me/Apps/rosa.AppImage'
      })
    ).toBe('/home/me/Apps')
    expect(layoutForRoot('/home/me/Apps', 'linux').chromium).toBe('/home/me/Apps/data/chromium')
    expect(layoutForRoot('C:\\Users\\me\\AppData\\Local\\Rosa AI', 'win32')).toEqual({
      root: 'C:\\Users\\me\\AppData\\Local\\Rosa AI',
      data: 'C:\\Users\\me\\AppData\\Local\\Rosa AI\\data',
      engine: 'C:\\Users\\me\\AppData\\Local\\Rosa AI\\engine',
      models: 'C:\\Users\\me\\AppData\\Local\\Rosa AI\\models',
      chromium: 'C:\\Users\\me\\AppData\\Local\\Rosa AI\\data\\chromium'
    })
    expect(
      resolveInstallRoot({
        packaged: true,
        execPath: 'C:\\Users\\me\\AppData\\Local\\Temp\\rosa.exe',
        portableDir: 'C:\\Users\\me\\RosaPortable',
        cwd: 'C:\\Temp',
        platform: 'win32'
      })
    ).toBe('C:\\Users\\me\\RosaPortable')
    expect(layoutForRoot('C:\\build\\rosa\\dist\\win-unpacked', 'win32')).toEqual({
      root: 'C:\\build\\rosa\\dist\\win-unpacked',
      data: 'C:\\build\\rosa\\dist\\win-unpacked\\data',
      engine: 'C:\\build\\rosa\\dist\\win-unpacked\\engine',
      models: 'C:\\build\\rosa\\dist\\win-unpacked\\models',
      chromium: 'C:\\build\\rosa\\dist\\win-unpacked\\data\\chromium'
    })
    expect(legacyEngineDir({ platform: 'win32', home: 'C:\\Users\\me', localAppData: 'C:\\Users\\me\\AppData\\Local' })).toBe(
      'C:\\Users\\me\\AppData\\Local\\Rosa\\components\\engine'
    )
    expect(legacyDataDir({ platform: 'win32', home: 'C:\\Users\\me', appData: 'C:\\Users\\me\\AppData\\Roaming' })).toBe(
      'C:\\Users\\me\\AppData\\Roaming\\Rosa\\rosa'
    )
    expect(enginePackageDir('C:\\Users\\me\\AppData\\Local\\Rosa AI\\engine', 'b13465', 'windows', 'x64', 'cpu')).toBe(
      'C:\\Users\\me\\AppData\\Local\\Rosa AI\\engine\\b13465-windows-x64-cpu'
    )
    expect(rewritePrefix('C:\\Users\\me\\Documents\\Rosa\\Models\\a.gguf', 'C:\\Users\\me\\Documents\\Rosa\\Models', 'C:\\Users\\me\\AppData\\Local\\Rosa AI\\models')).toBe(
      'C:\\Users\\me\\AppData\\Local\\Rosa AI\\models\\a.gguf'
    )
    expect(modelFolderLabel('C:\\Users\\me\\AppData\\Local\\Rosa AI\\models')).toBe('C:\\Users\\me\\AppData\\Local\\Rosa AI\\models')
  })

  it('names the Windows executable rosa.exe and does not require signing', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
      scripts: Record<string, string>
      build: {
        executableName: string
        forceCodeSigning: boolean
        win: { icon: string; executableName: string; signExecutable: boolean }
        nsis: { perMachine: boolean; allowToChangeInstallationDirectory: boolean; allowElevation: boolean; deleteAppDataOnUninstall: boolean }
      }
    }
    expect(pkg.build.executableName).toBe('rosa')
    expect(pkg.build.forceCodeSigning).toBe(false)
    expect(pkg.build.win.icon).toBe('build/icon.ico')
    expect(pkg.build.win.executableName).toBe('rosa')
    expect(pkg.build.win.signExecutable).toBe(false)
    expect(pkg.build.nsis.perMachine).toBe(false)
    expect(pkg.build.nsis.allowToChangeInstallationDirectory).toBe(true)
    expect(pkg.build.nsis.allowElevation).toBe(false)
    expect(readFileSync(new URL('../build/installer.nsh', import.meta.url), 'utf8')).toContain('Program Files')
    expect(readFileSync(new URL('../build/installer.nsh', import.meta.url), 'utf8')).toContain('customRemoveFiles')
    expect(readFileSync(new URL('../build/installer.nsh', import.meta.url), 'utf8')).toContain('$LOCALAPPDATA\\Rosa AI')
    expect(readFileSync(new URL('../build/installer.nsh', import.meta.url), 'utf8')).toContain('GetDParameter')
    expect(readFileSync(new URL('../build/installer.nsh', import.meta.url), 'utf8')).not.toContain('D:\\rosa')
    expect(readFileSync(new URL('../build/installer.nsh', import.meta.url), 'utf8')).not.toContain('StrCpy $INSTDIR "$LOCALAPPDATA\\Programs\\Rosa"')
    expect(readFileSync(new URL('../build/installer.nsh', import.meta.url), 'utf8')).toContain('$INSTDIR\\data\\updater\\installer.exe')
    expect(readFileSync(new URL('../build/installer.nsh', import.meta.url), 'utf8')).toContain('rosa-updater')
    expect(readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8')).toContain('requestSingleInstanceLock')
    expect(pkg.build.nsis.deleteAppDataOnUninstall).toBe(false)
    expect(pkg.scripts['dist:win']).toContain('dist-win')
    expect(pkg.scripts['build:win']).toContain('dist-win')
  })
})

describe('hardware parsers', () => {
  it('reads nvidia-smi csv and driver major', () => {
    const gpus = parseNvidiaSmi('NVIDIA GeForce RTX 4090, 24564 MiB\n')
    expect(gpus[0]?.vramGb).toBeGreaterThan(20)
    expect(parseNvidiaDriverMajor('560.94')).toBe(560)
  })

  it('treats wrapped Windows AdapterRAM as at least 4 GB', () => {
    const gpus = parseWindowsVideoJson(JSON.stringify({ Name: 'NVIDIA GeForce RTX 3060', AdapterRAM: 4293918720 }))
    expect(gpus[0]?.vendor).toBe('nvidia')
    expect(gpus[0]?.vramGb).toBe(4)
  })

  it('reads lspci and sysfs bytes', () => {
    const gpus = parseLspci('01:00.0 VGA compatible controller: NVIDIA Corporation GA102')
    expect(gpus[0]?.vendor).toBe('nvidia')
    expect(vramGbFromBytes(String(8 * 2 ** 30))).toBe(8)
  })
})

describe('skills, paths, tools, wire format', () => {
  it('round-trips SKILL.md and rejects traversal', () => {
    expect(skillSlug('../etc')).toBe('etc')
    expect(() => skillSlug('!!!')).toThrow()
    const md = serializeSkillMarkdown({
      name: 'Deploy notes',
      description: 'When shipping',
      version: '1.0.0',
      tags: ['ops'],
      body: 'Run the tests.'
    })
    const parsed = parseSkillMarkdown(md)
    expect(parsed.name).toBe('Deploy notes')
    expect(parsed.body).toContain('Run the tests')
  })

  it('keeps file tools inside the workspace', () => {
    expect(resolveSafe('/tmp/work', 'notes/a.txt')).toContain('notes')
    expect(() => resolveSafe('/tmp/work', '../secret')).toThrow()
  })

  it('rejects shell metacharacters in tool arguments', () => {
    expect(renderToolTemplate('echo {{text}}', { text: 'hello' })).toBe('echo hello')
    expect(() => renderToolTemplate('echo {{text}}', { text: 'a; rm -rf /' })).toThrow()
  })

  it('sends OpenAI tool_calls and Anthropic tool_use blocks', () => {
    const messages = [
      {
        role: 'assistant' as const,
        content: '',
        toolCalls: [{ id: 'c1', type: 'function' as const, function: { name: 'remember', arguments: '{"key":"city"}' } }]
      },
      { role: 'tool' as const, content: 'saved', toolCallId: 'c1' }
    ]
    const openai = toOpenAiMessages(messages)
    expect(openai[0]).toMatchObject({ tool_calls: [{ id: 'c1' }] })
    expect(openai[1]).toMatchObject({ role: 'tool', tool_call_id: 'c1' })
    const anthropic = toAnthropicMessages(messages)
    const assistant = anthropic.messages[0]?.content as { type: string }[]
    expect(assistant[0]?.type).toBe('tool_use')
  })
})

describe('catalog and i18n', () => {
  it('lists public GGUF downloads', () => {
    expect(CATALOG.length).toBeGreaterThan(8)
    for (const model of CATALOG) {
      expect(model.packs.length).toBeGreaterThan(0)
      for (const pack of model.packs) {
        expect(pack.url.startsWith('https://')).toBe(true)
        expect(pack.url.toLowerCase()).toContain('.gguf')
      }
    }
  })

  it('translates every English key into every locale', () => {
    const tables = localeTables()
    const english = Object.keys(tables.en).sort()
    for (const locale of Object.keys(tables) as (keyof typeof tables)[]) {
      expect(Object.keys(tables[locale]).sort()).toEqual(english)
      for (const key of english) {
        expect(tables[locale][key]?.trim().length).toBeGreaterThan(0)
      }
    }
  })
})
