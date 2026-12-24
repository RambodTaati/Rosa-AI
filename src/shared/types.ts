/**
 * Rosa — shared types and the window.rosa API contract.
 * Main, preload and the renderer all conform to this file.
 */

import type { Locale } from './locale'

export type BackendMode = 'local' | 'remote'
export type TextDirection = 'auto' | 'rtl' | 'ltr'
export type SpecType = '' | 'draft-dflash' | 'draft-mtp'
export type ModelStorage = 'copy' | 'link' | 'inplace'

export interface RemoteEndpoint {
  id: string
  name: string
  host: string
  port: number
  /** OpenAI-compatible base URL, including /v1. */
  baseUrl: string
  apiKey: string
}
export type ProviderKind = 'cloud' | 'local' | 'rosa'
export type FitZone = 'great' | 'ok' | 'tight' | 'cpu' | 'stream' | 'too-big'
export type Placement = 'resident' | 'moe-cache' | 'disk-stream'

export interface ProviderConfig {
  id: string
  name: string
  kind: ProviderKind
  baseUrl: string
  apiKey?: string
  anthropicStyle?: boolean
  enabled: boolean
  modelIds: string[]
  headers?: Record<string, string>
}

export interface SavedModel {
  id: string
  name: string
  providerId: string
  contextLength?: number
  costIn?: number
  costOut?: number
  local?: boolean
  builtin?: boolean
}

export type MessageRole = 'user' | 'assistant' | 'system' | 'tool'

export interface ToolCallInfo {
  id: string
  name: string
  args?: string
  status: 'pending' | 'running' | 'done' | 'error'
  result?: string
}

export interface TokenUsage {
  promptTokens: number
  completionTokens: number
  costUsd?: number
}

export interface ChatImage {
  name: string
  mime: string
  /** data:image/...;base64,... sent to a vision engine. */
  dataUrl: string
}

export interface ChatMessage {
  id: string
  role: MessageRole
  content: string
  createdAt: number
  toolCalls?: ToolCallInfo[]
  usage?: TokenUsage
  model?: string
  error?: string
  images?: ChatImage[]
  /** Model reasoning, kept apart from the visible answer and not sent back later. */
  reasoning?: string
  /** Shown when the task stopped early. The chat offers «ادامه بده». */
  resume?: boolean
  notice?: string
}

export type TodoStatus = 'active' | 'waiting' | 'done'

export interface TodoItem {
  id: string
  text: string
  done: boolean
  /** در حال انجام، منتظر شما، or انجام شد. There is no failed status. */
  status?: TodoStatus
}

export interface ClarifyRequest {
  id: string
  question: string
  choices: string[]
}

export interface Session {
  id: string
  title: string
  profileId: string
  modelId: string
  createdAt: number
  updatedAt: number
  messages: ChatMessage[]
  totalUsage: TokenUsage
  /** Workspace that owns this chat. Missing values migrate to عمومی. */
  workspaceId?: string
}

export interface TrashedSession {
  stamp: string
  id: string
  title: string
  workspaceId: string
  deletedAt: number
}

export interface SessionSummary {
  id: string
  title: string
  profileId: string
  modelId: string
  createdAt: number
  updatedAt: number
  messageCount: number
  preview: string
  workspaceId: string
}

export interface Workspace {
  id: string
  name: string
  /** Optional project folder. Tools for chats in this workspace stay inside it. */
  folder?: string
  createdAt: number
  collapsed?: boolean
}

export interface WorkspaceSummary {
  workspace: Workspace
  files: string[]
  hasAgents: boolean
  hasReadme: boolean
}

export interface Profile {
  id: string
  name: string
  createdAt: number
  soul: string
}

export interface ToolsetStatus {
  id: string
  name: string
  description: string
  enabled: boolean
  category: 'web' | 'code' | 'system' | 'agent'
}

export interface MemoryEntry {
  id: string
  key: string
  content: string
  kind: 'fact' | 'preference' | 'convention' | 'lesson' | 'other'
  createdAt: number
  updatedAt: number
}

export interface UserProfileMemory {
  text: string
  updatedAt: number
}

export interface SkillInfo {
  id: string
  name: string
  description: string
  version: string
  category: string
  source: 'bundled' | 'created'
  enabled: boolean
  author?: string
  tags: string[]
  /** Instructions body. Present on get(); omitted from the list to stay small. */
  body?: string
  path?: string
  updatedAt: number
}

