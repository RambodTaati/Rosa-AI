/**
 * Model catalog. Public URLs were checked with an HTTP HEAD against Hugging Face.
 * Sizes are Content-Length in GB. The gated Llama 3.1 file returns 401 without a token;
 * its size is the published Q4_K_M size. Split packs list every shard.
 */
import type { CatalogFile, CatalogModel } from './types'

const hf = (repo: string, file: string): string =>
  `https://huggingface.co/${repo}/resolve/main/${file.split('/').map(encodeURIComponent).join('/')}`

const coder = 'unsloth/Qwen2.5-Coder'

function pack(
  id: string,
  label: string,
  quant: string,
  sizeGb: number,
  url: string,
  hint: { minVramGb?: number; minRamGb?: number }
): CatalogModel['packs'][number] {
  return { id, label, quant, sizeGb, url, ...hint }
}

export const CATALOG: CatalogModel[] = [
  {
    id: 'qwen3-0.6b',
    name: 'Qwen3 0.6B',
    family: 'qwen',
    description: 'Tiny Qwen3. Useful to confirm the engine, and fine for short notes on a CPU.',
    params: '0.6B',
    layers: 28,
    contextLength: 32768,
    kvGbPer4k: 0.12,
    packs: [
      pack('q4', 'Q4_K_M', 'Q4_K_M', 0.4, hf('unsloth/Qwen3-0.6B-GGUF', 'Qwen3-0.6B-Q4_K_M.gguf'), { minRamGb: 2 })
    ]
  },
  {
    id: 'qwen3-1.7b',
    name: 'Qwen3 1.7B',
    family: 'qwen',
    description: 'Small reasoning model that still fits in a laptop with no discrete GPU.',
    params: '1.7B',
    layers: 28,
    contextLength: 32768,
    kvGbPer4k: 0.18,
    packs: [
      pack('q4', 'Q4_K_M', 'Q4_K_M', 1.11, hf('unsloth/Qwen3-1.7B-GGUF', 'Qwen3-1.7B-Q4_K_M.gguf'), { minRamGb: 4 })
    ]
  },
  {
    id: 'qwen3-4b',
    name: 'Qwen3 4B',
    family: 'qwen',
    description: 'Strong small model. A 6 GB card runs it fully on the GPU.',
    params: '4B',
    layers: 36,
    contextLength: 32768,
    kvGbPer4k: 0.3,
    recommended: true,
    packs: [
      pack('q4', 'Q4_K_M', 'Q4_K_M', 2.5, hf('unsloth/Qwen3-4B-GGUF', 'Qwen3-4B-Q4_K_M.gguf'), { minVramGb: 4, minRamGb: 6 }),
      pack('q8', 'Q8_0', 'Q8_0', 4.28, hf('unsloth/Qwen3-4B-GGUF', 'Qwen3-4B-Q8_0.gguf'), { minVramGb: 6, minRamGb: 8 })
    ]
  },
  {
    id: 'qwen3-8b',
    name: 'Qwen3 8B',
    family: 'qwen',
    description: 'The everyday local model: coding, chat and reasoning on an 8–12 GB card.',
    params: '8B',
    layers: 36,
    contextLength: 32768,
    kvGbPer4k: 0.5,
    recommended: true,
    packs: [
      pack('q4', 'Q4_K_M', 'Q4_K_M', 5.03, hf('unsloth/Qwen3-8B-GGUF', 'Qwen3-8B-Q4_K_M.gguf'), { minVramGb: 8, minRamGb: 10 }),
      pack('q8', 'Q8_0', 'Q8_0', 8.71, hf('unsloth/Qwen3-8B-GGUF', 'Qwen3-8B-Q8_0.gguf'), { minVramGb: 12, minRamGb: 16 })
    ]
  },
  {
    id: 'qwen3-14b',
    name: 'Qwen3 14B',
    family: 'qwen',
    description: 'Clear step up from 8B. Comfortable on a 16 GB card.',
    params: '14B',
    layers: 40,
    contextLength: 32768,
    kvGbPer4k: 0.9,
    packs: [
      pack('q4', 'Q4_K_M', 'Q4_K_M', 9.0, hf('unsloth/Qwen3-14B-GGUF', 'Qwen3-14B-Q4_K_M.gguf'), { minVramGb: 12, minRamGb: 16 })
    ]
  },
  {
    id: 'qwen3-32b',
    name: 'Qwen3 32B',
    family: 'qwen',
    description: 'Large dense Qwen3. Q3 fits a 16 GB card with RAM offload; Q4 wants 24 GB.',
    params: '32B',
    layers: 64,
    contextLength: 32768,
    kvGbPer4k: 2.0,
    packs: [
      pack('q3', 'Q3_K_M', 'Q3_K_M', 15.97, hf('unsloth/Qwen3-32B-GGUF', 'Qwen3-32B-Q3_K_M.gguf'), { minVramGb: 12, minRamGb: 24 }),
      pack('q4', 'Q4_K_M', 'Q4_K_M', 19.76, hf('unsloth/Qwen3-32B-GGUF', 'Qwen3-32B-Q4_K_M.gguf'), { minVramGb: 16, minRamGb: 32 })
    ]
  },
  {
    id: 'qwen3-30b-a3b',
    name: 'Qwen3 30B A3B',
    family: 'qwen',
    description: 'Mixture-of-experts, about 3B active. Large-model quality at a speed closer to a small model.',
    params: '30B-A3B',
    layers: 48,
    contextLength: 32768,
    kvGbPer4k: 1.0,
    recommended: true,
    moe: { expertShare: 0.9, totalExperts: 128, activeExperts: 8 },
    packs: [
      pack('q2', 'Q2_K', 'Q2_K', 11.26, hf('unsloth/Qwen3-30B-A3B-GGUF', 'Qwen3-30B-A3B-Q2_K.gguf'), { minVramGb: 8, minRamGb: 16 }),
      pack('q3', 'Q3_K_M', 'Q3_K_M', 14.71, hf('unsloth/Qwen3-30B-A3B-GGUF', 'Qwen3-30B-A3B-Q3_K_M.gguf'), { minVramGb: 12, minRamGb: 24 }),
      pack('ud-q4', 'UD-Q4_K_XL', 'Q4_K_XL', 17.72, hf('unsloth/Qwen3-30B-A3B-GGUF', 'Qwen3-30B-A3B-UD-Q4_K_XL.gguf'), { minVramGb: 16, minRamGb: 24 }),
      pack('q4', 'Q4_K_M', 'Q4_K_M', 18.56, hf('unsloth/Qwen3-30B-A3B-GGUF', 'Qwen3-30B-A3B-Q4_K_M.gguf'), { minVramGb: 16, minRamGb: 32 })
    ]
  },
  {
    id: 'qwen25-coder-1.5b',
    name: 'Qwen2.5 Coder 1.5B',
    family: 'qwen',
    description: 'Fast coding model for CPU machines and quick completions.',
    params: '1.5B',
    layers: 28,
    contextLength: 32768,
    kvGbPer4k: 0.18,
    packs: [
      pack('q4', 'Q4_K_M', 'Q4_K_M', 0.99, hf(`${coder}-1.5B-Instruct-GGUF`, 'Qwen2.5-Coder-1.5B-Instruct-Q4_K_M.gguf'), { minRamGb: 4 })
    ]
  },
  {
    id: 'qwen25-coder-7b',
    name: 'Qwen2.5 Coder 7B',
    family: 'qwen',
    description: 'Code-specialized 7B. A good default when the task is mostly programming.',
    params: '7B',
    layers: 28,
    contextLength: 32768,
    kvGbPer4k: 0.45,
    packs: [
      pack('q4', 'Q4_K_M', 'Q4_K_M', 4.68, hf(`${coder}-7B-Instruct-GGUF`, 'Qwen2.5-Coder-7B-Instruct-Q4_K_M.gguf'), { minVramGb: 6, minRamGb: 8 })
    ]
  },
  {
    id: 'qwen25-coder-14b',
    name: 'Qwen2.5 Coder 14B',
    family: 'qwen',
    description: 'Mid-size coder. Fits a 12–16 GB card.',
    params: '14B',
    layers: 48,
    contextLength: 32768,
    kvGbPer4k: 0.9,
    packs: [
      pack('q4', 'Q4_K_M', 'Q4_K_M', 8.99, hf(`${coder}-14B-Instruct-GGUF`, 'Qwen2.5-Coder-14B-Instruct-Q4_K_M.gguf'), { minVramGb: 12, minRamGb: 16 })
    ]
  },
  {
    id: 'qwen25-coder-32b',
    name: 'Qwen2.5 Coder 32B',
    family: 'qwen',
    description: 'Large coding model. Q3 offloads cleanly; Q4 is the quality pick for a 24 GB card.',
    params: '32B',
    layers: 64,
    contextLength: 32768,
    kvGbPer4k: 2.0,
    recommended: true,
    packs: [
      pack('q3', 'Q3_K_M', 'Q3_K_M', 15.94, hf(`${coder}-32B-Instruct-GGUF`, 'Qwen2.5-Coder-32B-Instruct-Q3_K_M.gguf'), { minVramGb: 12, minRamGb: 24 }),
      pack('q4', 'Q4_K_M', 'Q4_K_M', 19.85, hf(`${coder}-32B-Instruct-GGUF`, 'Qwen2.5-Coder-32B-Instruct-Q4_K_M.gguf'), { minVramGb: 16, minRamGb: 32 })
    ]
  },
  {
    id: 'llama-3.2-3b',
    name: 'Llama 3.2 3B Instruct',
    family: 'llama',
    description: 'Small multilingual Llama with a long context. Public weights, no Hugging Face gate.',
    params: '3B',
    layers: 28,
    contextLength: 131072,
    kvGbPer4k: 0.25,
    packs: [
      pack('q4', 'Q4_K_M', 'Q4_K_M', 2.02, hf('unsloth/Llama-3.2-3B-Instruct-GGUF', 'Llama-3.2-3B-Instruct-Q4_K_M.gguf'), { minRamGb: 6 })
    ]
  },
  {
    id: 'llama-3.3-70b',
    name: 'Llama 3.3 70B Instruct',
    family: 'llama',
    description: 'Full-size Llama. Needs 64 GB of RAM with a GPU for offload, or a 48 GB card for the Q4 pack.',
    params: '70B',
    layers: 80,
    contextLength: 131072,
    kvGbPer4k: 2.8,
    packs: [
      pack('q3', 'Q3_K_M', 'Q3_K_M', 34.27, hf('unsloth/Llama-3.3-70B-Instruct-GGUF', 'Llama-3.3-70B-Instruct-Q3_K_M.gguf'), { minVramGb: 16, minRamGb: 48 }),
      pack('q4', 'Q4_K_M', 'Q4_K_M', 42.52, hf('unsloth/Llama-3.3-70B-Instruct-GGUF', 'Llama-3.3-70B-Instruct-Q4_K_M.gguf'), { minVramGb: 24, minRamGb: 64 })
    ]
  },
  {
    id: 'gemma-3-4b',
    name: 'Gemma 3 4B',
    family: 'gemma',
    description: 'Google Gemma 3 at a size that fits 6–8 GB cards.',
    params: '4B',
    layers: 34,
    contextLength: 32768,
    kvGbPer4k: 0.3,
    packs: [
      pack('q4', 'Q4_K_M', 'Q4_K_M', 2.49, hf('unsloth/gemma-3-4b-it-GGUF', 'gemma-3-4b-it-Q4_K_M.gguf'), { minVramGb: 4, minRamGb: 6 })
    ]
  },
  {
    id: 'gemma-3-12b',
    name: 'Gemma 3 12B',
    family: 'gemma',
    description: 'Larger Gemma 3. A 12 GB card is the comfortable floor.',
    params: '12B',
    layers: 48,
    contextLength: 32768,
    kvGbPer4k: 0.85,
    packs: [
      pack('q4', 'Q4_K_M', 'Q4_K_M', 7.3, hf('unsloth/gemma-3-12b-it-GGUF', 'gemma-3-12b-it-Q4_K_M.gguf'), { minVramGb: 10, minRamGb: 16 })
    ]
  },
  {
    id: 'mistral-small-24b',
    name: 'Mistral Small 24B',
    family: 'mistral',
    description: 'Mistral Small 2501. A 24 GB card holds the Q4 pack; smaller cards offload to RAM.',
    params: '24B',
    layers: 40,
    contextLength: 32768,
    kvGbPer4k: 1.2,
    packs: [
      pack('q4', 'Q4_K_M', 'Q4_K_M', 14.33, hf('unsloth/Mistral-Small-24B-Instruct-2501-GGUF', 'Mistral-Small-24B-Instruct-2501-Q4_K_M.gguf'), {
        minVramGb: 12,
        minRamGb: 24
      })
    ]
  },
  {
    id: 'deepseek-r1-14b',
    name: 'DeepSeek R1 Distill 14B',
    family: 'deepseek',
    description: 'Reasoning distill of R1 onto Qwen 14B. Shows its chain of thought.',
    params: '14B',
    layers: 48,
    contextLength: 32768,
    kvGbPer4k: 0.9,
    packs: [
      pack('q4', 'Q4_K_M', 'Q4_K_M', 8.99, hf('unsloth/DeepSeek-R1-Distill-Qwen-14B-GGUF', 'DeepSeek-R1-Distill-Qwen-14B-Q4_K_M.gguf'), {
        minVramGb: 12,
        minRamGb: 16
      })
    ]
  },
  {
    id: 'deepseek-r1-32b',
    name: 'DeepSeek R1 Distill 32B',
    family: 'deepseek',
    description: 'Larger R1 distill. One of the strongest local reasoning models at this size.',
    params: '32B',
    layers: 64,
    contextLength: 32768,
    kvGbPer4k: 2.0,
    packs: [
      pack('q4', 'Q4_K_M', 'Q4_K_M', 19.85, hf('unsloth/DeepSeek-R1-Distill-Qwen-32B-GGUF', 'DeepSeek-R1-Distill-Qwen-32B-Q4_K_M.gguf'), {
        minVramGb: 16,
        minRamGb: 32
      })
    ]
  },
  {
    id: 'qwen25-0.5b',
    name: 'Qwen2.5 0.5B Instruct',
    family: 'qwen',
    description: 'Smallest catalog model (bartowski). For a smoke test of download and CPU inference.',
    params: '0.5B',
    layers: 24,
    contextLength: 32768,
    kvGbPer4k: 0.1,
    packs: [
      pack('q4', 'Q4_K_M', 'Q4_K_M', 0.4, hf('bartowski/Qwen2.5-0.5B-Instruct-GGUF', 'Qwen2.5-0.5B-Instruct-Q4_K_M.gguf'), { minRamGb: 2 })
    ]
  },
  {
    id: 'llama-3.1-8b',
    name: 'Llama 3.1 8B Instruct',
    family: 'llama',
    description: 'Gated Llama 3.1. Add a Hugging Face token in Settings and accept the license on the model page.',
    params: '8B',
    layers: 32,
    contextLength: 131072,
    kvGbPer4k: 0.5,
    packs: [
      {
        ...pack(
          'q4',
          'Q4_K_M',
          'Q4_K_M',
          4.92,
          hf('unsloth/Meta-Llama-3.1-8B-Instruct-GGUF', 'Meta-Llama-3.1-8B-Instruct-Q4_K_M.gguf'),
          { minVramGb: 6, minRamGb: 8 }
        ),
        gated: true
      }
    ]
  },
  {
    id: 'qwen3-235b-a22b',
    name: 'Qwen3 235B A22B',
    family: 'qwen',
    description: 'Large mixture-of-experts, about 22B active. The Q2_K pack is two GGUF shards and is read from disk when it does not fit in memory.',
    params: '235B-A22B',
    layers: 94,
    contextLength: 40960,
    kvGbPer4k: 0.8,
    moe: { expertShare: 0.92, totalExperts: 128, activeExperts: 8 },
    packs: [shardPack()]
  },
  {
    id: 'qwen4-35b-a3b',
    name: 'Qwen4 35B A3B',
    family: 'qwen',
    description:
      'Qwen4 mixture-of-experts, 35B total and about 3B active, plus a 20B n-gram Engram table. The Engram shard stays on disk. Apache 2.0.',
    params: '35B-A3B',
    layers: 40,
    contextLength: 1048576,
    kvGbPer4k: 0.45,
    recommended: true,
    moe: { expertShare: 0.88, totalExperts: 256, activeExperts: 8 },
    overrideTensor: 'per_layer_token_embd=CPU',
    packs: qwen4Packs()
  }
]

