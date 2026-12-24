import { readFile, writeFile } from 'node:fs/promises'
import { makeTestTemp } from './temp-dir'
import * as path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  assertDistinctPorts,
  clientHost,
  isHost,
  isPort,
  normalizeEngine,
  normalizeRemote,
  normalizeServe,
  parseBaseUrl,
  withConnections
} from '../src/shared/connection'
import { CATALOG } from '../src/shared/catalog'
import { llamaServerArgs, planRun } from '../src/shared/fit'
import { catalogPackShape } from '../src/shared/catalog'
import { packShards } from '../src/shared/shards'
import { LLAMA_CPP_BUILD } from '../src/shared/llama-assets'
import { readFileSync } from 'node:fs'

describe('connection validation', () => {
  it('accepts IPs, hostnames, and bind-all addresses', () => {
    expect(isHost('127.0.0.1')).toBe(true)
    expect(isHost('10.1.2.20')).toBe(true)
    expect(isHost('localhost')).toBe(true)
    expect(isHost('gpu-box.local')).toBe(true)
    expect(isHost('0.0.0.0')).toBe(true)
    expect(isHost('0.0.0.0', true)).toBe(true)
    expect(isHost('::', true)).toBe(true)
    expect(isHost('not a host')).toBe(false)
    expect(isHost('999.1.1.1')).toBe(false)
  })

  it('accepts ports from 1 to 65535 only', () => {
    expect(isPort(1)).toBe(true)
    expect(isPort(8757)).toBe(true)
    expect(isPort(65535)).toBe(true)
    expect(isPort(0)).toBe(false)
    expect(isPort(65536)).toBe(false)
    expect(isPort(8757.5)).toBe(false)
  })

  it('parses http and https base URLs and rejects other schemes', () => {
    expect(parseBaseUrl('http://10.1.2.8:11434').baseUrl).toBe('http://10.1.2.8:11434/v1')
    expect(parseBaseUrl('https://llm.example:443/v1').host).toBe('llm.example')
    expect(() => parseBaseUrl('ftp://127.0.0.1:21')).toThrow(/http/)
    expect(() => parseBaseUrl('127.0.0.1:8757')).toThrow()
  })

  it('normalizes engine, serve, and remote endpoints', () => {
    const engine = normalizeEngine({ engineHost: '0.0.0.0', enginePort: 8757, engineApiKey: ' secret ' })
    expect(engine.engineBaseUrl).toBe('http://127.0.0.1:8757')
    expect(engine.engineApiKey).toBe('secret')
    expect(clientHost('0.0.0.0')).toBe('127.0.0.1')
    const serve = normalizeServe({ serveBind: '0.0.0.0', servePort: 8756 })
    expect(serve.serveBaseUrl).toBe('http://127.0.0.1:8756')
    const remote = normalizeRemote({
      name: 'Studio',
      host: '10.1.2.40',
      port: 1234,
      baseUrl: 'http://10.1.2.40:1234',
      apiKey: ''
    })
    expect(remote.baseUrl).toBe('http://10.1.2.40:1234/v1')
    expect(() => normalizeRemote({ name: '', host: '127.0.0.1', port: 1234 })).toThrow(/name/)
    expect(() => normalizeEngine({ engineHost: 'bad host', enginePort: 8757 })).toThrow()
    expect(() => normalizeServe({ serveBind: '127.0.0.1', servePort: 70000 })).toThrow()
    expect(() => assertDistinctPorts(8756, 8756)).toThrow(/same port/)
  })
})

describe('connection persistence', () => {
  it('round-trips connection settings through JSON', async () => {
    const dir = await makeTestTemp('rosa-settings-')
    const file = path.join(dir, 'settings.json')
    const remote = normalizeRemote({
      id: 'remote-lab',
      name: 'Lab box',
      host: '10.0.0.8',
      port: 8080,
      apiKey: 'k'
    })
    const saved = withConnections({
      engineHost: '0.0.0.0',
      enginePort: 8760,
      engineApiKey: 'engine-key',
      serveBind: '0.0.0.0',
      servePort: 8761,
      remoteEndpoints: [remote],
      activeRemoteId: 'remote-lab'
    })
    await writeFile(file, JSON.stringify(saved, null, 2), 'utf8')
    const loaded = withConnections(JSON.parse(await readFile(file, 'utf8')) as typeof saved)
    expect(loaded.engineHost).toBe('0.0.0.0')
    expect(loaded.enginePort).toBe(8760)
    expect(loaded.engineBaseUrl).toBe('http://127.0.0.1:8760')
    expect(loaded.engineApiKey).toBe('engine-key')
    expect(loaded.serveBind).toBe('0.0.0.0')
    expect(loaded.servePort).toBe(8761)
    expect(loaded.remoteEndpoints).toEqual([remote])
    expect(loaded.activeRemoteId).toBe('remote-lab')
  })

  it('fills defaults when an older settings file has no connection fields', () => {
    const loaded = withConnections({ enginePort: 8757, servePort: 8756 })
    expect(loaded.engineHost).toBe('127.0.0.1')
    expect(loaded.serveBind).toBe('127.0.0.1')
    expect(loaded.remoteEndpoints).toEqual([])
    expect(loaded.engineBaseUrl).toBe('http://127.0.0.1:8757')
  })
})