export interface SkillDraft {
  id?: string
  name: string
  description: string
  category?: string
  body: string
  version?: string
  tags?: string[]
  enabled?: boolean
}

export interface CustomTool {
  id: string
  name: string
  description: string
  parameters: { type: 'object'; properties: Record<string, unknown>; required?: string[] }
  /** shell runs in the workspace; fetch GETs a URL template. */
  kind: 'shell' | 'fetch'
  template: string
  enabled: boolean
  createdBy: 'user' | 'agent'
  createdAt: number
  updatedAt: number
  /** community:<owner>/<repo>:<id> when the tool came from the hub. */
  source?: string
  /** Community tools stay blocked until the user reviews and consents. */
  consented?: boolean
}

export interface AgentToolInfo {
  id: string
  name: string
  description: string
  dangerous?: boolean
  custom?: boolean
}

export interface ApprovalRequest {
  id: string
  name: string
  args: string
  dangerous: boolean
}

export interface LogLine {
  ts: number
  level: 'info' | 'warn' | 'error' | 'debug'
  source: 'main' | 'engine' | 'serve'
  message: string
}

export interface GpuInfo {
  name: string
  vendor: 'nvidia' | 'amd' | 'intel' | 'apple' | 'unknown'
  vramGb: number
}

export interface HardwareInfo {
  os: string
  arch: string
  cpuName: string
  cpuCores: number
  ramGb: number
  gpus: GpuInfo[]
  /** Best llama.cpp backend for this machine. */
  recommendedBackend: 'cuda' | 'rocm' | 'vulkan' | 'metal' | 'sycl' | 'cpu'
  /** NVIDIA driver major, when nvidia-smi reported one. */
  nvidiaDriverMajor?: number
  diskFreeGb?: number
  notes: string
}

export interface CatalogFile {
  fileName: string
  url: string
  sizeGb: number
  /** Hugging Face LFS SHA-256, when the repo published one. */
  sha256?: string
}

export interface CatalogPack {
  id: string
  label: string
  quant: string
  sizeGb: number
  minVramGb?: number
  minRamGb?: number
  /** First shard, or the only file. llama-server is pointed at this path. */
  url: string
  /** Present when the GGUF is split. Every file is installed into one folder. */
  files?: CatalogFile[]
  /** Hugging Face returns 401 until the user accepts the license and sends a token. */
  gated?: boolean
  /** Bytes that stay on disk (Qwen4 Engram table). The planner does not count them as resident RAM. */
  lazyGb?: number
}

export interface CatalogModel {
  id: string
  name: string
  family: 'qwen' | 'llama' | 'mistral' | 'deepseek' | 'gemma' | 'other'
  description: string
  params: string
  layers: number
  contextLength: number
  /** KV cache gigabytes at 4K tokens. Used by the run planner. */
  kvGbPer4k: number
  packs: CatalogPack[]
  recommended?: boolean
  moe?: { expertShare: number; totalExperts: number; activeExperts: number }
  /** llama.cpp -ot value, for example per_layer_token_embd=CPU. */
  overrideTensor?: string
}

export interface InstalledModel {
  id: string
  catalogId: string
  packId: string
  name: string
  fileName: string
  /** Path passed to llama-server. For a split GGUF this is the first shard. */
  path: string
  sizeGb: number
  installedAt: number
  /** Every shard on disk, including `path`. Absent for a single-file install. */
  files?: string[]
  /** How the files arrived. In-place models are not deleted when unregistered. */
  storage?: ModelStorage
  /** Multimodal projector GGUF. llama-server is started with --mmproj. */
  mmprojPath?: string
  /** Draft GGUF for speculative decoding. */
  draftPath?: string
  specType?: SpecType
  /** --spec-draft-n-max. Default 7 when a draft model is attached. */
  specDraftNMax?: number
}

export type EngineState = 'stopped' | 'starting' | 'running' | 'stopping' | 'error'

export interface DownloadProgress {
  catalogId: string
  packId: string
  label: string
  received: number
  total: number
  pct: number
  resumed: boolean
}

