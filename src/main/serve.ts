/**
 * Rosa serve — a local OpenAI/Anthropic-compatible HTTP API for coding
 * tools. Routes /v1 requests to the running Rosa engine when available,
 * otherwise to the default configured provider. Bearer-token protected
 * (token generated once and stored in settings).
 */
import { randomUUID } from 'node:crypto'
import * as http from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { ServeStatus } from '../shared/types'
import { completeOnce, routeForModel, streamCompletion, type ProviderMessage } from './chat'
import { engineStatus } from './engine'
import { errMsg, log } from './logger'
import { engineChatKey, engineOrigin, serveOrigin } from '../shared/connection'
import { loadSettings, saveSettings, type SettingsRecord } from './store'

let server: http.Server | null = null
let startedAt = 0

// ---------------------------------------------------------------------------
// API key
// ---------------------------------------------------------------------------

async function ensureApiKey(): Promise<string> {
  const settings = await loadSettings()
  const existing = settings.serveApiKey
  if (typeof existing === 'string' && existing.length > 0) return existing
  const key = randomUUID()
  await saveSettings({ serveApiKey: key })
  return key
}

function authEnabled(settings: SettingsRecord): boolean {
  return settings.serveRequireAuth !== false
}

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

async function advertisedModelName(): Promise<string> {
  const eng = engineStatus()
  if (eng.state === 'running' && eng.modelName) return eng.modelName
  const settings = await loadSettings()
  return settings.defaultModelId || 'rosa-default'
}

export async function serveStatus(): Promise<ServeStatus> {
  const settings = await loadSettings()
  const apiKey = (settings.serveApiKey as string) ?? ''
  const port = settings.servePort
  const origin = serveOrigin(settings)
  return {
    running: server !== null,
    port,
    openaiUrl: `${origin}/v1`,
    anthropicUrl: `${origin}/v1`,
    apiKey,
    advertisedModel: await advertisedModelName()
  }
}

// ---------------------------------------------------------------------------
// Server lifecycle
// ---------------------------------------------------------------------------

export async function serveStart(): Promise<ServeStatus> {
  if (server) return serveStatus()
  const settings = await loadSettings()
  const apiKey = await ensureApiKey()
  const port = settings.servePort

  server = http.createServer((req, res) => {
    void handleRequest(req, res).catch((err) => {
      log('serve', 'error', `request failed: ${errMsg(err)}`)
      if (!res.headersSent) {
        res.writeHead(500, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: { message: errMsg(err) } }))
      }
    })
  })

  await new Promise<void>((resolve, reject) => {
    const s = server
    if (!s) return reject(new Error('server init failed'))
    s.once('error', reject)
    s.listen(port, settings.serveBind || '127.0.0.1', () => {
      s.removeListener('error', reject)
      resolve()
    })
  })

  startedAt = Date.now()
  log('serve', 'info', `rosa serve listening on ${serveOrigin(settings)} (bind ${settings.serveBind || '127.0.0.1'}, auth: ${authEnabled(settings) ? 'on' : 'off'})`)
  void apiKey
  return serveStatus()
}

export async function serveStop(): Promise<ServeStatus> {
  if (!server) return serveStatus()
  const s = server
  server = null
  await new Promise<void>((resolve) => s.close(() => resolve()))
  log('serve', 'info', 'rosa serve stopped')
  return serveStatus()
}

// ---------------------------------------------------------------------------
// Request handling
// ---------------------------------------------------------------------------

const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type, authorization, x-api-key, anthropic-version'
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json', ...CORS_HEADERS })
  res.end(JSON.stringify(body))
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += (chunk as Buffer).length
    if (size > 32 * 2 ** 20) throw new Error('Request body too large')
    chunks.push(chunk as Buffer)
  }
  if (chunks.length === 0) return {}
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>
}