function qwen4Pack(
  id: string,
  label: string,
  quant: string,
  sizeGb: number,
  lazyGb: number,
  minRamGb: number,
  files: CatalogFile[]
): CatalogModel['packs'][number] {
  return {
    id,
    label,
    quant,
    sizeGb,
    url: files[0]!.url,
    files,
    lazyGb: lazyGb > 0 ? lazyGb : undefined,
    minRamGb
  }
}

/** File names, sizes and SHA-256 values come from the Hugging Face tree API. */
function qwen4Packs(): CatalogModel['packs'] {
  return [
    qwen4Pack('ud-q3-k-xl', 'UD-Q3_K_XL', 'UD-Q3_K_XL', 30.88100176, 11.52025824, 20, [
      { fileName: 'Qwen4-35B-A3B-UD-Q3_K_XL-00001-of-00002.gguf', url: hf('unsloth/Qwen4-35B-A3B-GGUF', 'UD-Q3_K_XL/Qwen4-35B-A3B-UD-Q3_K_XL-00001-of-00002.gguf'), sizeGb: 19.36074352, sha256: '8f74f0d5a9dda914c5dc2046249002d529cdbb84155559514921779d68b61810' },
      { fileName: 'Qwen4-35B-A3B-UD-Q3_K_XL-00002-of-00002.gguf', url: hf('unsloth/Qwen4-35B-A3B-GGUF', 'UD-Q3_K_XL/Qwen4-35B-A3B-UD-Q3_K_XL-00002-of-00002.gguf'), sizeGb: 11.52025824, sha256: '419b93856e79a6f2338160d98d3b6b75042c57786af92c3010405b7b808dc4b4' }
    ]),
    qwen4Pack('ud-q4-k-m', 'UD-Q4_K_M', 'UD-Q4_K_M', 35.18458704, 11.52025824, 24, [
      { fileName: 'Qwen4-35B-A3B-UD-Q4_K_M-00001-of-00002.gguf', url: hf('unsloth/Qwen4-35B-A3B-GGUF', 'UD-Q4_K_M/Qwen4-35B-A3B-UD-Q4_K_M-00001-of-00002.gguf'), sizeGb: 23.6643288, sha256: 'd37d19099ff3c2eebc58c0bea9e0919fb4a1a4697d61e6081660762489b5f433' },
      { fileName: 'Qwen4-35B-A3B-UD-Q4_K_M-00002-of-00002.gguf', url: hf('unsloth/Qwen4-35B-A3B-GGUF', 'UD-Q4_K_M/Qwen4-35B-A3B-UD-Q4_K_M-00002-of-00002.gguf'), sizeGb: 11.52025824, sha256: '419b93856e79a6f2338160d98d3b6b75042c57786af92c3010405b7b808dc4b4' }
    ]),
    qwen4Pack('ud-q4-k-xl', 'UD-Q4_K_XL', 'UD-Q4_K_XL', 36.239364384, 11.52025824, 24, [
      { fileName: 'Qwen4-35B-A3B-UD-Q4_K_XL-00001-of-00002.gguf', url: hf('unsloth/Qwen4-35B-A3B-GGUF', 'UD-Q4_K_XL/Qwen4-35B-A3B-UD-Q4_K_XL-00001-of-00002.gguf'), sizeGb: 24.719106144, sha256: 'df7f699db92f4950ec820c89925eb40d912ea6a4c3f0388610b37ffe8a9421e6' },
      { fileName: 'Qwen4-35B-A3B-UD-Q4_K_XL-00002-of-00002.gguf', url: hf('unsloth/Qwen4-35B-A3B-GGUF', 'UD-Q4_K_XL/Qwen4-35B-A3B-UD-Q4_K_XL-00002-of-00002.gguf'), sizeGb: 11.52025824, sha256: '419b93856e79a6f2338160d98d3b6b75042c57786af92c3010405b7b808dc4b4' }
    ]),
    qwen4Pack('ud-iq1-s', 'UD-IQ1_S', 'UD-IQ1_S', 21.272334624, 11.52025824, 12, [
      { fileName: 'Qwen4-35B-A3B-UD-IQ1_S-00001-of-00002.gguf', url: hf('unsloth/Qwen4-35B-A3B-GGUF', 'UD-IQ1_S/Qwen4-35B-A3B-UD-IQ1_S-00001-of-00002.gguf'), sizeGb: 9.752076384, sha256: '4356054864a5999aabbf931e13198f0c05bc3e9a65f95ab625caa412a2ce25ee' },
      { fileName: 'Qwen4-35B-A3B-UD-IQ1_S-00002-of-00002.gguf', url: hf('unsloth/Qwen4-35B-A3B-GGUF', 'UD-IQ1_S/Qwen4-35B-A3B-UD-IQ1_S-00002-of-00002.gguf'), sizeGb: 11.52025824, sha256: '419b93856e79a6f2338160d98d3b6b75042c57786af92c3010405b7b808dc4b4' }
    ]),
    qwen4Pack('ud-q2-k-xl', 'UD-Q2_K_XL', 'UD-Q2_K_XL', 27.681796384, 11.52025824, 18, [
      { fileName: 'Qwen4-35B-A3B-UD-Q2_K_XL-00001-of-00002.gguf', url: hf('unsloth/Qwen4-35B-A3B-GGUF', 'UD-Q2_K_XL/Qwen4-35B-A3B-UD-Q2_K_XL-00001-of-00002.gguf'), sizeGb: 16.161538144, sha256: 'f24fad17c2c44302e95b501338790ab60b71da283e91460c4222a420cf01d406' },
      { fileName: 'Qwen4-35B-A3B-UD-Q2_K_XL-00002-of-00002.gguf', url: hf('unsloth/Qwen4-35B-A3B-GGUF', 'UD-Q2_K_XL/Qwen4-35B-A3B-UD-Q2_K_XL-00002-of-00002.gguf'), sizeGb: 11.52025824, sha256: '419b93856e79a6f2338160d98d3b6b75042c57786af92c3010405b7b808dc4b4' }
    ]),
    qwen4Pack('ud-iq3-xxs', 'UD-IQ3_XXS', 'UD-IQ3_XXS', 28.735222048, 11.52025824, 18, [
      { fileName: 'Qwen4-35B-A3B-UD-IQ3_XXS-00001-of-00002.gguf', url: hf('unsloth/Qwen4-35B-A3B-GGUF', 'UD-IQ3_XXS/Qwen4-35B-A3B-UD-IQ3_XXS-00001-of-00002.gguf'), sizeGb: 17.214963808, sha256: 'baf836c679dd4613b4a91948a70e9aa7ca7ce4f5195083f9e46b60b6c0cd9f30' },
      { fileName: 'Qwen4-35B-A3B-UD-IQ3_XXS-00002-of-00002.gguf', url: hf('unsloth/Qwen4-35B-A3B-GGUF', 'UD-IQ3_XXS/Qwen4-35B-A3B-UD-IQ3_XXS-00002-of-00002.gguf'), sizeGb: 11.52025824, sha256: '419b93856e79a6f2338160d98d3b6b75042c57786af92c3010405b7b808dc4b4' }
    ]),
    qwen4Pack('ud-q6-k', 'UD-Q6_K', 'UD-Q6_K', 50.9474696, 21.760487616, 40, [
      { fileName: 'Qwen4-35B-A3B-UD-Q6_K-00001-of-00002.gguf', url: hf('unsloth/Qwen4-35B-A3B-GGUF', 'UD-Q6_K/Qwen4-35B-A3B-UD-Q6_K-00001-of-00002.gguf'), sizeGb: 29.186981984, sha256: '7a514ffeccea084e8e3713aac9b63f0df1d14c39b2aa806b845ae2645d4d550a' },
      { fileName: 'Qwen4-35B-A3B-UD-Q6_K-00002-of-00002.gguf', url: hf('unsloth/Qwen4-35B-A3B-GGUF', 'UD-Q6_K/Qwen4-35B-A3B-UD-Q6_K-00002-of-00002.gguf'), sizeGb: 21.760487616, sha256: '537fac733dd303202d4d13e517fd27eb0726b4e6452a45ae6540fa5db067ba0e' }
    ]),
    qwen4Pack('q8-0', 'Q8_0', 'Q8_0', 59.993231392, 21.760487616, 48, [
      { fileName: 'Qwen4-35B-A3B-Q8_0-00001-of-00002.gguf', url: hf('unsloth/Qwen4-35B-A3B-GGUF', 'Q8_0/Qwen4-35B-A3B-Q8_0-00001-of-00002.gguf'), sizeGb: 38.232743776, sha256: '6c05843b3969dfe5cddd363859390cbd3c945442feee71928c03a15ac539ba04' },
      { fileName: 'Qwen4-35B-A3B-Q8_0-00002-of-00002.gguf', url: hf('unsloth/Qwen4-35B-A3B-GGUF', 'Q8_0/Qwen4-35B-A3B-Q8_0-00002-of-00002.gguf'), sizeGb: 21.760487616, sha256: '537fac733dd303202d4d13e517fd27eb0726b4e6452a45ae6540fa5db067ba0e' }
    ]),
    qwen4Pack('ggml-q2-k', 'ggml Q2_K', 'Q2_K', 27.86467392, 0, 18, [
      { fileName: 'Qwen4-35B-A3B-Q2_K-00001-of-00003.gguf', url: hf('ggml-org/Qwen4-35B-A3B-GGUF', 'Qwen4-35B-A3B-Q2_K-00001-of-00003.gguf'), sizeGb: 0.010948256, sha256: '6461af7b5ba3b888925e85cfbd15834705e30e69234c528963170b1ee051efd1' },
      { fileName: 'Qwen4-35B-A3B-Q2_K-00002-of-00003.gguf', url: hf('ggml-org/Qwen4-35B-A3B-GGUF', 'Qwen4-35B-A3B-Q2_K-00002-of-00003.gguf'), sizeGb: 23.459811904, sha256: '71b83f6501e5356adffa7ae5c4dbb485018e2c47b9c1784b44d903cc31af174f' },
      { fileName: 'Qwen4-35B-A3B-Q2_K-00003-of-00003.gguf', url: hf('ggml-org/Qwen4-35B-A3B-GGUF', 'Qwen4-35B-A3B-Q2_K-00003-of-00003.gguf'), sizeGb: 4.39391376, sha256: '92caba995e51efe9f9ccca4752f14d4cf753d893e7ed57d5d171483f66a86f8f' }
    ]),
    qwen4Pack('ggml-q4-k-m', 'ggml Q4_K_M', 'Q4_K_M', 32.897838496, 0, 24, [
      { fileName: 'Qwen4-35B-A3B-Q4_K_M-00001-of-00003.gguf', url: hf('ggml-org/Qwen4-35B-A3B-GGUF', 'Qwen4-35B-A3B-Q4_K_M-00001-of-00003.gguf'), sizeGb: 0.010948032, sha256: '3541f3a49fa532033534566924d059f408365636fb0bb7e43743e3a1868e972c' },
      { fileName: 'Qwen4-35B-A3B-Q4_K_M-00002-of-00003.gguf', url: hf('ggml-org/Qwen4-35B-A3B-GGUF', 'Qwen4-35B-A3B-Q4_K_M-00002-of-00003.gguf'), sizeGb: 27.989660224, sha256: '5adee87dac6970b651dae0221d822f8ffbe99f3dbd49b9f654c750ae091a0634' },
      { fileName: 'Qwen4-35B-A3B-Q4_K_M-00003-of-00003.gguf', url: hf('ggml-org/Qwen4-35B-A3B-GGUF', 'Qwen4-35B-A3B-Q4_K_M-00003-of-00003.gguf'), sizeGb: 4.89723024, sha256: '70d8ede707bb6c36bdd91c3d728b76378e61a991177cdcc7b65bee70dde5f5e7' }
    ]),
    qwen4Pack('ggml-q8-0', 'ggml Q8_0', 'Q8_0', 49.003965856, 0, 48, [
      { fileName: 'Qwen4-35B-A3B-Q8_0-00001-of-00003.gguf', url: hf('ggml-org/Qwen4-35B-A3B-GGUF', 'Qwen4-35B-A3B-Q8_0-00001-of-00003.gguf'), sizeGb: 0.010948032, sha256: 'b03df4acf9c15005f646f0fe5800e08f6612d8e91542037c5efec740752afe97' },
      { fileName: 'Qwen4-35B-A3B-Q8_0-00002-of-00003.gguf', url: hf('ggml-org/Qwen4-35B-A3B-GGUF', 'Qwen4-35B-A3B-Q8_0-00002-of-00003.gguf'), sizeGb: 42.619392576, sha256: '3c4409015f3c39342f41797094ba5d0789c4001c8cf5ad0162292f9737146ff7' },
      { fileName: 'Qwen4-35B-A3B-Q8_0-00003-of-00003.gguf', url: hf('ggml-org/Qwen4-35B-A3B-GGUF', 'Qwen4-35B-A3B-Q8_0-00003-of-00003.gguf'), sizeGb: 6.373625248, sha256: '1711040e2f336c3772a028c25efd184327278ee07461ae4f2e913da883f15a8d' }
    ])
  ]
}

