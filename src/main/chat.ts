/**
 * Chat streaming: routes a request to the Rosa local engine, a remote Rosa
 * server, or a cloud provider (OpenAI- or Anthropic-compatible) and streams
 * deltas to the renderer via 'chat' events. Persists the turn into the
 * session file.
 *
 * Agent mode (settings.agentMode): for OpenAI-style routes the model is given
 * local tools (see tools/runtime.ts). Tool-call deltas are accumulated per
 * streaming turn; when a turn yields tool calls we execute them, emit 'tool'
 * events, append the results as 'tool' messages and start another streaming
 * turn. There is no step cap. A failure is another step. The run ends only
 * after a verified success, or when the user presses Stop.
 */
import { randomUUID } from 'node:crypto'
import type { ChatMessage, ChatRequest, ChatStreamEvent, TokenUsage, ToolCallInfo } from '../shared/types'
import { pushEvent } from './events'
import { errMsg, log } from './logger'
import { toAnthropicMessages, toOpenAiMessages } from '../shared/wire-messages'
import { memoryTool, sessionMemoryPrompt } from './memory'
import { getProvider, findModel } from './providers'
import { updateSession } from './sessions'
import { skillsForPrompt } from './skills'
import { shouldNudgeLearning } from '../shared/learning'
import { isStrataModel, STRATA_BASE_URL, strataModelId } from '../shared/strata'
import { noteLearning, takeLearningNotices } from './learning-bus'
import { engineChatKey, engineOrigin } from '../shared/connection'
import { isLocalEngineModel, unreachableMessage } from '../shared/chat-model'
import { finalAnswerPrompt, guaranteeFinalAnswer, learningPassStreamsAnswer, needsFinalAnswerTurn, readOpenAiCompletion, readOpenAiDelta } from '../shared/agent-turn'
import {
  isPromiseOnly,
  isRealFinalAnswer,
  localAbortSummary,
  openTodoCount,
  promiseNudgePrompt,
  resumeNotice,
  shouldContinueForOpenTodos,
  shouldNudgePromise,
  toolFailed,
  type LoopEnd
} from '../shared/agent-loop'
import { loadTodos } from './todos'
import {
  blockedApproachResult,
  failureCount,
  independentWorkPrompt,
  isBlockedApproach,
  isEmptyModelTurn,
  lessonFromRecovery,
  noteProgress,
  progressFingerprint,
  providerBackoffMs,
  recordFailure,
  reflectionPrompt,
  shouldRestartLocalEngine,
  strategySwitchPrompt,
  userOnlyNeed,
  verificationPassed,
  verificationPrompt,
  waitingQuestion
} from '../shared/persist-loop'
import { persistFromCheckpoint } from '../shared/run-resume'
import { loadActiveProfileId, loadInstalledModels, loadProfile, loadSettings, loadSoulFile } from './store'
import { executeTool, setApprovalPolicy, toolSchemas } from './tools/runtime'
import { loadSession } from './store'
import { dataDir, workspaceDir } from './paths'
import { parseToolArgs, truncatedToolError } from '../shared/tool-args'
import { toolErrorResult } from '../shared/tool-errors'
import { loadWorkspaces, projectContextPrompt, resolveSessionFolder } from './workspaces'
import { DEFAULT_WORKSPACE_ID } from '../shared/workspace'
import { notePeerToolUse, noteSessionMemoryUse } from './peer-sync'
import { runningHasVision } from './import-model'
import { engineStart, engineStatus, engineStop } from './engine'
import { cancelClarifies, requestClarify } from './clarify'
import { clearTodosWaiting, markTodosWaiting } from './todos'
import { snapshotBackground } from './background'
import { loadCheckpoint, loadQueue, markCheckpoint, saveCheckpoint } from './run-store'
import { emptyCheckpoint, resumePrompt, type RunCheckpoint, type RunWireMessage } from '../shared/run-resume'
import { normalizeLocale, replyLanguageInstruction } from '../shared/locale'

// ---------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------

export interface ChatRoute {
  baseUrl: string
  apiKey: string
  anthropicStyle?: boolean
  headers?: Record<string, string>
}

async function localEngineModel(modelId: string): Promise<boolean> {
  const model = await findModel(modelId)
  if (model?.providerId && model.providerId !== 'rosa-engine' && model.providerId !== 'rosa-local') return false
  if (isLocalEngineModel(modelId, model)) return true
  const installed = await loadInstalledModels()
  return installed.some((item) => item.id === modelId)
}

export async function routeForModel(modelId: string): Promise<ChatRoute> {
  const settings = await loadSettings()
  if (await localEngineModel(modelId)) {
    return { baseUrl: `${engineOrigin(settings)}/v1`, apiKey: engineChatKey(settings) }
  }
  const model = await findModel(modelId)
  const prov = model ? await getProvider(model.providerId) : null
  if (prov) {
    return {
      baseUrl: prov.baseUrl.replace(/\/$/, ''),
      apiKey: prov.apiKey ?? '',
      anthropicStyle: prov.anthropicStyle || prov.id === 'anthropic',
      headers: prov.headers
    }
  }
  if (isStrataModel(modelId)) {
    const strata = await getProvider('strata')
    return { baseUrl: (strata?.baseUrl || STRATA_BASE_URL).replace(/\/$/, ''), apiKey: strata?.apiKey ?? '' }
  }
  if (settings.backendMode === 'remote' && settings.remoteUrl) {
    return { baseUrl: settings.remoteUrl.replace(/\/$/, ''), apiKey: settings.remoteApiKey }
  }
  throw new Error(`No provider configured for model "${modelId}". Start the local engine or add a provider.`)
}

/** Start the local engine when needed, or fall back to the saved default provider model. */
export async function prepareChatModel(modelId: string): Promise<string> {
  const settings = await loadSettings()
  if (!(await localEngineModel(modelId))) return modelId
  const status = engineStatus()
  if (status.state === 'running' && status.modelId) return modelId
  const installed = await loadInstalledModels()
  const startId =
    installed.find((item) => item.id === modelId || item.catalogId === modelId)?.id ??
    installed.find((item) => item.id === settings.defaultModelId || item.catalogId === settings.defaultModelId)?.id ??
    installed[0]?.id
  if (startId) {
    const started = await engineStart(startId)
    if (started.state === 'running') return modelId
  }
  const fallback = (settings.lastModelId || settings.defaultModelId || '').trim()
  if (fallback && fallback !== modelId && !(await localEngineModel(fallback))) return fallback
  const url = `${engineOrigin(settings)}/v1`
  throw new Error(unreachableMessage(url, normalizeLocale(settings.locale), engineStatus().error))
}