async function handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = (req.url ?? '/').split('?')[0]
  if (req.method === 'OPTIONS') {
    res.writeHead(204, CORS_HEADERS)
    res.end()
    return
  }
  // Health is unauthenticated.
  if (url === '/health' || url === '/healthz') {
    json(res, 200, { ok: true, service: 'rosa-serve', uptimeS: startedAt ? Math.round((Date.now() - startedAt) / 1000) : 0 })
    return
  }
  // Auth
  const settings = await loadSettings()
  if (authEnabled(settings)) {
    const auth = req.headers['authorization'] ?? ''
    const m = /^Bearer\s+(.+)$/i.exec(auth)
    if (!m || m[1] !== settings.serveApiKey) {
      json(res, 401, { error: { message: 'Invalid or missing API key. Use: Authorization: Bearer <rosa serve key>' } })
      return
    }
  }
  if (url === '/v1/models' && req.method === 'GET') {
    const model = await advertisedModelName()
    json(res, 200, { object: 'list', data: [{ id: model, object: 'model', created: Math.floor(Date.now() / 1000), owned_by: 'rosa' }] })
    return
  }
  if (url === '/v1/chat/completions' && req.method === 'POST') {
    await handleChatCompletions(req, res)
    return
  }
  if (url === '/v1/messages' && req.method === 'POST') {
    await handleMessages(req, res)
    return
  }
  json(res, 404, { error: { message: `Unknown route ${req.method} ${url}` } })
}

// ---------------------------------------------------------------------------
// /v1/chat/completions (OpenAI style)
// ---------------------------------------------------------------------------

