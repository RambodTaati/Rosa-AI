/**
 * Hardware probe. Parsing lives in shared/hardware-parse.ts so it can be
 * tested without a GPU. This file only runs the commands.
 */
import { exec } from 'node:child_process'
import { promises as fsp } from 'node:fs'
import * as os from 'node:os'
import type { GpuInfo, HardwareInfo } from '../shared/types'
import {
  parseLspci,
  parseNvidiaDriverMajor,
  parseNvidiaSmi,
  parseWindowsVideoJson,
  vramGbFromBytes
} from '../shared/hardware-parse'

export type ExecFn = (cmd: string, timeoutMs?: number) => Promise<string | null>

export function execCommand(cmd: string, timeoutMs = 12000): Promise<string | null> {
  return new Promise((resolve) => {
    exec(cmd, { timeout: timeoutMs, windowsHide: true, maxBuffer: 2 * 1024 * 1024 }, (err, stdout) => {
      resolve(err ? null : String(stdout ?? ''))
    })
  })
}

async function linuxVramByCard(): Promise<Map<string, number>> {
  const found = new Map<string, number>()
  let cards: string[] = []
  try {
    cards = await fsp.readdir('/sys/class/drm')
  } catch {
    return found
  }
  for (const card of cards) {
    if (!/^card\d+$/.test(card)) continue
    try {
      const raw = await fsp.readFile(`/sys/class/drm/${card}/device/mem_info_vram_total`, 'utf8')
      const gb = vramGbFromBytes(raw)
      if (gb > 0) found.set(card, gb)
    } catch {
      /* not an AMD card, or the file is absent */
    }
  }
  return found
}

function backendFor(gpus: GpuInfo[], platform: string): HardwareInfo['recommendedBackend'] {
  if (gpus.some((g) => g.vendor === 'nvidia')) return 'cuda'
  if (gpus.some((g) => g.vendor === 'amd')) return 'rocm'
  if (platform === 'darwin') return 'metal'
  if (gpus.some((g) => g.vendor === 'intel')) return platform === 'linux' ? 'sycl' : 'vulkan'
  if (gpus.length > 0) return 'vulkan'
  return 'cpu'
}

export async function probeHardware(run: ExecFn = execCommand): Promise<HardwareInfo> {
  const cpus = os.cpus()
  const cpuName = cpus[0]?.model?.trim() || 'Unknown CPU'
  const cpuCores = cpus.length || 1
  const ramGb = Math.round((os.totalmem() / 2 ** 30) * 10) / 10
  const gpus: GpuInfo[] = []
  const notes: string[] = []
  let nvidiaDriverMajor: number | undefined

  const nvidia = parseNvidiaSmi((await run('nvidia-smi --query-gpu=name,memory.total --format=csv,noheader,nounits')) ?? '')
  if (nvidia.length) {
    gpus.push(...nvidia)
    const driver = await run('nvidia-smi --query-gpu=driver_version --format=csv,noheader')
    nvidiaDriverMajor = driver ? parseNvidiaDriverMajor(driver) : undefined
  }

  if (process.platform === 'win32' && gpus.length === 0) {
    const ps =
      (await run(
        'powershell -NoProfile -Command "Get-CimInstance Win32_VideoController | Select-Object Name,AdapterRAM | ConvertTo-Json"',
        20000
      )) ?? ''
    const parsed = parseWindowsVideoJson(ps)
    gpus.push(...parsed)
    if (parsed.some((g) => g.vramGb >= 3.9)) notes.push('wmi-cap')
  }

  if (process.platform === 'linux' && gpus.length === 0) {
    const vram = await linuxVramByCard()
    const lspci = parseLspci((await run('lspci -nn')) ?? '')
    if (lspci.length) {
      let amdAssigned = false
      for (const gpu of lspci) {
        if (gpu.vendor === 'amd' && !amdAssigned) {
          const first = [...vram.values()][0]
          if (first) gpu.vramGb = first
          amdAssigned = true
        }
        gpus.push(gpu)
      }
    } else if (vram.size) {
      let i = 0
      for (const gb of vram.values()) {
        gpus.push({ name: `AMD GPU ${i++}`, vendor: 'amd', vramGb: gb })
      }
    }
  }

  if (process.platform === 'darwin' && gpus.length === 0) {
    const brand = ((await run('sysctl -n machdep.cpu.brand_string')) ?? '').trim()
    gpus.push({
      name: brand ? `Apple GPU (${brand})` : 'Apple GPU',
      vendor: 'apple',
      vramGb: Math.round(ramGb * 0.65 * 10) / 10
    })
    notes.push('apple-share')
  }

  if (gpus.length === 0) notes.push('no-gpu')

  let diskFreeGb: number | undefined
  try {
    const st = await fsp.statfs(os.homedir())
    diskFreeGb = Math.round(((Number(st.bavail) * Number(st.bsize)) / 2 ** 30) * 10) / 10
  } catch {
    /* statfs can fail on some mounts */
  }

  return {
    os: `${process.platform} ${os.release()}`,
    arch: process.arch,
    cpuName,
    cpuCores,
    ramGb,
    gpus,
    recommendedBackend: backendFor(gpus, process.platform),
    nvidiaDriverMajor,
    diskFreeGb,
    notes: notes.join(' ')
  }
}

export function machineFromHardware(hw: HardwareInfo): { ramGb: number; vramGb: number; unified: boolean; cpuCores: number; diskFreeGb?: number } {
  const vramGb = hw.gpus.reduce((max, g) => Math.max(max, g.vramGb), 0)
  const unified = process.platform === 'darwin' || hw.gpus.some((g) => g.vendor === 'apple')
  return { ramGb: hw.ramGb, vramGb: unified ? hw.ramGb : vramGb, unified, cpuCores: hw.cpuCores, diskFreeGb: hw.diskFreeGb }
}