// ---------------------------------------------------------------------------
// SSE helpers
// ---------------------------------------------------------------------------

async function* sseDataLines(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buf += decoder.decode(value, { stream: true })
    let idx: number
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).replace(/\r$/, '').trim()
      buf = buf.slice(idx + 1)
      if (line.startsWith('data:')) yield line.slice(5).trim()
    }
  }
}

// ---------------------------------------------------------------------------
// Completion primitives
// ---------------------------------------------------------------------------

/** One tool call as sent to / received from an OpenAI-style provider. */
export interface ProviderToolCall {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

export type ProviderContent =
  | string
  | ({ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } })[]

export interface ProviderMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: ProviderContent
  /** assistant turns that requested tool calls */
  toolCalls?: ProviderToolCall[]
  /** tool result turns */
  toolCallId?: string
}

export interface CompletionOpts {
  temperature?: number
  maxTokens?: number
  /** OpenAI function-calling schemas (agent mode) */
  tools?: object[]
  /** When set, the provider must not call a tool. */
  toolChoice?: 'none'
}

/** A streamed tool-call delta (OpenAI delta.tool_calls entry). */
export interface ToolCallDelta {
  index: number
  id?: string
  name?: string
  argsDelta?: string
}

export interface CompletionChunk {
  text?: string
  reasoning?: string
  finishReason?: string
  usage?: TokenUsage
  toolDelta?: ToolCallDelta
}

function authHeaders(route: ChatRoute): Record<string, string> {
  const headers: Record<string, string> = { 'content-type': 'application/json', ...(route.headers ?? {}) }
  if (route.anthropicStyle) {
    if (route.apiKey) headers['x-api-key'] = route.apiKey
    headers['anthropic-version'] = '2023-06-01'
  } else if (route.apiKey) {
    headers['authorization'] = `Bearer ${route.apiKey}`
  }
  return headers
}

/** Stream a chat completion. Yields text deltas, tool-call deltas and usage. */
export async function* streamCompletion(
  route: ChatRoute,
  modelId: string,
  messages: ProviderMessage[],
  opts: CompletionOpts,
  signal?: AbortSignal
): AsyncGenerator<CompletionChunk> {
  const maxTokens = opts.maxTokens ?? 4096
  if (route.anthropicStyle) {
    yield* streamAnthropic(route, modelId, messages, opts, signal)
    return
  }
  yield* streamOpenAi(route, modelId, messages, opts, signal)
}

