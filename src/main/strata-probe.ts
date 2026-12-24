/** Live view of the Strata server on 127.0.0.1:8080. */
import { parseModelsPayload, STRATA_BASE_URL, type RemoteModelInfo } from '../shared/strata'

export interface StrataProbe {
  url: string
  ok: boolean
  detail: string
  models: RemoteModelInfo[]
}

export async function probeStrata(): Promise<StrataProbe> {
  try {
    const res = await fetch(`${STRATA_BASE_URL}/models`, { signal: AbortSignal.timeout(4000) })
    if (!res.ok) return { url: STRATA_BASE_URL, ok: false, detail: `HTTP ${res.status}`, models: [] }
    const models = parseModelsPayload(await res.json())
    return { url: STRATA_BASE_URL, ok: true, detail: 'connected', models }
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err)
    return { url: STRATA_BASE_URL, ok: false, detail, models: [] }
  }
}
