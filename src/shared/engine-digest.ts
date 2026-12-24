/**
 * SHA-256 digests published by GitHub for llama.cpp release b13465.
 * An engine archive is used only when its digest matches.
 */
export const ENGINE_SHA256: Record<string, string> = {
  'cudart-llama-bin-win-cuda-12.4-x64.zip': '8c79a9b226de4b3cacfd1f83d24f962d0773be79f1e7b75c6af4ded7e32ae1d6',
  'cudart-llama-bin-win-cuda-13.5-arm64.zip': 'f89e7b2457f627d052dd99f42205ddfd01964454809754cdc649cffc74320dca',
  'cudart-llama-bin-win-cuda-13.5-x64.zip': 'c2bf4cc202bfbaaa7a0b75f5082457c3811326947bb216059b72839d844e9cba',
  'llama-b13465-bin-macos-arm64.tar.gz': '153ad8f20da592150e7d60d4ae3cd27772800784165ece7c70139c3001578613',
  'llama-b13465-bin-ubuntu-arm64.tar.gz': '3b6fe4b09630ff84448909ee71f61342f186c9c499711554533d680c6c3bd1ad',
  'llama-b13465-bin-ubuntu-cuda-12.8-x64.tar.gz': '6faf21a7b717ad25646bd2ff26c079d3820d1dab73f13171bda076d0ae972bec',
  'llama-b13465-bin-ubuntu-cuda-13.5-arm64.tar.gz': '9e48d1797308e664a5b226de61cff1d0519e87bf8763c5c91c9a2920346c3587',
  'llama-b13465-bin-ubuntu-cuda-13.5-x64.tar.gz': 'e4078b7a78aea389ffdfd27a30b77c3ddbb43fa0aa923db1253c01a49a559294',
  'llama-b13465-bin-ubuntu-rocm-10.0-x64.tar.gz': '386fdf4610d0c5f817aec1177a7bdba4dd33f03eb37f17a20a3ba6f2dbbd8a23',
  'llama-b13465-bin-ubuntu-sycl-fp16-x64.tar.gz': '6055fd3004dd39a3a336bbd0e14b34cf8ff217009477b4ba18da8e2429f5af14',
  'llama-b13465-bin-ubuntu-vulkan-arm64.tar.gz': '41fd108f430aa29a81661cfb4763134952e85b549bb38a3ee33458316b371699',
  'llama-b13465-bin-ubuntu-vulkan-x64.tar.gz': 'c47129c62dbf55a860acd0e4bb0414fbe557d4998f0a0b74b1f5ba70fd71bb53',
  'llama-b13465-bin-ubuntu-x64.tar.gz': '9e3aa2bfe94f6c991dda3ad4b1f5b4b73cec563123eb9b0a67d2bd0e5012d096',
  'llama-b13465-bin-win-cpu-arm64.zip': '8b9e90690d700b031e543378c291877bda68952f2e1d8c1ce544df14a0e7826b',
  'llama-b13465-bin-win-cpu-x64.zip': '0561a1aa8ec8f4ae3417f272be7ff2b9071460ba9e2baefce8b48203cdd33be5',
  'llama-b13465-bin-win-cuda-12.4-x64.zip': '070e90020004b47a8092a9a66e494aef21249e84329e7a7d0abf932dc6cb0f2b',
  'llama-b13465-bin-win-cuda-13.5-arm64.zip': '3d9c18a6970ad55baf649a810aba0fb7c5fc5579814523ae5afd32a729ac831a',
  'llama-b13465-bin-win-cuda-13.5-x64.zip': 'af606b137d93c491b9c9cc3620d70ca9a7fb5e81736a6c503b55c88a98aac041',
  'llama-b13465-bin-win-rocm-10.0-x64.zip': 'aa474e178e7151fbbbb36acf531f6e3ccf3355694a7e91892d07df46e924a2c4',
  'llama-b13465-bin-win-vulkan-arm64.zip': '3d4e821ba83116e9ab1381aa9783071fc3523d5952a537cbf9c1dbda56ba3b72',
  'llama-b13465-bin-win-vulkan-x64.zip': '1cdabd064494ce60e818d11f43eef7898f0ac84f5bbfb867a8ef41d34624acd1'
}

export const ENGINE_BYTES: Record<string, number> = {
  'cudart-llama-bin-win-cuda-12.4-x64.zip': 391443627,
  'cudart-llama-bin-win-cuda-13.5-arm64.zip': 278821062,
  'cudart-llama-bin-win-cuda-13.5-x64.zip': 426314199,
  'llama-b13465-bin-macos-arm64.tar.gz': 17828379,
  'llama-b13465-bin-ubuntu-arm64.tar.gz': 20164678,
  'llama-b13465-bin-ubuntu-cuda-12.8-x64.tar.gz': 246086112,
  'llama-b13465-bin-ubuntu-cuda-13.5-arm64.tar.gz': 226133096,
  'llama-b13465-bin-ubuntu-cuda-13.5-x64.tar.gz': 230952691,
  'llama-b13465-bin-ubuntu-rocm-10.0-x64.tar.gz': 135977373,
  'llama-b13465-bin-ubuntu-sycl-fp16-x64.tar.gz': 76516292,
  'llama-b13465-bin-ubuntu-vulkan-arm64.tar.gz': 24713260,
  'llama-b13465-bin-ubuntu-vulkan-x64.tar.gz': 29342044,
  'llama-b13465-bin-ubuntu-x64.tar.gz': 24774780,
  'llama-b13465-bin-win-cpu-arm64.zip': 15515328,
  'llama-b13465-bin-win-cpu-x64.zip': 27690439,
  'llama-b13465-bin-win-cuda-12.4-x64.zip': 395364554,
  'llama-b13465-bin-win-cuda-13.5-arm64.zip': 220139396,
  'llama-b13465-bin-win-cuda-13.5-x64.zip': 233089908,
  'llama-b13465-bin-win-rocm-10.0-x64.zip': 150927202,
  'llama-b13465-bin-win-vulkan-arm64.zip': 19187660,
  'llama-b13465-bin-win-vulkan-x64.zip': 31011026
}

/** Windows CUDA builds need the matching CUDA runtime DLLs beside llama-server. */
export function cudartArchive(engineFilename: string): string | null {
  if (engineFilename.includes('win-cuda-12.4-x64')) return 'cudart-llama-bin-win-cuda-12.4-x64.zip'
  if (engineFilename.includes('win-cuda-13.5-arm64')) return 'cudart-llama-bin-win-cuda-13.5-arm64.zip'
  if (engineFilename.includes('win-cuda-13.5-x64')) return 'cudart-llama-bin-win-cuda-13.5-x64.zip'
  return null
}

export function digestMatches(filename: string, sha256: string): boolean {
  const expected = ENGINE_SHA256[filename]
  return !!expected && expected === sha256.toLowerCase()
}