async function* streamOpenAi(
  route: ChatRoute,
  modelId: string,
  messages: ProviderMessage[],
  opts: CompletionOpts,
  signal?: AbortSignal
): AsyncGenerator<CompletionChunk> {
  const body: Record<string, unknown> = {
    model: modelId,
    messages: toOpenAiMessages(messages),
    stream: true,
    stream_options: { include_usage: true },
    temperature: opts.temperature ?? 0.7,
    max_tokens: opts.maxTokens ?? 4096
  }
  if (opts.toolChoice === 'none') body.tool_choice = 'none'
  else if (opts.tools?.length) body.tools = opts.tools
  const res = await fetch(`${route.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: authHeaders(route),
    body: JSON.stringify(body),
    signal
  })
  if (!res.ok) throw new Error(`Provider error HTTP ${res.status}: ${(await res.text().catch(() => '')).slice(0, 300)}`)
  if (!res.body) throw new Error('Provider returned an empty body')
  const contentType = res.headers.get('content-type') ?? ''
  if (contentType.includes('application/json') && !contentType.includes('text/event-stream')) {
    const json = (await res.json()) as {
      choices?: { message?: { tool_calls?: { id?: string; function?: { name?: string; arguments?: string } }[] } }[]
    } & Parameters<typeof readOpenAiCompletion>[0]
    const parsed = readOpenAiCompletion(json)
    if (parsed.text) yield { text: parsed.text }
    if (parsed.reasoning) yield { reasoning: parsed.reasoning }
    if (parsed.finishReason) yield { finishReason: parsed.finishReason }
    const toolCalls = json?.choices?.[0]?.message?.tool_calls
    if (Array.isArray(toolCalls)) {
      for (let index = 0; index < toolCalls.length; index++) {
        const tc = toolCalls[index]!
        yield { toolDelta: { index, id: tc.id, name: tc.function?.name, argsDelta: tc.function?.arguments } }
      }
    }
    if (parsed.promptTokens || parsed.completionTokens) {
      yield { usage: { promptTokens: parsed.promptTokens, completionTokens: parsed.completionTokens } }
    }
    return
  }
  for await (const data of sseDataLines(res.body)) {
    if (!data || data === '[DONE]') return
    let json: any
    try {
      json = JSON.parse(data)
    } catch {
      continue
    }
    const choice = json.choices?.[0]
    const parsed = readOpenAiDelta(choice)
    const reasoning = parsed.reasoning || (typeof json.reasoning_content === 'string' ? json.reasoning_content : '') || (typeof json.reasoning === 'string' ? json.reasoning : '')
    if (parsed.text) yield { text: parsed.text }
    if (reasoning) yield { reasoning }
    if (parsed.finishReason) yield { finishReason: parsed.finishReason }
    // Streamed tool-call deltas (agent mode).
    const tcs = choice?.delta?.tool_calls
    if (Array.isArray(tcs)) {
      for (const tc of tcs) {
        yield {
          toolDelta: {
            index: typeof tc.index === 'number' ? tc.index : 0,
            id: tc.id,
            name: tc.function?.name,
            argsDelta: tc.function?.arguments
          }
        }
      }
    }
    if (json.usage && typeof json.usage.prompt_tokens === 'number') {
      yield {
        usage: {
          promptTokens: json.usage.prompt_tokens ?? 0,
          completionTokens: json.usage.completion_tokens ?? 0
        }
      }
    }
  }
}

async function* streamAnthropic(
  route: ChatRoute,
  modelId: string,
  messages: ProviderMessage[],
  opts: CompletionOpts,
  signal?: AbortSignal
): AsyncGenerator<CompletionChunk> {
  const maxTokens = opts.maxTokens ?? 4096
  const tools = opts.toolChoice === 'none' ? undefined : opts.tools
  const mapped = toAnthropicMessages(messages)
  const body: Record<string, unknown> = {
    model: modelId,
    max_tokens: maxTokens,
    stream: true,
    messages: mapped.messages
  }
  if (mapped.system) body.system = mapped.system
  if (tools?.length) {
    body.tools = tools.map((tool) => {
      const fn = (tool as { function?: { name?: string; description?: string; parameters?: object } }).function
      return { name: fn?.name, description: fn?.description, input_schema: fn?.parameters ?? { type: 'object', properties: {} } }
    })
  }
  const res = await fetch(`${route.baseUrl}/messages`, {
    method: 'POST',
    headers: authHeaders(route),
    body: JSON.stringify(body),
    signal
  })
  if (!res.ok) throw new Error(`Provider error HTTP ${res.status}: ${(await res.text().catch(() => '')).slice(0, 300)}`)
  if (!res.body) throw new Error('Provider returned an empty body')
  let inputTokens = 0
  let outputTokens = 0
  let toolIndex = -1
  for await (const data of sseDataLines(res.body)) {
    if (!data || data === '[DONE]') continue
    let json: any
    try {
      json = JSON.parse(data)
    } catch {
      continue
    }
    switch (json.type) {
      case 'message_start':
        inputTokens = json.message?.usage?.input_tokens ?? 0
        break
      case 'content_block_start':
        if (json.content_block?.type === 'tool_use') {
          toolIndex += 1
          yield { toolDelta: { index: toolIndex, id: json.content_block.id, name: json.content_block.name, argsDelta: '' } }
        }
        break
      case 'content_block_delta':
        if (json.delta?.type === 'text_delta' && json.delta.text) yield { text: json.delta.text }
        if (json.delta?.type === 'thinking_delta' && json.delta.thinking) yield { reasoning: json.delta.thinking }
        if (json.delta?.type === 'input_json_delta' && json.delta.partial_json) {
          yield { toolDelta: { index: Math.max(0, toolIndex), argsDelta: json.delta.partial_json } }
        }
        break
      case 'message_delta':
        outputTokens = json.usage?.output_tokens ?? outputTokens
        if (typeof json.delta?.stop_reason === 'string') yield { finishReason: json.delta.stop_reason }
        break
      case 'message_stop':
        yield { usage: { promptTokens: inputTokens, completionTokens: outputTokens } }
        return
    }
  }
  yield { usage: { promptTokens: inputTokens, completionTokens: outputTokens } }
}

/** Non-streaming completion (used by schedules + serve fallback). */
export async function completeOnce(
  modelId: string,
  messages: ProviderMessage[],
  opts?: CompletionOpts,
  signal?: AbortSignal
): Promise<{ text: string; reasoning: string; usage: TokenUsage }> {
  const route = await routeForModel(modelId)
  let text = ''
  let reasoning = ''
  let usage: TokenUsage = { promptTokens: 0, completionTokens: 0 }
  for await (const chunk of streamCompletion(route, modelId, messages, opts ?? {}, signal)) {
    if (chunk.text) text += chunk.text
    if (chunk.reasoning) reasoning += chunk.reasoning
    if (chunk.usage) usage = chunk.usage
  }
  return { text, reasoning, usage }
}

// ---------------------------------------------------------------------------
// System prompt assembly
// ---------------------------------------------------------------------------

const SYSTEM_PROMPT_CAP = 16000

async function getActiveSoul(): Promise<string> {
  try {
    const id = await loadActiveProfileId()
    if (!id) return ''
    const md = await loadSoulFile(id)
    if (md !== null) return md
    const profile = await loadProfile(id)
    return profile?.soul ?? ''
  } catch {
    return ''
  }
}

/**
 * System prompt: settings prompt + profile soul + enabled skill instructions +
 * recent memory entries + user profile + (for project chats) project context
 * and sibling-session activity. Capped at ~8KB.
 */
async function buildSystemPrompt(sessionId?: string): Promise<string> {
  const parts: string[] = []
  const settings = await loadSettings()
  if (settings.systemPrompt.trim()) parts.push(settings.systemPrompt.trim())
  const soul = await getActiveSoul()
  if (soul.trim()) parts.push(soul.trim())

  try {
    const skills = await skillsForPrompt()
    if (skills) parts.push(skills)
  } catch {
    /* skills are best-effort */
  }

  // Frozen MEMORY.md and USER.md from the start of this session.
  try {
    const memory = await sessionMemoryPrompt(sessionId || 'default')
    if (memory) parts.push(memory)
    for (const notice of await noteSessionMemoryUse(dataDir())) {
      pushEvent('chat', { type: 'peer-origin', ...notice })
    }
  } catch {
    /* memory is best-effort */
  }

  try {
    const session = sessionId ? await loadSession(sessionId) : null
    const workspaceId = session?.workspaceId || DEFAULT_WORKSPACE_ID
    const workspace = (await loadWorkspaces(dataDir())).find((item) => item.id === workspaceId)
    const folder = await resolveSessionFolder(dataDir(), sessionId, workspaceDir())
    if (workspace?.folder && folder === workspace.folder) parts.push(await projectContextPrompt(folder))
    else parts.push(`Working folder: ${folder}`)
  } catch {
    /* folder context is best-effort */
  }

  parts.unshift(replyLanguageInstruction(normalizeLocale(settings.locale)))
  parts.push(
    'Only use tools when the task needs them. When the user asks for a plan, explanation, or proposal first and asks you to wait for approval, answer in text and do not call a tool.'
  )
  parts.push(
    'Large files must be written with write_file. If the file is long, write the first part and then call write_file again with append true. Do not put a large file body in run_shell or run_powershell.'
  )
  if (process.platform === 'win32') {
    parts.push(
      'Simple file commands can use run_shell with cmd.exe, such as dir, type, and findstr. For PowerShell, $ variables, quotes, connection tests, builds, or any non-trivial Windows command, use run_powershell and pass the script itself. Do not wrap it in powershell -Command. If a tool result says the command was echoed, switch to run_powershell.'
    )
  } else {
    parts.push('The shell is /bin/sh. Use POSIX commands such as ls, cat, and grep.')
  }
  parts.push('Keep a todo list for multi-step work. While tasks stay open and the work is progressing, continue instead of stopping at a promise.')
  parts.push(
    'A failed tool, a bad result, or a failed check is one step, not the end. Say why it failed and what is different about the next approach. Never repeat the same failing command. After repeated failures change strategy: another tool, --help, logs, smaller steps, split files, another method, web search, or a new tool. Before saying the task is done, verify it. If only the user can provide a password, approval, or a physical action, ask once and keep doing any independent work. Task statuses are in progress, waiting for the user, or done.'
  )

  const joined = parts.filter(Boolean).join('\n\n')
  return joined.length > SYSTEM_PROMPT_CAP ? joined.slice(0, SYSTEM_PROMPT_CAP) : joined
}

async function userContent(m: ChatMessage, vision: boolean): Promise<ProviderContent> {
  const images = (m.images ?? []).filter((image) => image.dataUrl.startsWith('data:image/'))
  if (!images.length) return m.content
  if (!vision) {
    return `${m.content}\n\n[${images.length} image(s) attached. Start the local engine with an mmproj file to read them.]`
  }
  return [
    { type: 'text', text: m.content || ' ' },
    ...images.slice(0, 4).map((image) => ({ type: 'image_url' as const, image_url: { url: image.dataUrl } }))
  ]
}

async function toProviderMessages(msgs: ChatMessage[], systemPrompt: string, vision: boolean): Promise<ProviderMessage[]> {
  const out: ProviderMessage[] = []
  if (systemPrompt) out.push({ role: 'system', content: systemPrompt })
  for (const m of msgs) {
    if (m.role === 'system') out.push({ role: 'system', content: m.content })
    else if (m.role === 'user') out.push({ role: 'user', content: await userContent(m, vision) })
    else if (m.role === 'assistant') out.push({ role: 'assistant', content: m.content })
    // tool messages are not sent to plain chat providers for now
  }
  return out
}

// ---------------------------------------------------------------------------
// Agent loop helpers
// ---------------------------------------------------------------------------

/** Accumulates streamed tool_calls deltas (keyed by delta index). */
class ToolCallAccumulator {
  private byIndex = new Map<number, { id?: string; name?: string; args?: string }>()

  add(d: ToolCallDelta): void {
    const e = this.byIndex.get(d.index) ?? {}
    if (d.id) e.id = d.id
    if (d.name) e.name = d.name
    if (d.argsDelta) e.args = (e.args ?? '') + d.argsDelta
    this.byIndex.set(d.index, e)
  }

  /** Completed calls (those with at least a name); ids are filled in if missing. */
  calls(): ProviderToolCall[] {
    const out: ProviderToolCall[] = []
    for (const [i, e] of [...this.byIndex.entries()].sort((a, b) => a[0] - b[0])) {
      if (!e.name) continue
      out.push({ id: e.id || `call_${i}_${randomUUID().slice(0, 8)}`, type: 'function', function: { name: e.name, arguments: e.args ?? '{}' } })
    }
    return out
  }
}

function safeParseArgs(json: string): Record<string, unknown> {
  const parsed = parseToolArgs(json)
  return parsed.ok ? parsed.args : {}
}

async function runToolCall(name: string, argsJson: string, sessionId: string, aborted: boolean, locale: string): Promise<string> {
  if (aborted) return toolErrorResult('aborted before execution', locale)
  const parsed = parseToolArgs(argsJson)
  if (!parsed.ok) return truncatedToolError(name, locale)
  return executeTool(name, parsed.args, { sessionId })
}

/** Compact one-line summary of tool args for the lesson memory. */
function summarizeArgs(argsJson: string): string {
  const args = safeParseArgs(argsJson)
  const entries = Object.entries(args).map(([k, v]) => `${k}=${String(v).replace(/\s+/g, ' ').slice(0, 60)}`)
  return entries.join(', ').slice(0, 120)
}

// ---------------------------------------------------------------------------
// send / abort
// ---------------------------------------------------------------------------

let controller: AbortController | null = null
let resumeFrom: RunCheckpoint | null = null

function sleepAbortable(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve()
      return
    }
    const timer = setTimeout(resolve, ms)
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer)
        resolve()
      },
      { once: true }
    )
  })
}

function wireFromProvider(messages: ProviderMessage[]): RunWireMessage[] {
  return messages.map((message) => ({
    role: message.role,
    content: typeof message.content === 'string' ? message.content : message.content.filter((part) => part.type === 'text').map((part) => part.text).join('\n'),
    toolCalls: message.toolCalls,
    toolCallId: message.toolCallId
  }))
}

function providerFromWire(messages: RunWireMessage[]): ProviderMessage[] {
  return messages.map((message) => ({
    role: message.role,
    content: message.content,
    toolCalls: message.toolCalls,
    toolCallId: message.toolCallId
  }))
}

async function writeRun(checkpoint: RunCheckpoint, working: ProviderMessage[], assistant: ChatMessage): Promise<void> {
  checkpoint.assistantContent = assistant.content
  checkpoint.assistantReasoning = assistant.reasoning ?? ''
  checkpoint.toolCalls = assistant.toolCalls ? [...assistant.toolCalls] : checkpoint.toolCalls
  checkpoint.working = wireFromProvider(working)
  checkpoint.background = snapshotBackground()
  checkpoint.queue = await loadQueue(dataDir(), checkpoint.sessionId)
  checkpoint.status = 'running'
  await saveCheckpoint(dataDir(), checkpoint)
  await updateSession(checkpoint.sessionId, (session) => {
    const assistantMessage: ChatMessage = {
      id: checkpoint.assistantId,
      role: 'assistant',
      content: assistant.content,
      createdAt: assistant.createdAt,
      model: assistant.model,
      reasoning: assistant.reasoning,
      toolCalls: assistant.toolCalls
    }
    const index = session.messages.findIndex((message) => message.id === checkpoint.assistantId)
    if (index >= 0) session.messages[index] = { ...session.messages[index], ...assistantMessage }
    else session.messages.push(assistantMessage)
  })
}

export async function chatSend(req: ChatRequest): Promise<void> {
  const emit = (ev: ChatStreamEvent): void => pushEvent('chat', ev)
  controller = new AbortController()
  const settings = await loadSettings()
  setApprovalPolicy(settings.approvalPolicy ?? 'never')
  const resumed = resumeFrom && resumeFrom.sessionId === req.sessionId ? resumeFrom : null
  resumeFrom = null

  const assistant: ChatMessage = {
    id: resumed?.assistantId || randomUUID(),
    role: 'assistant',
    content: resumed?.assistantContent ?? '',
    createdAt: Date.now(),
    model: req.modelId,
    reasoning: resumed?.assistantReasoning || undefined,
    toolCalls: resumed?.toolCalls?.length ? resumed.toolCalls : undefined
  }
  const run = resumed
    ? { ...resumed, status: 'running' as const, modelId: req.modelId }
    : emptyCheckpoint(req.sessionId, req.modelId, assistant.id)
  run.goal = [...req.messages].reverse().find((message) => message.role === 'user')?.content ?? resumed?.goal ?? ''
  run.userMessages = req.messages.filter((message) => message.role === 'user')
  run.queue = await loadQueue(dataDir(), req.sessionId)
  await saveCheckpoint(dataDir(), run)

  let routeUrl = ''
  const toolLog: { name: string; summary: string; ok: boolean }[] = []
  const allCalls: ToolCallInfo[] = []
  try {
    const bootSignal = controller.signal
    let modelId = req.modelId
    let bootAttempt = 0
    while (!bootSignal.aborted) {
      try {
        modelId = await prepareChatModel(req.modelId)
        break
      } catch (err) {
        if (bootSignal.aborted) throw err
        bootAttempt += 1
        log('main', 'warn', `model prepare retry ${bootAttempt}: ${errMsg(err)}`)
        await sleepAbortable(providerBackoffMs(bootAttempt), bootSignal)
        if (bootSignal.aborted) throw err
        if (shouldRestartLocalEngine(bootAttempt, await localEngineModel(req.modelId))) {
          try {
            await engineStop()
            await engineStart(req.modelId)
          } catch (restartErr) {
            log('main', 'warn', `engine restart failed: ${errMsg(restartErr)}`)
          }
        }
      }
    }
    if (bootSignal.aborted) throw new Error('aborted')
    if (modelId !== req.modelId) {
      req.modelId = modelId
      assistant.model = modelId
      await updateSession(req.sessionId, (session) => {
        session.modelId = modelId
      })
    }
    let route = await routeForModel(modelId)
    let wireModel = route.baseUrl.includes('127.0.0.1:8080') || route.baseUrl.includes('localhost:8080') ? strataModelId(modelId) : modelId
    routeUrl = route.baseUrl
    const hasSystem = req.messages.some((m) => m.role === 'system')
    const sysPrompt = hasSystem ? '' : await buildSystemPrompt(req.sessionId)

    const agentEnabled = settings.agentMode === true
    const tools = agentEnabled ? await toolSchemas() : undefined
    const vision = (await localEngineModel(modelId)) ? await runningHasVision() : false
    const workingMsgs: ProviderMessage[] = agentEnabled
      ? await toAgentMessages(req.messages, sysPrompt, vision)
      : await toProviderMessages(req.messages, sysPrompt, vision)
    if (resumed?.working?.length) {
      workingMsgs.length = 0
      if (sysPrompt) workingMsgs.push({ role: 'system', content: sysPrompt })
      for (const message of providerFromWire(resumed.working)) {
        if (message.role !== 'system') workingMsgs.push(message)
      }
      workingMsgs.push({ role: 'user', content: resumePrompt(resumed, normalizeLocale(settings.locale)) })
    }
    await writeRun(run, workingMsgs, assistant)

    const opts = {
      temperature: req.temperature ?? settings.sendTemperature,
      maxTokens: Math.max(req.maxTokens ?? settings.sendMaxTokens, agentEnabled ? 16384 : 0) || (req.maxTokens ?? settings.sendMaxTokens),
      tools
    }

    let usage: TokenUsage | undefined
    let nudged = false
    const hitIterationLimit = false
    const locale = normalizeLocale(settings.locale)
    const signal = controller.signal
    let lastCheckpointAt = 0

    const absorb = async (
      streamOpts: CompletionOpts,
      intoAnswer: boolean
    ): Promise<{ content: string; reasoning: string; calls: ProviderToolCall[]; finishReason: string }> => {
      const accumulator = new ToolCallAccumulator()
      let content = ''
      let reasoning = ''
      let finishReason = ''
      let turnUsage = usage
      for await (const chunk of streamCompletion(route, wireModel, workingMsgs, streamOpts, signal)) {
        if (chunk.text) {
          content += chunk.text
          if (intoAnswer) {
            assistant.content += chunk.text
            emit({ type: 'delta', text: chunk.text })
          }
        }
        if (chunk.reasoning) {
          reasoning += chunk.reasoning
          assistant.reasoning = (assistant.reasoning ?? '') + chunk.reasoning
          emit({ type: 'reasoning', text: chunk.reasoning })
        }
        if (chunk.finishReason) finishReason = chunk.finishReason
        if (chunk.usage) {
          turnUsage = chunk.usage
          usage = chunk.usage
          emit({ type: 'usage', usage })
        }
        if (chunk.toolDelta) accumulator.add(chunk.toolDelta)
        if (Date.now() - lastCheckpointAt > 700) {
          lastCheckpointAt = Date.now()
          run.phase = 'model'
          await writeRun(run, workingMsgs, assistant)
        }
      }
      const calls = streamOpts.toolChoice === 'none' ? [] : accumulator.calls()
      log(
        'main',
        'info',
        `model turn finish_reason=${finishReason || 'none'} content=${content.length} reasoning=${reasoning.length} tool_calls=${calls.length} prompt_tokens=${turnUsage?.promptTokens ?? 0} completion_tokens=${turnUsage?.completionTokens ?? 0}`
      )
      run.phase = 'model'
      await writeRun(run, workingMsgs, assistant)
      return { content, reasoning, calls, finishReason }
    }

    const localEngine = await localEngineModel(modelId)
    let providerAttempt = 0
    const absorbReliable = async (
      streamOpts: CompletionOpts,
      intoAnswer: boolean
    ): Promise<{ content: string; reasoning: string; calls: ProviderToolCall[]; finishReason: string }> => {
      while (!signal.aborted) {
        const contentBefore = assistant.content
        const reasoningBefore = assistant.reasoning ?? ''
        try {
          const turn = await absorb(streamOpts, intoAnswer)
          if (isEmptyModelTurn(turn.content, turn.reasoning, turn.calls.length)) throw new Error('empty reply')
          providerAttempt = 0
          return turn
        } catch (err) {
          if (signal.aborted) throw err
          if (intoAnswer) assistant.content = contentBefore
          assistant.reasoning = reasoningBefore || undefined
          providerAttempt += 1
          log('main', 'warn', `provider retry ${providerAttempt}: ${errMsg(err)}`)
          await sleepAbortable(providerBackoffMs(providerAttempt), signal)
          if (signal.aborted) throw err
          if (shouldRestartLocalEngine(providerAttempt, localEngine)) {
            try {
              await engineStop()
              await engineStart(modelId)
              route = await routeForModel(modelId)
              wireModel = route.baseUrl.includes('127.0.0.1:8080') || route.baseUrl.includes('localhost:8080') ? strataModelId(modelId) : modelId
              routeUrl = route.baseUrl
            } catch (restartErr) {
              log('main', 'warn', `engine restart failed: ${errMsg(restartErr)}`)
            }
          }
        }
      }
      throw new Error('aborted')
    }

    const restored = persistFromCheckpoint(run)
    run.attempts = restored.attempts
    run.waiting = restored.waiting
    run.verified = restored.verified
    run.verificationAsked = restored.verificationAsked
    run.progress = restored.progress
    let lessonSaved = false
    let independentNudged = false
    let askedUserOnce = Boolean(run.waiting?.asked)
    let waitingAnswer: Promise<string> | null = null

    const beginWait = async (need: string): Promise<void> => {
      if (askedUserOnce || run.waiting?.asked) return
      askedUserOnce = true
      run.waiting = { need, asked: true }
      await markTodosWaiting(req.sessionId)
      const question = waitingQuestion(need)
      assistant.notice = locale === 'fa' ? `منتظر شما: ${need}` : `Waiting for you: ${need}`
      emit({ type: 'delta', text: `\n\n${assistant.notice}` })
      waitingAnswer = requestClarify(question, [], { timeoutMs: 0, signal })
      workingMsgs.push({ role: 'user', content: independentWorkPrompt(need) })
      await writeRun(run, workingMsgs, assistant)
    }

    const takeWaitingAnswer = async (block: boolean): Promise<boolean> => {
      if (!waitingAnswer) return false
      if (!block) return false
      const answer = await waitingAnswer
      waitingAnswer = null
      if (signal.aborted) return false
      run.waiting = run.waiting ? { ...run.waiting, answer } : null
      await clearTodosWaiting(req.sessionId)
      workingMsgs.push({
        role: 'user',
        content: answer.trim() ? `پاسخ کاربر: ${answer.trim()}` : 'کاربر هنوز پاسخ نداده است. کارهای مستقل را ادامه بده و دوباره نپرس.'
      })
      run.waiting = null
      assistant.notice = undefined
      await writeRun(run, workingMsgs, assistant)
      return true
    }

    // Agent loop: keep going until a verified success or the user presses stop.
    let endReason: LoopEnd = 'natural'
    let promiseNudges = 0
    let progressed = false
    let lastTurnText = ''
    while (!signal.aborted) {
      if (waitingAnswer && !independentNudged) {
        independentNudged = true
      }
      const turn = await absorbReliable(opts, true)
      lastTurnText = turn.content
      if (signal.aborted) {
        endReason = 'abort'
        break
      }

      const calls = turn.calls
      if (calls.length === 0) {
        const todos = await loadTodos(req.sessionId)
        const openTodos = openTodoCount(todos)
        if (
          shouldNudgePromise({
            text: turn.content || assistant.content,
            finishReason: turn.finishReason,
            toolCalls: 0,
            openTodos,
            nudges: promiseNudges
          })
        ) {
          promiseNudges += 1
          workingMsgs.push({ role: 'assistant', content: turn.content })
          workingMsgs.push({ role: 'user', content: promiseNudgePrompt(locale) })
          continue
        }
        if (
          shouldContinueForOpenTodos({ openTodos, progressed }) &&
          isPromiseOnly(turn.content || assistant.content) &&
          promiseNudges < 2
        ) {
          promiseNudges += 1
          workingMsgs.push({ role: 'assistant', content: turn.content })
          workingMsgs.push({ role: 'user', content: promiseNudgePrompt(locale) })
          continue
        }
        const needBeforeLearn = userOnlyNeed(turn.content || assistant.content)
        if (needBeforeLearn) {
          await beginWait(needBeforeLearn)
          if (!independentNudged) {
            independentNudged = true
            continue
          }
          await takeWaitingAnswer(true)
          continue
        }
        const openBeforeLearn = openTodoCount(await loadTodos(req.sessionId))
        if (agentEnabled && openBeforeLearn > 0) {
          workingMsgs.push({ role: 'assistant', content: turn.content })
          workingMsgs.push({
            role: 'user',
            content: 'کارهای باز مانده. آن‌ها را تمام کن. شکست پایان کار نیست؛ روش دیگری پیدا کن و نتیجه را بررسی کن.'
          })
          continue
        }
        if (agentEnabled && toolLog.length > 0 && !run.verified) {
          run.verificationAsked = true
          workingMsgs.push({ role: 'assistant', content: turn.content })
          workingMsgs.push({ role: 'user', content: verificationPrompt() })
          await writeRun(run, workingMsgs, assistant)
          continue
        }
        const lastUser = [...req.messages].reverse().find((message) => message.role === 'user')?.content ?? ''
        if (
          shouldNudgeLearning({ enabled: settings.learnFromChats !== false, toolCalls: toolLog.length, userText: lastUser }) &&
          !nudged &&
          !isPromiseOnly(assistant.content) &&
          (!toolLog.length || run.verified)
        ) {
          nudged = true
          const streamLearning = learningPassStreamsAnswer(assistant.content)
          workingMsgs.push({
            role: 'user',
            content:
              locale === 'fa'
                ? 'این کار تمام شد. خودت تصمیم بگیر آیا روش قابل استفاده دوباره یا واقعیت ماندگاری یاد گرفته‌ای. اگر بله، با skill_manage مهارت بساز یا وصله کن و با memory فایل MEMORY.md یا USER.md را به‌روز کن. اگر کار تکراری ابزار ندارد، create_tool را صدا بزن و آزمایش کن. اگر چیزی برای ذخیره نیست، پاسخ نهایی را فقط به فارسی بنویس و هیچ ابزاری را صدا نزن.'
                : `This task is finished. Decide on your own whether it taught a reusable procedure or a durable fact. If so, call skill_manage to create or patch a skill, and call memory to update MEMORY.md or USER.md. If a repeatable operation has no tool, call create_tool, then test it. If nothing is worth saving, reply with the final answer in the user's language and do not call a tool.`
          })
          if (streamLearning) continue
          // The answer is already on screen. Learn without appending a second reply.
          // This pass has no step cap; it ends when the model stops calling tools or the user stops.
          while (!signal.aborted) {
            const learnTurn = await absorbReliable(opts, false)
            if (signal.aborted || learnTurn.calls.length === 0) break
            workingMsgs.push({ role: 'assistant', content: learnTurn.content, toolCalls: learnTurn.calls })
            for (const call of learnTurn.calls) {
              if (signal.aborted) break
              const info: ToolCallInfo = { id: call.id, name: call.function.name, args: call.function.arguments, status: 'pending' }
              emit({ type: 'tool', call: { ...info } })
              info.status = 'running'
              emit({ type: 'tool', call: { ...info } })
              run.phase = 'learning'
              run.pendingTool = { id: call.id, name: call.function.name, args: call.function.arguments }
              assistant.toolCalls = [...allCalls, info]
              await writeRun(run, workingMsgs, assistant)
              const result = await runToolCall(call.function.name, call.function.arguments, req.sessionId, signal.aborted, locale)
              const ok = !toolFailed(result)
              info.status = ok ? 'done' : 'error'
              info.result = result.slice(0, 500)
              emit({ type: 'tool', call: { ...info } })
              allCalls.push(info)
              toolLog.push({ name: call.function.name, summary: summarizeArgs(call.function.arguments), ok })
              workingMsgs.push({ role: 'tool', toolCallId: call.id, content: result.slice(0, 8000) })
              run.pendingTool = null
              assistant.toolCalls = [...allCalls]
              await writeRun(run, workingMsgs, assistant)
              if (ok) {
                for (const notice of await notePeerToolUse(dataDir(), call.function.name, safeParseArgs(call.function.arguments))) {
                  emit({ type: 'peer-origin', ...notice })
                }
              }
              for (const notice of takeLearningNotices()) {
                emit({ type: 'learned', kind: notice.kind, id: notice.id, title: notice.title })
              }
            }
          }
        }
        const need = userOnlyNeed(turn.content || assistant.content)
        if (need) {
          await beginWait(need)
          if (!independentNudged) {
            independentNudged = true
            continue
          }
          await takeWaitingAnswer(true)
          continue
        }
        const openNow = openTodoCount(await loadTodos(req.sessionId))
        if (agentEnabled && openNow > 0) {
          workingMsgs.push({ role: 'assistant', content: turn.content })
          workingMsgs.push({
            role: 'user',
            content: 'کارهای باز مانده. آن‌ها را تمام کن. شکست پایان کار نیست؛ روش دیگری پیدا کن و نتیجه را بررسی کن.'
          })
          continue
        }
        if (agentEnabled && toolLog.length > 0 && !run.verified) {
          run.verificationAsked = true
          workingMsgs.push({ role: 'assistant', content: turn.content })
          workingMsgs.push({ role: 'user', content: verificationPrompt() })
          await writeRun(run, workingMsgs, assistant)
          continue
        }
        if (run.waiting?.asked && waitingAnswer) {
          await takeWaitingAnswer(true)
          continue
        }
        break
      }

      // Remember the assistant turn that requested the tools. Reasoning is not sent back.
      workingMsgs.push({ role: 'assistant', content: turn.content, toolCalls: calls })
      run.phase = 'tool'
      await writeRun(run, workingMsgs, assistant)

      for (const call of calls) {
        if (signal.aborted) break
        const info: ToolCallInfo = { id: call.id, name: call.function.name, args: call.function.arguments, status: 'pending' }
        emit({ type: 'tool', call: { ...info } })
        info.status = 'running'
        emit({ type: 'tool', call: { ...info } })
        run.pendingTool = { id: call.id, name: call.function.name, args: call.function.arguments }
        assistant.toolCalls = [...allCalls, info]
        await writeRun(run, workingMsgs, assistant)

        let result = ''
        if (isBlockedApproach(run.attempts ?? [], call.function.name, call.function.arguments)) {
          result = blockedApproachResult(call.function.name, call.function.arguments)
        } else {
          result = await runToolCall(call.function.name, call.function.arguments, req.sessionId, signal.aborted, locale)
        }
        const failed = toolFailed(result)
        const ok = !failed
        if (failed) {
          run.attempts = recordFailure(run.attempts ?? [], call.function.name, call.function.arguments, result)
          run.verified = false
          const reflection = reflectionPrompt({
            tool: call.function.name,
            error: result,
            failures: failureCount(run.attempts)
          })
          result = `${result}\n\n${reflection}`
          const need = userOnlyNeed(result)
          if (need) await beginWait(need)
        } else {
          progressed = true
          if (run.verificationAsked && verificationPassed(call.function.name, call.function.arguments, result)) {
            run.verified = true
          }
          if ((run.attempts ?? []).some((item) => item.failures > 0) && !lessonSaved && settings.learnFromChats !== false) {
            lessonSaved = true
            const lesson = lessonFromRecovery({
              failed: run.attempts ?? [],
              tool: call.function.name,
              args: call.function.arguments
            })
            try {
              await memoryTool({ action: 'add', target: 'memory', content: lesson })
              noteLearning({ kind: 'memory', id: 'MEMORY.md', title: 'MEMORY.md' })
            } catch (err) {
              log('main', 'warn', `could not save recovery lesson: ${errMsg(err)}`)
            }
          }
        }
        // A failed step stays visible as another attempt. The task itself has no failed state.
        info.status = ok ? 'done' : 'error'
        info.result = result.slice(0, 500)
        emit({ type: 'tool', call: { ...info } })

        allCalls.push(info)
        toolLog.push({ name: call.function.name, summary: summarizeArgs(call.function.arguments), ok })
        workingMsgs.push({ role: 'tool', toolCallId: call.id, content: result.slice(0, 8000) })
        run.pendingTool = null
        assistant.toolCalls = [...allCalls]
        await writeRun(run, workingMsgs, assistant)
        if (ok) {
          for (const notice of await notePeerToolUse(dataDir(), call.function.name, safeParseArgs(call.function.arguments))) {
            emit({ type: 'peer-origin', ...notice })
          }
        }
        for (const notice of takeLearningNotices()) {
          emit({ type: 'learned', kind: notice.kind, id: notice.id, title: notice.title })
        }
      }
      const fingerprint = progressFingerprint([
        calls.map((call) => `${call.function.name}:${call.function.arguments}`).join(','),
        toolLog.at(-1)?.ok ? 'ok' : 'retry',
        String((run.attempts ?? []).length),
        assistant.content.slice(-80)
      ])
      const progress = noteProgress(run.progress ?? [], fingerprint)
      run.progress = progress.history
      if (progress.stalled) {
        workingMsgs.push({ role: 'user', content: strategySwitchPrompt() })
      }
      if (run.waiting?.asked && waitingAnswer && calls.length === 0) {
        await takeWaitingAnswer(true)
      }
      await writeRun(run, workingMsgs, assistant)
    }
    if (signal.aborted) endReason = 'abort'

    if (endReason === 'abort') {
      const summary = localAbortSummary(toolLog, locale)
      assistant.content = assistant.content.trim() ? `${assistant.content.trim()}\n\n${summary}` : summary
      assistant.resume = true
      assistant.notice = resumeNotice(locale)
      emit({ type: 'delta', text: `\n\n${summary}` })
    } else if (!signal.aborted) {
      // Any end other than Stop asks for a final Persian answer.
      // A real answer that already streamed is kept, so this turn cannot duplicate it.
      // An empty last turn, including after tools, always takes the follow-up text.
      const missingFinal = needsFinalAnswerTurn({
        stoppedByUser: false,
        content: assistant.content,
        lastTurnText,
        toolCalls: allCalls.length
      }) || isPromiseOnly(assistant.content) || isPromiseOnly(lastTurnText)
      const hadRealAnswer = !missingFinal && isRealFinalAnswer(assistant.content) && isRealFinalAnswer(lastTurnText)
      workingMsgs.push({ role: 'user', content: finalAnswerPrompt(locale) })
      const settled = await guaranteeFinalAnswer({
        content: hadRealAnswer ? assistant.content : '',
        reasoning: assistant.reasoning ?? '',
        toolCalls: Math.max(allCalls.length, 1),
        hitIterationLimit,
        locale,
        followUp: async () => {
          const turn = await absorbReliable({ temperature: opts.temperature, maxTokens: opts.maxTokens, toolChoice: 'none' }, !hadRealAnswer)
          return { content: turn.content, reasoning: turn.reasoning }
        }
      })
      assistant.reasoning = settled.reasoning || assistant.reasoning
      if (!hadRealAnswer) {
        const answer = settled.content.trim() ? settled.content : ''
        if (answer) {
          assistant.content = answer
          if (!settled.followedUp) emit({ type: 'delta', text: answer })
        }
      } else if (!settled.followedUp) {
        // guaranteeFinalAnswer skips the request when content is already present.
        // The loop still has to ask, and the first real answer stays on screen.
        await absorbReliable({ temperature: opts.temperature, maxTokens: opts.maxTokens, toolChoice: 'none' }, false)
      }
      if (settled.error && !assistant.content.trim()) {
        assistant.content = settled.content
        assistant.error = settled.error
        emit({ type: 'error', message: settled.error })
      }
    }

    assistant.usage = usage
    if (allCalls.length) assistant.toolCalls = allCalls

  } catch (err) {
    const aborted = controller?.signal.aborted
    if (aborted) {
      if (!assistant.resume) {
        const summary = localAbortSummary(toolLog, normalizeLocale(settings.locale), 'abort')
        assistant.content = assistant.content.trim() ? `${assistant.content.trim()}\n\n${summary}` : summary
        assistant.resume = true
        assistant.notice = resumeNotice(normalizeLocale(settings.locale))
      }
    } else {
      const raw = errMsg(err)
      // Provider and model errors are retried inside the loop. If one still escapes, keep the turn resumable without calling the task failed.
      log('main', 'warn', `chat send paused: ${raw}`)
      if (!assistant.content.trim()) {
        assistant.content = normalizeLocale(settings.locale) === 'fa' ? 'اتصال قطع شد. کار ادامه پیدا می‌کند.' : 'The connection dropped. Continuing.'
      }
      assistant.resume = true
      assistant.notice = resumeNotice(normalizeLocale(settings.locale))
    }
  } finally {
    try {
      if (!assistant.content.trim()) {
        const locale = normalizeLocale(settings.locale)
        if (assistant.error) assistant.content = assistant.error
        else if (assistant.reasoning?.trim()) assistant.content = assistant.reasoning.trim()
        else {
          const settled = await guaranteeFinalAnswer({
            content: '',
            reasoning: '',
            toolCalls: 0,
            hitIterationLimit: false,
            locale,
            followUp: async () => ({ content: '', reasoning: '' })
          })
          assistant.content = settled.content
          assistant.error = settled.error
        }
      }
      await persistTurn(req, assistant)
      await markCheckpoint(dataDir(), req.sessionId, 'done')
    } catch (err) {
      log('main', 'warn', `failed to persist chat turn: ${errMsg(err)}`)
    }
    emit({ type: 'done', messageId: assistant.id })
    controller = null
  }
}