function shardPack(): CatalogModel['packs'][number] {
  const repo = 'unsloth/Qwen3-235B-A22B-GGUF'
  const files: CatalogFile[] = [
    {
      fileName: 'Qwen3-235B-A22B-Q2_K-00001-of-00002.gguf',
      url: hf(repo, 'Q2_K/Qwen3-235B-A22B-Q2_K-00001-of-00002.gguf'),
      sizeGb: 49.91
    },
    {
      fileName: 'Qwen3-235B-A22B-Q2_K-00002-of-00002.gguf',
      url: hf(repo, 'Q2_K/Qwen3-235B-A22B-Q2_K-00002-of-00002.gguf'),
      sizeGb: 35.78
    }
  ]
  return {
    id: 'q2',
    label: 'Q2_K',
    quant: 'Q2_K',
    sizeGb: 85.69,
    url: files[0]!.url,
    files,
    minRamGb: 16
  }
}

export function findCatalogModel(id: string): CatalogModel | undefined {
  return CATALOG.find((m) => m.id === id)
}

export function findCatalogPack(catalogId: string, packId: string): { model: CatalogModel; pack: CatalogModel['packs'][number] } | null {
  const model = findCatalogModel(catalogId)
  const pack = model?.packs.find((p) => p.id === packId)
  if (!model || !pack) return null
  return { model, pack }
}

export function catalogPackShape(model: CatalogModel, pack: CatalogModel['packs'][number]) {
  return {
    sizeGb: pack.sizeGb,
    layers: model.layers,
    contextMax: model.contextLength,
    kvGbPer4k: model.kvGbPer4k,
    moe: model.moe,
    lazyGb: pack.lazyGb,
    overrideTensor: model.overrideTensor
  }
}
