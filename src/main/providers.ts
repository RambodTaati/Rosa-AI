/** Provider + saved-model management, model discovery and connectivity tests. */
import type { ProviderConfig, SavedModel } from '../shared/types'
import { withoutForeignLocalFlag } from '../shared/chat-model'
import { loadModels, loadProviders, saveModels, saveProviders } from './store'
import { errMsg } from './logger'

// ---------------------------------------------------------------------------
// CRUD
// ---------------------------------------------------------------------------

export async function listProviders(): Promise<ProviderConfig[]> {
  return loadProviders()
}

export async function getProvider(id: string): Promise<ProviderConfig | null> {
  const list = await loadProviders()
  return list.find((p) => p.id === id) ?? null
}

export async function saveProvider(p: ProviderConfig): Promise<ProviderConfig> {
  const list = await loadProviders()
  const idx = list.findIndex((x) => x.id === p.id)
  if (idx >= 0) list[idx] = p
  else list.push(p)
  await saveProviders(list)
  return p
}

export async function removeProvider(id: string): Promise<void> {
  const list = await loadProviders()
  await saveProviders(list.filter((p) => p.id !== id))
}

export async function findModel(modelId: string): Promise<SavedModel | null> {
  const models = await loadModels()
  return models.find((m) => m.id === modelId) ?? null
}

// ---------------------------------------------------------------------------
// Saved models
// ---------------------------------------------------------------------------

export async function savedModels(): Promise<SavedModel[]> {
  return loadModels()
}

export async function saveModel(input: SavedModel): Promise<SavedModel> {
  const m = withoutForeignLocalFlag(input)
  const models = await loadModels()
  const idx = models.findIndex((x) => x.id === m.id)
  if (idx >= 0) models[idx] = m
  else models.push(m)
  await saveModels(models)
  // Keep the provider's modelIds in sync.
  const prov = await getProvider(m.providerId)
  if (prov && !prov.modelIds.includes(m.id)) {
    prov.modelIds.push(m.id)
    await saveProviders(await loadProviders())
  }
  return m
}

export async function removeModel(id: string): Promise<void> {
  await saveModels((await loadModels()).filter((m) => m.id !== id))
}

// ---------------------------------------------------------------------------
// Discovery + testing
// ---------------------------------------------------------------------------

function authHeaders(prov: ProviderConfig): Record<string, string> {
  const headers: Record<string, string> = { ...(prov.headers ?? {}) }
  if (prov.anthropicStyle) {
    if (prov.apiKey) headers['x-api-key'] = prov.apiKey
    headers['anthropic-version'] = '2023-06-01'
  } else if (prov.apiKey) {
    headers['authorization'] = `Bearer ${prov.apiKey}`
  }
  return headers
}

export async function discoverModels(id: string): Promise<{ id: string; name?: string }[]> {
  const prov = await getProvider(id)
  if (!prov) throw new Error(`Provider "${id}" not found`)
  const res = await fetch(`${prov.baseUrl.replace(/\/$/, '')}/models`, {
    headers: authHeaders(prov),
    signal: AbortSignal.timeout(15000)
  })
  if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`)
  const json = (await res.json()) as { data?: { id: string }[]; models?: { id?: string; name?: string }[] }
  const items = json.data ?? json.models ?? []
  return items
    .filter((m): m is { id: string; name?: string } => !!m?.id)
    .map((m) => ({ id: m.id, name: m.name }))
}

export async function test(
  id: string
): Promise<{ ok: boolean; detail: string; latencyMs?: number }> {
  try {
    const prov = await getProvider(id)
    if (!prov) return { ok: false, detail: `Provider "${id}" not found` }
    const t0 = Date.now()
    // Try a tiny chat completion with a known model; fall back to /models.
    const models = prov.modelIds.length > 0 ? prov.modelIds : (await discoverModels(id).catch(() => [])).map((m) => m.id)
    if (models.length === 0) {
      // No models known — just verify the endpoint answers.
      const res = await fetch(`${prov.baseUrl.replace(/\/$/, '')}/models`, {
        headers: authHeaders(prov),
        signal: AbortSignal.timeout(15000)
      })
      const latencyMs = Date.now() - t0
      return res.ok
        ? { ok: true, detail: 'Endpoint reachable', latencyMs }
        : { ok: false, detail: `HTTP ${res.status} ${res.statusText}`, latencyMs }
    }
    const body = prov.anthropicStyle
      ? {
          model: models[0],
          max_tokens: 1,
          messages: [{ role: 'user', content: 'ping' }]
        }
      : {
          model: models[0],
          max_tokens: 1,
          messages: [{ role: 'user', content: 'ping' }],
          stream: false
        }
    const url = prov.anthropicStyle
      ? `${prov.baseUrl.replace(/\/$/, '')}/messages`
      : `${prov.baseUrl.replace(/\/$/, '')}/chat/completions`
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...authHeaders(prov) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30000)
    })
    const latencyMs = Date.now() - t0
    if (!res.ok) {
      const text = (await res.text().catch(() => '')).slice(0, 200)
      return { ok: false, detail: `HTTP ${res.status}: ${text}`, latencyMs }
    }
    return { ok: true, detail: `OK (${models[0]})`, latencyMs }
  } catch (err) {
    return { ok: false, detail: errMsg(err) }
  }
}

// ---------------------------------------------------------------------------
// Built-in model suggestions
// ---------------------------------------------------------------------------

const mk = (id: string, name: string, providerId: string, contextLength?: number): SavedModel => ({
  id,
  name,
  providerId,
  contextLength,
  builtin: true
})

export async function builtinModels(): Promise<SavedModel[]> {
  return [
    // OpenAI
    mk('gpt-4o', 'GPT-4o', 'openai', 128000),
    mk('gpt-4o-mini', 'GPT-4o mini', 'openai', 128000),
    mk('o4-mini', 'o4-mini', 'openai', 200000),
    // Anthropic
    mk('claude-sonnet-4-5', 'Claude Sonnet 4.5', 'anthropic', 200000),
    mk('claude-opus-4-1', 'Claude Opus 4.1', 'anthropic', 200000),
    mk('claude-haiku-4-5', 'Claude Haiku 4.5', 'anthropic', 200000),
    // Google (OpenAI-compatible endpoint)
    mk('gemini-2.5-pro', 'Gemini 2.5 Pro', 'google', 1048576),
    mk('gemini-2.5-flash', 'Gemini 2.5 Flash', 'google', 1048576),
    mk('llama-3.3-70b-versatile', 'Llama 3.3 70B (Groq)', 'groq', 128000),
    mk('qwen/qwen3-32b', 'Qwen3 32B (Groq)', 'groq', 128000),
    mk('deepseek-chat', 'DeepSeek Chat', 'deepseek', 64000),
    mk('deepseek-reasoner', 'DeepSeek Reasoner', 'deepseek', 64000),
    mk('anthropic/claude-sonnet-4.5', 'Claude Sonnet 4.5 (OR)', 'openrouter', 200000),
    mk('openai/gpt-4o', 'GPT-4o (OR)', 'openrouter', 128000),
    mk('google/gemini-2.5-pro', 'Gemini 2.5 Pro (OR)', 'openrouter', 1048576),
    mk('deepseek/deepseek-chat', 'DeepSeek Chat (OR)', 'openrouter', 64000),
    mk('meta-llama/llama-3.3-70b-instruct', 'Llama 3.3 70B (OR)', 'openrouter', 128000),
    { id: 'rosa-local', name: 'Rosa Local Engine', providerId: 'rosa-engine', contextLength: 8192, local: true, builtin: true }
  ]
}