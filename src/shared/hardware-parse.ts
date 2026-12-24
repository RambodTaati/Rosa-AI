/** Parsers for GPU/CPU probe output. Detection shells out; these stay pure. */

export interface ParsedGpu {
  name: string
  vendor: 'nvidia' | 'amd' | 'intel' | 'apple' | 'unknown'
  vramGb: number
}

export function parseNvidiaSmi(stdout: string): ParsedGpu[] {
  const out: ParsedGpu[] = []
  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || /nvidia-smi|failed|error/i.test(trimmed)) continue
    const parts = trimmed.split(',').map((s) => s.trim())
    if (parts.length < 2) continue
    const mem = parts[parts.length - 1]
    const name = parts.slice(0, -1).join(', ')
    const mib = parseFloat(mem)
    if (!name || !Number.isFinite(mib)) continue
    out.push({ name, vendor: 'nvidia', vramGb: Math.round((mib / 1024) * 10) / 10 })
  }
  return out
}

/** `nvidia-smi --query-gpu=driver_version` → major branch (580 from "580.95"). */
export function parseNvidiaDriverMajor(stdout: string): number | undefined {
  const m = /(\d{3,4})\.\d+/.exec(stdout)
  if (!m) return undefined
  const n = parseInt(m[1], 10)
  return Number.isFinite(n) ? n : undefined
}

interface WmiController {
  Name?: string
  AdapterRAM?: number
}

/** PowerShell ConvertTo-Json of Win32_VideoController, object or array. */
export function parseWindowsVideoJson(stdout: string): ParsedGpu[] {
  const start = stdout.indexOf('{') >= 0 ? stdout.indexOf('{') : stdout.indexOf('[')
  if (start < 0) return []
  let data: unknown
  try {
    data = JSON.parse(stdout.slice(start))
  } catch {
    return []
  }
  const list = Array.isArray(data) ? data : [data]
  const out: ParsedGpu[] = []
  for (const item of list) {
    const row = item as WmiController
    const name = String(row.Name ?? '').trim()
    if (!name || /microsoft basic|remote desktop|virtual/i.test(name)) continue
    const bytes = Number(row.AdapterRAM ?? 0)
    // AdapterRAM is a uint32 and wraps above 4 GB. Treat >= 4 GB as "at least 4".
    let vramGb = 0
    if (bytes > 0) {
      const gb = bytes / 2 ** 30
      vramGb = gb >= 3.9 ? 4 : Math.round(gb * 10) / 10
    }
    out.push({ name, vendor: vendorFromName(name), vramGb })
  }
  return out
}

export function vendorFromName(name: string): ParsedGpu['vendor'] {
  if (/nvidia|geforce|quadro|rtx|gtx/i.test(name)) return 'nvidia'
  if (/amd|radeon|rx\s?\d/i.test(name)) return 'amd'
  if (/intel|arc|uhd|iris/i.test(name)) return 'intel'
  if (/apple/i.test(name)) return 'apple'
  return 'unknown'
}

/** lspci lines: "VGA compatible controller: NVIDIA Corporation ..." */
export function parseLspci(stdout: string): ParsedGpu[] {
  const out: ParsedGpu[] = []
  for (const line of stdout.split(/\r?\n/)) {
    if (!/vga|3d|display/i.test(line)) continue
    const name = line.replace(/^.*:\s*/, '').trim()
    if (!name) continue
    const vendor = vendorFromName(name)
    if (vendor === 'unknown' && /nvidia|amd|intel|apple/i.test(name) === false) {
      // Keep the string; vendorFromName already returned unknown.
    }
    out.push({ name, vendor, vramGb: 0 })
  }
  return out
}

/** Bytes from a sysfs mem_info file. */
export function vramGbFromBytes(raw: string): number {
  const n = Number(String(raw).trim())
  if (!Number.isFinite(n) || n <= 0) return 0
  return Math.round((n / 2 ** 30) * 10) / 10
}