describe('Qwen4 catalog', () => {
  const model = CATALOG.find((item) => item.id === 'qwen4-35b-a3b')

  it('lists only the released Qwen4-35B-A3B packs, with real shard names and digests', () => {
    expect(model).toBeTruthy()
    expect(CATALOG.some((item) => /qwen4-(27b|4b|flash)/i.test(item.id) || /qwen4-(27b|4b|flash)/i.test(item.name))).toBe(false)
    expect(model?.overrideTensor).toBe('per_layer_token_embd=CPU')
    expect(model?.layers).toBe(40)
    expect(model?.contextLength).toBe(1048576)
    const iq3 = model?.packs.find((pack) => pack.id === 'ud-iq3-xxs')
    expect(iq3?.files?.map((file) => file.fileName)).toEqual([
      'Qwen4-35B-A3B-UD-IQ3_XXS-00001-of-00002.gguf',
      'Qwen4-35B-A3B-UD-IQ3_XXS-00002-of-00002.gguf'
    ])
    expect(iq3?.lazyGb).toBeCloseTo(11.52025824, 5)
    expect(iq3?.files?.every((file) => file.sha256?.length === 64 && file.url.includes('unsloth/Qwen4-35B-A3B-GGUF'))).toBe(true)
    const ggml = model?.packs.find((pack) => pack.id === 'ggml-q4-k-m')
    expect(packShards(ggml!).map((file) => file.fileName)).toEqual([
      'Qwen4-35B-A3B-Q4_K_M-00001-of-00003.gguf',
      'Qwen4-35B-A3B-Q4_K_M-00002-of-00003.gguf',
      'Qwen4-35B-A3B-Q4_K_M-00003-of-00003.gguf'
    ])
    for (const pack of model?.packs ?? []) {
      expect(pack.files?.length).toBeGreaterThan(1)
      expect(pack.url).toContain('.gguf')
    }
  })

  it('keeps the Engram table on disk so a 3-bit pack can run with about 18 GB of RAM', () => {
    const pack = model!.packs.find((item) => item.id === 'ud-iq3-xxs')!
    const plan = planRun(
      { ramGb: 18, vramGb: 0, unified: false, cpuCores: 8, diskFreeGb: 80 },
      catalogPackShape(model!, pack)
    )
    expect(plan.zone).not.toBe('too-big')
    expect(plan.loadMode).toBe('mmap')
    expect(plan.lazyMode).toBe('on')
    expect(plan.cpuMoe).toBe(true)
    expect(plan.overrideTensor).toBe('per_layer_token_embd=CPU')
    const args = llamaServerArgs({ modelPath: 'C:/models/qwen4.gguf', port: 8757, plan, host: '0.0.0.0' })
    expect(args[args.indexOf('--host') + 1]).toBe('0.0.0.0')
    expect(args[args.indexOf('--load-mode') + 1]).toBe('mmap')
    expect(args[args.indexOf('--lazy-mode') + 1]).toBe('on')
    expect(args[args.indexOf('-ot') + 1]).toBe('per_layer_token_embd=CPU')
    expect(args).toContain('--cpu-moe')
  })

  it('pins llama.cpp b13465, the build that already contains Qwen4 support', () => {
    expect(LLAMA_CPP_BUILD).toBe('b13465')
  })
})

describe('windows packager', () => {
  it('opens a shell only for .cmd launchers so Program Files paths stay intact', () => {
    const src = readFileSync(new URL('../scripts/dist-win.mjs', import.meta.url), 'utf8')
    expect(src).toContain("shell: command.endsWith('.cmd')")
    expect(src).not.toContain('shell: true')
  })
})