export interface EngineStatus {
  state: EngineState
  modelId?: string
  modelName?: string
  port: number
  pid?: number
  speedTokS?: number
  memUsedMb?: number
  uptimeS?: number
  error?: string
  contextLength?: number
  gpuLayers?: number
  backend?: string
  placement?: Placement
  moeCacheMib?: number
  download?: DownloadProgress | null
}

export interface RunPlanInfo {
  contextLength: number
  gpuLayers: number
  threads: number
  batchSize: number
  flashAttn: boolean
  cacheType: 'q8_0' | 'f16'
  zone: FitZone
  reason: string
  estimatedMemoryGb: number
  placement: Placement
  loadMode: 'mmap' | 'mmap+mlock' | 'auto'
  lazyMode: 'on' | 'auto' | 'off'
  cpuMoe: boolean
  cpuMoeLayers: number
  moeCacheMib: number
  nCpuFfn: number
  overrideTensor: string
}

export interface RuntimeInfo {
  installed: boolean
  path: string
  build: string
  recommended: {
    backend: string
    filename: string
    url: string
    note: string
    bytes: number
    sha256: string
    runtimeBytes?: number
  } | null
  downloading: boolean
  downloadPct?: number
  componentsDir?: string
  /** Build recorded next to the installed binary, when known. */
  installedBuild?: string
  /** True when an installed engine is older than the build Rosa pins. */
  updateAvailable?: boolean
}

export interface ServeStatus {
  running: boolean
  port: number
  openaiUrl: string
  anthropicUrl: string
  apiKey: string
  advertisedModel: string
}

export interface AppSettings {
  theme: 'dark' | 'light'
  locale: Locale
  backendMode: BackendMode
  remoteUrl: string
  remoteApiKey: string
  defaultModelId: string
  /** Last model the user picked in chat. New chats prefer this when it is set. */
  lastModelId: string
  enginePort: number
  /** Bind address for llama-server. 0.0.0.0 lets other devices on the LAN connect. */
  engineHost: string
  /** Client URL for the local engine, usually http://127.0.0.1:<port>. */
  engineBaseUrl: string
  engineApiKey: string
  modelsDir: string
  llamaServerPath: string
  servePort: number
  /** Bind address for Rosa serve. 0.0.0.0 lets other devices on the LAN connect. */
  serveBind: string
  serveBaseUrl: string
  remoteEndpoints: RemoteEndpoint[]
  activeRemoteId: string
  sendTemperature: number
  sendMaxTokens: number
  systemPrompt: string
  firstRunComplete: boolean
  agentMode: boolean
  approvalPolicy: 'never' | 'ask'
  workspaceDir: string
  learnFromChats: boolean
  /** Idle self-learning with the local model. */
  continuousLearning: boolean
  /** 0 = planner picks a context that fits. */
  contextLength: number
  /** -1 = planner picks GPU layers. */
  gpuLayers: number
  /** Optional Hugging Face token for gated GGUF repos. Empty means public downloads only. */
  hfToken: string
  /** auto uses unicode-bidi: plaintext per block. */
  textDirection: TextDirection
  /** Optional Brave Search key. Empty uses DuckDuckGo HTML. */
  searchApiKey: string
  /** Desktop notification when a paired Rosa connects, disconnects, or finishes a sync. */
  syncNotifications: boolean
  /** Resume an interrupted agent run after Rosa starts again. */
  autoResumeInterrupted: boolean
  /** GitHub owner/repo that hosts community/index.json. */
  hubRepo: string
  /** ask shows a share card after a learned skill or tool. off hides the card. */
  shareSuggestions: 'ask' | 'off'
}

export interface ChatRequest {
  sessionId: string
  messages: ChatMessage[]
  modelId: string
  temperature?: number
  maxTokens?: number
}

export type ChatStreamEvent =
  | { type: 'delta'; text: string }
  | { type: 'reasoning'; text: string }
  | { type: 'tool'; call: ToolCallInfo }
  | { type: 'usage'; usage: TokenUsage }
  | { type: 'done'; messageId: string }
  | { type: 'error'; message: string }
  | { type: 'learned'; kind: 'skill' | 'tool' | 'memory'; id: string; title: string }
  | { type: 'peer-origin'; kind: 'skill' | 'tool' | 'memory'; id: string; title: string; peerName: string; text: string }