async function handleChatCompletions(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const body = await readBody(req)
  const stream = body.stream === true
  const model = typeof body.model === 'string' ? body.model : 'rosa-default'

  // 1) Prefer the running local engine (raw passthrough).
  const eng = engineStatus()
  if (eng.state === 'running') {
    const settings = await loadSettings()
    const headers: Record<string, string> = { 'content-type': 'application/json' }
    const engineKey = engineChatKey(settings)
    if (engineKey) headers.authorization = `Bearer ${engineKey}`
    const upstream = await fetch(`${engineOrigin(settings)}/v1/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body)
    })
    res.writeHead(upstream.status, { 'content-type': upstream.headers.get('content-type') ?? 'application/json', ...CORS_HEADERS })
    if (upstream.body) {
      for await (const chunk of upstream.body as AsyncIterable<Uint8Array>) res.write(chunk)
    }
    res.end()
    return
  }

  // 2) Fall back to the default provider.
  const settings = await loadSettings()
  const modelId = model === 'rosa-default' || !model ? settings.defaultModelId : model
  if (!modelId) {
    json(res, 503, { error: { message: 'No local engine running and no default model configured' } })
    return
  }
  const route = await routeForModel(modelId)
  const messages = normalizeOpenAiMessages(body.messages)
  const opts = {
    temperature: typeof body.temperature === 'number' ? body.temperature : undefined,
    maxTokens: typeof body.max_tokens === 'number' ? body.max_tokens : undefined
  }

  if (!stream) {
    const { text, reasoning, usage } = await completeOnce(modelId, messages, opts)
    json(res, 200, {
      id: `chatcmpl-${randomUUID()}`,
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model,
      choices: [{ index: 0, message: { role: 'assistant', content: text, ...(reasoning ? { reasoning_content: reasoning } : {}) }, finish_reason: 'stop' }],
      usage: {
        prompt_tokens: usage.promptTokens,
        completion_tokens: usage.completionTokens,
        total_tokens: usage.promptTokens + usage.completionTokens
      }
    })
    return
  }

  // Streaming: re-emit as OpenAI SSE.
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', ...CORS_HEADERS })
  const id = `chatcmpl-${randomUUID()}`
  const created = Math.floor(Date.now() / 1000)
  const send = (obj: unknown): void => {
    res.write(`data: ${JSON.stringify(obj)}\n\n`)
  }
  send({ id, object: 'chat.completion.chunk', created, model, choices: [{ index: 0, delta: { role: 'assistant' } }] })
  let promptTokens = 0
  let completionTokens = 0
  for await (const chunk of streamCompletion(route, modelId, messages, opts)) {
    if (chunk.text) send({ id, object: 'chat.completion.chunk', created, model, choices: [{ index: 0, delta: { content: chunk.text } }] })
    if (chunk.reasoning) send({ id, object: 'chat.completion.chunk', created, model, choices: [{ index: 0, delta: { reasoning_content: chunk.reasoning } }] })
    if (chunk.usage) {
      promptTokens = chunk.usage.promptTokens
      completionTokens = chunk.usage.completionTokens
    }
  }
  send({ id, object: 'chat.completion.chunk', created, model, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: promptTokens, completion_tokens: completionTokens, total_tokens: promptTokens + completionTokens } })
  res.write('data: [DONE]\n\n')
  res.end()
}

function normalizeOpenAiMessages(raw: unknown): ProviderMessage[] {
  const items = Array.isArray(raw) ? raw : []
  const out: ProviderMessage[] = []
  for (const item of items) {
    const role = (item as { role?: string }).role
    const content = (item as { content?: unknown }).content
    if (role !== 'system' && role !== 'user' && role !== 'assistant') continue
    // content may be a string or an array of parts
    let text = ''
    if (typeof content === 'string') text = content
    else if (Array.isArray(content)) {
      text = content
        .map((p) => (typeof p === 'object' && p && 'text' in p ? String((p as { text?: unknown }).text ?? '') : ''))
        .join('')
    }
    if (text) out.push({ role, content: text })
  }
  return out
}

// ---------------------------------------------------------------------------
// /v1/messages (Anthropic style, minimal translation)
// ---------------------------------------------------------------------------

function flattenContent(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map((p) => {
        const part = p as { type?: string; text?: string }
        return part?.type === 'text' && part.text ? part.text : ''
      })
      .join('')
  }
  return ''
}

async function handleMessages(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const body = await readBody(req)
  const stream = body.stream === true
  const model = typeof body.model === 'string' ? body.model : 'rosa-default'

  const settings = await loadSettings()
  const modelId = model === 'rosa-default' || !model ? settings.defaultModelId : model
  if (!modelId) {
    json(res, 503, { error: { type: 'api_error', message: 'No local engine running and no default model configured' } })
    return
  }
  const route = await routeForModel(modelId)

  // If the default provider is itself Anthropic-style, pass through.
  if (route.anthropicStyle) {
    const upstream = await fetch(`${route.baseUrl}/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': route.apiKey,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify(body)
    })
    res.writeHead(upstream.status, { 'content-type': upstream.headers.get('content-type') ?? 'application/json', ...CORS_HEADERS })
    if (upstream.body) {
      for await (const chunk of upstream.body as AsyncIterable<Uint8Array>) res.write(chunk)
    }
    res.end()
    return
  }

  // Otherwise translate: Anthropic request -> OpenAI completion -> Anthropic response.
  const messages: ProviderMessage[] = []
  const systemText = flattenContent(body.system)
  if (systemText) messages.push({ role: 'system', content: systemText })
  const rawMessages = Array.isArray(body.messages) ? body.messages : []
  for (const m of rawMessages) {
    const role = (m as { role?: string }).role
    if (role !== 'user' && role !== 'assistant') continue
    const text = flattenContent((m as { content?: unknown }).content)
    if (text) messages.push({ role, content: text })
  }
  const opts = { maxTokens: typeof body.max_tokens === 'number' ? body.max_tokens : 4096 }

  if (!stream) {
    const { text, usage } = await completeOnce(modelId, messages, opts)
    json(res, 200, {
      id: `msg_${randomUUID()}`,
      type: 'message',
      role: 'assistant',
      content: [{ type: 'text', text }],
      model,
      stop_reason: 'end_turn',
      usage: { input_tokens: usage.promptTokens, output_tokens: usage.completionTokens }
    })
    return
  }

  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', ...CORS_HEADERS })
  const msgId = `msg_${randomUUID()}`
  const sse = (event: string, obj: unknown): void => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(obj)}\n\n`)
  }
  sse('message_start', {
    type: 'message_start',
    message: { id: msgId, type: 'message', role: 'assistant', content: [], model, usage: { input_tokens: 0, output_tokens: 0 } }
  })
  sse('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })
  let inputTokens = 0
  let outputTokens = 0
  for await (const chunk of streamCompletion(route, modelId, messages, opts)) {
    if (chunk.text) sse('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: chunk.text } })
    if (chunk.usage) {
      inputTokens = chunk.usage.promptTokens
      outputTokens = chunk.usage.completionTokens
    }
  }
  sse('content_block_stop', { type: 'content_block_stop', index: 0 })
  sse('message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: outputTokens } })
  sse('message_stop', { type: 'message_stop' })
  void inputTokens
  res.end()
}

// ---------------------------------------------------------------------------
// Connect instructions for coding tools
// ---------------------------------------------------------------------------

export async function connectInstructions(tool: string): Promise<string> {
  const settings = await loadSettings()
  const apiKey = (settings.serveApiKey as string) ?? ''
  const base = serveOrigin(settings)
  const model = await advertisedModelName()
  switch (tool) {
    case 'claude-code':
      return [
        '# Claude Code → Rosa serve',
        '',
        'Set these environment variables before running `claude`:',
        '',
        `  ANTHROPIC_BASE_URL=${base}`,
        `  ANTHROPIC_AUTH_TOKEN=${apiKey || '<your rosa serve key — see Rosa → Serve>'}`,
        `  ANTHROPIC_MODEL=${model}`,
        '',
        'Then run: claude',
        '',
        `Rosa serve exposes an Anthropic-compatible API at ${base}/v1.`
      ].join('\n')
    case 'codex':
      return [
        '# Codex CLI → Rosa serve',
        '',
        'Rosa serve speaks OpenAI-compatible APIs. Configure a custom provider, e.g. in ~/.codex/config.toml:',
        '',
        '  [model_providers.rosa]',
        `  name = "Rosa"`,
        `  base_url = "${base}/v1"`,
        `  env_key = "ROSA_API_KEY"`,
        '',
        `Then set ROSA_API_KEY=${apiKey || '<your rosa serve key>'} and run codex with --model rosa.`
      ].join('\n')
    case 'opencode':
      return [
        '# OpenCode → Rosa serve',
        '',
        'Add to ~/.config/opencode/opencode.json (or opencode.json in the project):',
        '',
        '{',
        '  "provider": {',
        '    "rosa": {',
        '      "npm": "@ai-sdk/openai-compatible",',
        '      "options": {',
        `        "baseURL": "${base}/v1",`,
        `        "apiKey": "${apiKey || '<your rosa serve key>'}"`,
        '      }',
        '    }',
        '  }',
        '}',
        '',
        `Then use model "rosa/${model}".`
      ].join('\n')
    case 'hermes':
      return [
        '# Hermes → Rosa serve',
        '',
        'In Hermes settings, point the API backend at Rosa:',
        '',
        `  API base URL: ${base}/v1`,
        `  API key:      ${apiKey || '<your rosa serve key>'}`,
        `  Model:        ${model}`,
        '',
        'Rosa serve is OpenAI-compatible, so any OpenAI-style backend setting works.'
      ].join('\n')
    default:
      return [
        '# Other tools → Rosa serve',
        '',
        `OpenAI-compatible endpoint: ${base}/v1`,
        `Anthropic-compatible endpoint: ${base}/v1 (uses /messages)`,
        `Bearer token: ${apiKey || '<see Rosa → Serve for the generated key>'}`,
        `Advertised model: ${model}`,
        '',
        'Any tool that lets you set a custom OpenAI or Anthropic base URL + API key can connect.'
      ].join('\n')
  }
}