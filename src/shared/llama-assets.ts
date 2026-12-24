/**
 * Pick a prebuilt llama.cpp binary for this machine.
 * Asset names match ggml-org/llama.cpp release b13465 (the build Rosa pins).
 */

import { ENGINE_BYTES, ENGINE_SHA256, cudartArchive } from './engine-digest'

export const LLAMA_CPP_BUILD = 'b13465'

export type LlamaBackend = 'cuda13' | 'cuda12' | 'rocm' | 'vulkan' | 'sycl' | 'metal' | 'cpu'

export interface MachineTarget {
  platform: 'win32' | 'linux' | 'darwin'
  arch: 'x64' | 'arm64'
  gpu: 'nvidia' | 'amd' | 'intel' | 'apple' | 'none'
  /** NVIDIA driver branch, when known (580+ can use the CUDA 13.5 build). */
  nvidiaDriverMajor?: number
}

export interface LlamaAsset {
  backend: LlamaBackend
  filename: string
  url: string
  note: string
  sha256: string
  bytes: number
  /** Extra archive extracted beside the engine. Windows CUDA needs the CUDA runtime DLLs. */
  runtimeFilename?: string
  runtimeUrl?: string
  runtimeSha256?: string
  runtimeBytes?: number
}

const RELEASE = `https://github.com/ggml-org/llama.cpp/releases/download/${LLAMA_CPP_BUILD}`

function asset(backend: LlamaBackend, filename: string, note: string): LlamaAsset {
  const sha256 = ENGINE_SHA256[filename]
  const bytes = ENGINE_BYTES[filename]
  if (!sha256 || !bytes) throw new Error(`No pinned digest for ${filename}`)
  const runtimeFilename = cudartArchive(filename) ?? undefined
  return {
    backend,
    filename,
    url: `${RELEASE}/${filename}`,
    note,
    sha256,
    bytes,
    runtimeFilename,
    runtimeUrl: runtimeFilename ? `${RELEASE}/${runtimeFilename}` : undefined,
    runtimeSha256: runtimeFilename ? ENGINE_SHA256[runtimeFilename] : undefined,
    runtimeBytes: runtimeFilename ? ENGINE_BYTES[runtimeFilename] : undefined
  }
}

/**
 * Choose the engine archive. Returns null when llama.cpp publishes no build
 * for the combination (Intel Macs, for example).
 */
export function pickLlamaAsset(target: MachineTarget): LlamaAsset | null {
  const b = LLAMA_CPP_BUILD
  const win = target.platform === 'win32'
  const mac = target.platform === 'darwin'
  const arm = target.arch === 'arm64'

  if (mac) {
    if (arm) {
      return asset('metal', `llama-${b}-bin-macos-arm64.tar.gz`, 'Apple Silicon Metal build.')
    }
    return null
  }

  if (target.gpu === 'nvidia') {
    const modern = (target.nvidiaDriverMajor ?? 0) >= 580
    if (win && !arm) {
      return modern
        ? asset('cuda13', `llama-${b}-bin-win-cuda-13.5-x64.zip`, 'CUDA 13.5 for driver 580 or newer.')
        : asset('cuda12', `llama-${b}-bin-win-cuda-12.4-x64.zip`, 'CUDA 12.4, for older NVIDIA drivers.')
    }
    if (win && arm) {
      return asset('cuda13', `llama-${b}-bin-win-cuda-13.5-arm64.zip`, 'Windows on ARM, CUDA 13.5.')
    }
    if (!win && !arm) {
      return modern
        ? asset('cuda13', `llama-${b}-bin-ubuntu-cuda-13.5-x64.tar.gz`, 'Ubuntu CUDA 13.5 for driver 580 or newer.')
        : asset('cuda12', `llama-${b}-bin-ubuntu-cuda-12.8-x64.tar.gz`, 'Ubuntu CUDA 12.8.')
    }
    if (!win && arm) {
      return asset('cuda13', `llama-${b}-bin-ubuntu-cuda-13.5-arm64.tar.gz`, 'Linux ARM64 CUDA 13.5.')
    }
  }

  if (target.gpu === 'amd' && !arm) {
    return win
      ? asset('rocm', `llama-${b}-bin-win-rocm-10.0-x64.zip`, 'Windows ROCm. Vulkan is the fallback if ROCm is not installed.')
      : asset('rocm', `llama-${b}-bin-ubuntu-rocm-10.0-x64.tar.gz`, 'Ubuntu ROCm. Install the ROCm user-space runtime.')
  }

  if (target.gpu === 'intel' && !arm && !win) {
    return asset('sycl', `llama-${b}-bin-ubuntu-sycl-fp16-x64.tar.gz`, 'Intel oneAPI SYCL build for Arc on Linux.')
  }

  if (target.gpu === 'intel' || target.gpu === 'amd') {
    return win
      ? asset(
          'vulkan',
          arm ? `llama-${b}-bin-win-vulkan-arm64.zip` : `llama-${b}-bin-win-vulkan-x64.zip`,
          'Vulkan build. Works on AMD and Intel without a vendor compute stack.'
        )
      : asset(
          'vulkan',
          arm ? `llama-${b}-bin-ubuntu-vulkan-arm64.tar.gz` : `llama-${b}-bin-ubuntu-vulkan-x64.tar.gz`,
          'Vulkan build.'
        )
  }

  if (win) {
    return asset(
      'cpu',
      arm ? `llama-${b}-bin-win-cpu-arm64.zip` : `llama-${b}-bin-win-cpu-x64.zip`,
      'CPU build. A GPU build will be much faster for large models.'
    )
  }
  if (target.platform === 'linux') {
    if (arm) return asset('cpu', `llama-${b}-bin-ubuntu-arm64.tar.gz`, 'Linux ARM64 CPU build.')
    return asset('cpu', `llama-${b}-bin-ubuntu-x64.tar.gz`, 'Linux x64 CPU build.')
  }
  return null
}

/** Map a detected GPU vendor to the asset picker. */
export function gpuVendorKind(
  vendor: 'nvidia' | 'amd' | 'intel' | 'apple' | 'unknown' | undefined,
  platform: string
): MachineTarget['gpu'] {
  if (vendor === 'nvidia' || vendor === 'amd' || vendor === 'intel' || vendor === 'apple') return vendor
  if (platform === 'darwin') return 'apple'
  return 'none'
}