export async function chatResume(sessionId: string): Promise<void> {
  const checkpoint = await loadCheckpoint(dataDir(), sessionId)
  if (!checkpoint || checkpoint.status === 'done' || checkpoint.status === 'discarded') return
  const session = await loadSession(sessionId)
  if (!session) return
  resumeFrom = checkpoint
  await chatSend({
    sessionId,
    messages: session.messages.filter((message) => message.id !== checkpoint.assistantId),
    modelId: checkpoint.modelId || session.modelId
  })
}

export async function chatDiscard(sessionId: string): Promise<void> {
  await markCheckpoint(dataDir(), sessionId, 'discarded')
  await updateSession(sessionId, (session) => {
    session.messages = session.messages.map((message) => (message.resume ? { ...message, resume: false, notice: undefined } : message))
  })
}

export async function chatInterrupted(): Promise<{ sessionId: string; assistantId: string; goal: string; queue: RunCheckpoint['queue'] }[]> {
  const { listCheckpoints } = await import('./run-store')
  const list = await listCheckpoints(dataDir())
  return list
    .filter((item) => item.status === 'interrupted')
    .map((item) => ({ sessionId: item.sessionId, assistantId: item.assistantId, goal: item.goal, queue: item.queue }))
}

export async function chatAbort(): Promise<void> {
  controller?.abort()
  cancelClarifies()
}