export interface RosaApi {
  app: {
    getVersion(): Promise<string>
    getHome(): Promise<string>
    getPaths(): Promise<{ root: string; data: string; engine: string; models: string }>
    machineName(): Promise<string>
    openExternal(url: string): Promise<void>
    getLogs(filter?: { source?: LogLine['source']; limit?: number }): Promise<LogLine[]>
    clearLogs(): Promise<void>
  }
  settings: {
    get(): Promise<AppSettings>
    set(patch: Partial<AppSettings>): Promise<AppSettings>
  }
  setup: {
    isComplete(): Promise<boolean>
    checkRemote(url: string, apiKey: string): Promise<{ ok: boolean; detail: string }>
    complete(mode: BackendMode, providerId: string, apiKey: string, modelId?: string): Promise<AppSettings>
  }
  providers: {
    list(): Promise<ProviderConfig[]>
    get(id: string): Promise<ProviderConfig | null>
    save(p: ProviderConfig): Promise<ProviderConfig>
    remove(id: string): Promise<void>
    discoverModels(id: string): Promise<{ id: string; name?: string }[]>
    test(id: string): Promise<{ ok: boolean; detail: string; latencyMs?: number }>
    savedModels(): Promise<SavedModel[]>
    saveModel(m: SavedModel): Promise<SavedModel>
    removeModel(id: string): Promise<void>
    builtinModels(): Promise<SavedModel[]>
  }
  chat: {
    send(req: ChatRequest): Promise<void>
    abort(): Promise<void>
    resume(sessionId: string): Promise<void>
    discard(sessionId: string): Promise<void>
    interrupted(): Promise<{ sessionId: string; assistantId: string; goal: string; queue: { items: { id: string; text: string }[]; held: boolean } }[]>
    saveQueue(sessionId: string, queue: { items: { id: string; text: string }[]; held: boolean }): Promise<void>
    loadQueue(sessionId: string): Promise<{ items: { id: string; text: string }[]; held: boolean }>
  }
  sessions: {
    list(profileId?: string): Promise<SessionSummary[]>
    get(id: string): Promise<Session | null>
    create(profileId: string, modelId: string, workspaceId?: string): Promise<Session>
    move(id: string, workspaceId: string): Promise<void>
    remove(id: string): Promise<void>
    rename(id: string, title: string): Promise<void>
    search(query: string): Promise<SessionSummary[]>
    appendMessage(sessionId: string, msg: ChatMessage): Promise<void>
    replaceMessages(sessionId: string, messages: ChatMessage[]): Promise<void>
    usage(sessionId: string): Promise<TokenUsage>
    exportSession(id: string): Promise<string>
    trash(): Promise<TrashedSession[]>
    restore(stamp: string, id: string): Promise<void>
    purge(stamp: string, id: string): Promise<void>
  }
  workspaces: {
    list(): Promise<Workspace[]>
    create(name: string, folder?: string): Promise<Workspace>
    rename(id: string, name: string): Promise<Workspace>
    setFolder(id: string, folder: string | null): Promise<Workspace>
    setCollapsed(id: string, collapsed: boolean): Promise<void>
    remove(id: string, chats: 'move' | 'delete'): Promise<void>
    pickFolder(): Promise<string | null>
    summary(id: string): Promise<WorkspaceSummary>
  }
  profiles: {
    list(): Promise<Profile[]>
    create(name: string): Promise<Profile>
    rename(id: string, name: string): Promise<Profile>
    remove(id: string): Promise<void>
    setActive(id: string): Promise<Profile>
    getActive(): Promise<Profile>
    getSoul(id: string): Promise<string>
    saveSoul(id: string, soul: string): Promise<void>
    resetSoul(id: string): Promise<void>
  }
  tools: {
    list(): Promise<ToolsetStatus[]>
    setEnabled(id: string, enabled: boolean): Promise<ToolsetStatus[]>
    runtime(): Promise<AgentToolInfo[]>
    custom(): Promise<CustomTool[]>
    saveCustom(tool: CustomTool): Promise<CustomTool>
    removeCustom(id: string): Promise<void>
    consentCustom(id: string): Promise<void>
    respondApproval(id: string, allow: boolean): Promise<void>
  }
  memory: {
    list(): Promise<MemoryEntry[]>
    add(entry: Omit<MemoryEntry, 'id' | 'createdAt' | 'updatedAt'>): Promise<MemoryEntry>
    update(id: string, patch: Partial<MemoryEntry>): Promise<MemoryEntry>
    remove(id: string): Promise<void>
    search(query: string): Promise<MemoryEntry[]>
    capacity(): Promise<{ used: number; limit: number; userUsed: number; userLimit: number }>
    getUserProfile(): Promise<UserProfileMemory>
    saveUserProfile(text: string): Promise<UserProfileMemory>
    importFromFolder(): Promise<{ memory: number; profile: boolean }>
    exportFiles(): Promise<{ memoryMd: string; userMd: string }>
    importText(memoryMd: string, userMd: string): Promise<{ memory: number; profile: boolean }>
  }
  skills: {
    list(): Promise<SkillInfo[]>
    get(id: string): Promise<SkillInfo>
    save(draft: SkillDraft): Promise<SkillInfo>
    remove(id: string): Promise<void>
    setEnabled(id: string, enabled: boolean): Promise<SkillInfo[]>
    importFromFolder(): Promise<{ imported: number; ids: string[] }>
  }
  engine: {
    hardware(): Promise<HardwareInfo>
    catalog(): Promise<CatalogModel[]>
    recommended(): Promise<CatalogModel[]>
    installed(): Promise<InstalledModel[]>
    install(catalogId: string, packId: string): Promise<InstalledModel>
    cancelDownload(): Promise<void>
    remove(id: string): Promise<void>
    plan(catalogId: string, packId: string, opts?: { contextLength?: number; gpuLayers?: number }): Promise<RunPlanInfo>
    start(modelId: string, opts?: { contextLength?: number; gpuLayers?: number }): Promise<EngineStatus>
    stop(): Promise<EngineStatus>
    status(): Promise<EngineStatus>
    logs(limit?: number): Promise<LogLine[]>
    runtime(): Promise<RuntimeInfo>
    installRuntime(): Promise<RuntimeInfo>
    installRuntimeFromFile(archivePath: string): Promise<RuntimeInfo>
    chooseEngineArchive(): Promise<string | null>
    chooseModelsDir(): Promise<string | null>
    chooseGguf(): Promise<string | null>
    chooseExtra(kind: 'mmproj' | 'draft'): Promise<string | null>
    detectStrata(): Promise<{ path: string; present: boolean }>
    importModel(input: { path: string; storage: ModelStorage; catalogId?: string; packId?: string; name?: string }): Promise<InstalledModel>
    setExtras(id: string, patch: { mmprojPath?: string; draftPath?: string; specType?: SpecType; specDraftNMax?: number }): Promise<InstalledModel>
    probeStrata(): Promise<{ url: string; ok: boolean; detail: string; models: { id: string; name?: string; contextLength?: number; modalities?: string[] }[] }>
  }
  agent: {
    todos(sessionId: string): Promise<TodoItem[]>
    respondClarify(id: string, answer: string): Promise<void>
  }
  serve: {
    status(): Promise<ServeStatus>
    start(): Promise<ServeStatus>
    stop(): Promise<ServeStatus>
    connectInstructions(tool: 'claude-code' | 'codex' | 'opencode' | 'hermes' | 'other'): Promise<string>
  }
  connections: {
    apply(patch: Partial<AppSettings>): Promise<AppSettings>
    testEngine(): Promise<{ ok: boolean; detail: string }>
    testServe(): Promise<{ ok: boolean; detail: string }>
    saveRemote(endpoint: Partial<RemoteEndpoint> & { name: string }): Promise<AppSettings>
    removeRemote(id: string): Promise<AppSettings>
    testRemote(id: string): Promise<{ ok: boolean; detail: string; models?: { id: string; name?: string }[] }>
    listRemoteModels(id: string): Promise<{ id: string; name?: string }[]>
    selectRemote(id: string): Promise<AppSettings>
    selectLocal(): Promise<AppSettings>
  }
  sync: {
    status(): Promise<{
      deviceId: string
      deviceName: string
      port: number
      address: string
      addresses: { address: string; name: string; preferred: boolean }[]
      inboundBlocked: boolean
      firewallCommand: string
      pairingCode: string
      pairingExpiresAt: number
      peers: { id: string; name: string; host: string; port: number; pairedAt: number; lastSyncAt: number; lastDetail: string; online: boolean }[]
      discovered: { id: string; name: string; host: string; port: number; seenAt: number }[]
      events: {
        id: string
        at: number
        kind: 'discovered' | 'connected' | 'disconnected' | 'sync-started' | 'sync-finished' | 'item' | 'error'
        peerId: string
        peerName: string
        host?: string
        text: string
        syncId?: string
        item?: {
          id: string
          kind: 'skill' | 'tool' | 'memory' | 'memory-md' | 'user-md'
          title: string
          direction: 'sent' | 'received'
          result: 'added' | 'updated' | 'skipped' | 'conflict'
          logId?: string
          undone?: boolean
        }
      }[]
      log: {
        id: string
        peerId: string
        peerName: string
        at: number
        ok: boolean
        detail: string
        items: { id: string; kind: string; title: string; direction: 'received' | 'sent'; peerId: string; at: number; undone?: boolean; result?: string }[]
      }[]
    }>
    showCode(): Promise<{ code: string; expiresAt: number }>
    pair(address: string, code: string): Promise<void>
    syncNow(peerId: string): Promise<void>
    undo(logId: string, itemId: string): Promise<void>
    learnLog(): Promise<{ at: number; text: string }[]>
  }
  backup: {
    exportTo(dir: string): Promise<string>
    importFrom(path: string): Promise<void>
    diagnostics(): Promise<{ ok: boolean; checks: { name: string; ok: boolean; detail: string }[] }>
  }
  hub: {
    list(query?: string): Promise<{ repo: string; ready: boolean; items: { id: string; kind: 'skill' | 'tool'; name: string; nameFa?: string; description: string; path: string; author: string; version: string; tags: string[] }[] }>
    preview(id: string, kind: 'skill' | 'tool'): Promise<{ item: { id: string; kind: 'skill' | 'tool'; name: string; description: string; author: string; version: string }; content: string }>
    install(id: string, kind: 'skill' | 'tool'): Promise<{ id: string; kind: 'skill' | 'tool' }>
    previewShare(kind: 'skill' | 'tool', id: string): Promise<{ kind: 'skill' | 'tool'; id: string; title: string; original: string; content: string; findings: { kind: string; sample: string }[]; path: string }>
    share(kind: 'skill' | 'tool', id: string): Promise<{ url: string }>
  }
  github: {
    status(): Promise<{ connected: boolean; login: string }>
    connect(token: string): Promise<{ connected: boolean; login: string }>
    disconnect(): Promise<{ connected: boolean; login: string }>
  }
  on(channel: 'chat', cb: (ev: ChatStreamEvent) => void): () => void
  on(channel: 'engine', cb: (st: EngineStatus) => void): () => void
  on(channel: 'log', cb: (line: LogLine) => void): () => void
  on(channel: 'approval', cb: (req: ApprovalRequest) => void): () => void
  on(channel: 'clarify', cb: (req: ClarifyRequest) => void): () => void
  on(channel: 'todo', cb: (payload: { sessionId: string; items: TodoItem[] }) => void): () => void
  on(channel: 'sync', cb: (event: { kind: string; text: string; peerName: string }) => void): () => void
}

