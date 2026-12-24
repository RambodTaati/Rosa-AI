/** Strata's local OpenAI-compatible server, and the model ids Rosa accepts for it. */
export const STRATA_PROVIDER_ID = 'strata'
export const STRATA_BASE_URL = 'http://127.0.0.1:8080/v1'
export const STRATA_SERVED_MODEL = 'qwen4-35b-a3b-ultra'

const ALIASES: Record<string, string> = {
  'qwen4-35b-a3b-ud-q6_k_xl': STRATA_SERVED_MODEL,
  'qwen4-35b-a3b': STRATA_SERVED_MODEL
}

export function strataModelId(modelId: string): string {
  return ALIASES[modelId] ?? modelId
}

export function isStrataModel(modelId: string): boolean {
  const id = strataModelId(modelId)
  return id === STRATA_SERVED_MODEL || modelId.startsWith('strata:')
}

export interface RemoteModelInfo {
  id: string
  name?: string
  contextLength?: number
  modalities?: string[]
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : null
}

function readContext(model: Record<string, unknown>): number | undefined {
  const keys = ['context_length', 'contextLength', 'n_ctx', 'max_model_len', 'max_context_length']
  for (const key of keys) {
    const value = model[key]
    if (typeof value === 'number' && value > 0) return value
  }
  const meta = asRecord(model.meta) ?? asRecord(model.metadata)
  if (meta) return readContext(meta)
  return undefined
}

function readModalities(model: Record<string, unknown>): string[] | undefined {
  const raw = model.modalities ?? model.capabilities ?? model.input_modalities
  if (Array.isArray(raw)) return raw.map(String)
  if (typeof raw === 'string' && raw.trim()) return raw.split(/[,\s]+/).filter(Boolean)
  const meta = asRecord(model.meta)
  if (meta) return readModalities(meta)
  if (model.vision === true || model.multimodal === true) return ['text', 'image']
  return undefined
}

export function parseModelsPayload(payload: unknown): RemoteModelInfo[] {
  const root = asRecord(payload)
  const list = Array.isArray(payload)
    ? payload
    : Array.isArray(root?.data)
      ? root.data
      : Array.isArray(root?.models)
        ? root.models
        : []
  const out: RemoteModelInfo[] = []
  for (const item of list) {
    const model = asRecord(item)
    const id = typeof model?.id === 'string' ? model.id : typeof model?.name === 'string' ? model.name : ''
    if (!id) continue
    out.push({
      id,
      name: typeof model?.name === 'string' ? model.name : undefined,
      contextLength: model ? readContext(model) : undefined,
      modalities: model ? readModalities(model) : undefined
    })
  }
  return out
}