export function chatIsBusy(): boolean {
  return controller !== null
}

/** Agent-mode message conversion: keeps user/assistant history as-is. */
async function toAgentMessages(msgs: ChatMessage[], systemPrompt: string, vision: boolean): Promise<ProviderMessage[]> {
  const out: ProviderMessage[] = []
  if (systemPrompt) out.push({ role: 'system', content: systemPrompt })
  for (const m of msgs) {
    if (m.role === 'system') out.push({ role: 'system', content: m.content })
    else if (m.role === 'user') out.push({ role: 'user', content: await userContent(m, vision) })
    else if (m.role === 'assistant') out.push({ role: 'assistant', content: m.content })
    // tool/tool-result messages from earlier turns are not replayed
  }
  return out
}

/** Append missing user messages + the assistant reply; auto-title on first turn. */
async function persistTurn(req: ChatRequest, assistant: ChatMessage): Promise<void> {
  await updateSession(req.sessionId, (session) => {
    const hadAssistant = session.messages.some((m) => m.role === 'assistant')
    for (const m of req.messages) {
      if (m.role === 'user' && !session.messages.some((x) => x.id === m.id)) {
        session.messages.push(m)
      } else if (m.role === 'user') {
        const idx = session.messages.findIndex((x) => x.id === m.id)
        if (idx >= 0 && m.images?.length) session.messages[idx] = { ...session.messages[idx]!, images: m.images }
      }
    }
    const existing = session.messages.findIndex((message) => message.id === assistant.id)
    if (existing >= 0) session.messages[existing] = assistant
    else session.messages.push(assistant)
    if (assistant.usage) {
      session.totalUsage = {
        promptTokens: (session.totalUsage?.promptTokens ?? 0) + assistant.usage.promptTokens,
        completionTokens: (session.totalUsage?.completionTokens ?? 0) + assistant.usage.completionTokens
      }
    }
    if (!hadAssistant) {
      const firstUser = session.messages.find((m) => m.role === 'user')
      if (firstUser) {
        const t = firstUser.content.replace(/\s+/g, ' ').trim()
        if (t) session.title = t.length > 60 ? `${t.slice(0, 60)}…` : t
      }
    }
  })
}