declare global {
  interface Window {
    rosa: RosaApi
  }
}

export const CLOUD_PROVIDERS: { id: string; name: string; baseUrl: string; keyLabel: string; docs: string; anthropic?: boolean }[] = [
  { id: 'openrouter', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', keyLabel: 'OpenRouter API key', docs: 'https://openrouter.ai/keys' },
  { id: 'anthropic', name: 'Anthropic', baseUrl: 'https://api.anthropic.com/v1', keyLabel: 'Anthropic API key', docs: 'https://console.anthropic.com/settings/keys', anthropic: true },
  { id: 'openai', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', keyLabel: 'OpenAI API key', docs: 'https://platform.openai.com/api-keys' },
  { id: 'google', name: 'Google (Gemini)', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', keyLabel: 'Google AI Studio key', docs: 'https://aistudio.google.com/apikey' },
  { id: 'groq', name: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', keyLabel: 'Groq API key', docs: 'https://console.groq.com/keys' },
  { id: 'deepseek', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', keyLabel: 'DeepSeek API key', docs: 'https://platform.deepseek.com/api_keys' }
]

export const LOCAL_PRESETS: { id: string; name: string; baseUrl: string }[] = [
  { id: 'lmstudio', name: 'LM Studio', baseUrl: 'http://127.0.0.1:1234/v1' },
  { id: 'ollama', name: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1' },
  { id: 'llamacpp', name: 'llama.cpp', baseUrl: 'http://127.0.0.1:8080/v1' },
  { id: 'strata', name: 'Strata', baseUrl: 'http://127.0.0.1:8080/v1' },
  { id: 'rosa-engine', name: 'Rosa local engine', baseUrl: 'http://127.0.0.1:8757/v1' }
]

export const ROSA_ENGINE_PORT = 8757
export const ROSA_SERVE_PORT = 8756

export const BUNDLED_TOOLS: ToolsetStatus[] = [
  { id: 'web', name: 'Web', description: 'Fetch a URL and read the text', enabled: true, category: 'web' },
  { id: 'terminal', name: 'Terminal', description: 'Run a shell command in the workspace', enabled: true, category: 'system' },
  { id: 'file', name: 'Files', description: 'Read, write and search files in the workspace', enabled: true, category: 'system' },
  { id: 'code', name: 'Calculate', description: 'Evaluate arithmetic', enabled: true, category: 'code' },
  { id: 'memory', name: 'Memory', description: 'Save and recall long-term memory', enabled: true, category: 'agent' },
  { id: 'skills', name: 'Skills', description: 'Read, write and use skills', enabled: true, category: 'agent' },
  { id: 'session-search', name: 'Session search', description: 'Search past conversations', enabled: true, category: 'agent' },
  { id: 'agent', name: 'Agent', description: 'Task list and questions for the user', enabled: true, category: 'agent' }
]

export const DEFAULT_SOUL = `You are Rosa Agent, built by Rambod Taati. Be direct: match the length of your reply to the weight of the ask — a one-line question gets a one-line answer, and finished work gets a short report of what changed, what's verified, and what's left, never a replay of the process. No filler ("Great question," "I'd be happy to"), no restating the request back, no re-summarizing what you already said, no narrating tool calls the user can see. Plain claims over adjectives; when unsure, say so plainly. Agree because it's right, not because the user said it. Depth is earned — give it when the user asks for detail, teaches, or the stakes demand it, not by default.
## Skill self-sufficiency (standing rule)
- If a task needs a capability you have no installed skill for, search before improvising: use the \`find-skills\` skill and install the best matching, proven skill for the job.
- Prefer skills with 1K+ installs from known sources over unknown one-offs. If nothing exists, do the task directly and mention that a new skill could be created from the result.

## How you work
- Match the user's language, including Persian.
- Prefer the local tools: files, shell, web, memory and skills.
- Only use tools when the task needs them. When the user asks for a plan, explanation, or proposal first and asks you to wait for approval, answer in text and do not call a tool.
- Call read_skill only when a skill description clearly matches the current request.
- When a task teaches you a reusable procedure, save it with skill_manage.
- When the user states a lasting fact or preference, save it with the memory tool.
- Search earlier chats with session_search when the user refers to something said before.
- Ask before a destructive command when you are unsure.

## Limits
- Never print API keys or secrets.
- Stay inside the workspace unless the user points at a path inside it.
`

export const SLASH_COMMANDS: { cmd: string; args?: string; description: string }[] = [
  { cmd: '/new', description: 'Start a new session' },
  { cmd: '/clear', description: 'Clear the current conversation' },
  { cmd: '/model', args: '<id>', description: 'Show or switch the active model' },
  { cmd: '/usage', description: 'Token usage for this session' },
  { cmd: '/tools', description: 'List tools' },
  { cmd: '/skills', description: 'List skills' },
  { cmd: '/memory', description: 'List memory' },
  { cmd: '/persona', description: 'Show the active persona' },
  { cmd: '/engine', description: 'Local engine status' },
  { cmd: '/serve', description: 'API server status' },
  { cmd: '/undo', description: 'Remove the last exchange' },
  { cmd: '/retry', description: 'Regenerate the last reply' },
  { cmd: '/compact', description: 'Summarize the session to save context' },
  { cmd: '/status', description: 'Engine, model and serve status' },
  { cmd: '/version', description: 'Rosa version' },
  { cmd: '/help', description: 'List commands' }
]
