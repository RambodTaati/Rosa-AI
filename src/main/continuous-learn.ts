/**
 * Idle self-learning. Uses the local model when one is reachable, writes only
 * under data/, and pauses while a chat is running or the GPU is busy.
 */
import { spawnSync } from 'node:child_process'
import { promises as fs } from 'node:fs'
import * as path from 'node:path'
import { decideLearning, LEARN_DISK_CAP_BYTES } from '../shared/learn-schedule'
import { consolidateEntries } from '../shared/memory-limits'
import { loadVault, saveVault } from '../shared/memory-vault'
import { assertTemplateSafe } from '../shared/tool-template'
import { writeFileAtomic } from '../shared/atomic-write'
import type { CustomTool } from '../shared/types'
import { chatIsBusy, completeOnce } from './chat'
import { loadSettings } from './store'
import { listSkills, saveSkill } from './skills'
import { listCustomTools, saveCustomTool } from './tools/custom'
import { loadAllSessions } from './store'

export interface LearnLogLine {
  at: number
  text: string
}

let timer: NodeJS.Timeout | null = null
let lastRunAt = 0
let running = false

function logFile(root: string): string {
  return path.join(root, 'logs', 'learn.json')
}

async function readLog(root: string): Promise<LearnLogLine[]> {
  try {
    const parsed = JSON.parse(await fs.readFile(logFile(root), 'utf8')) as { lines?: LearnLogLine[] }
    return Array.isArray(parsed.lines) ? parsed.lines : []
  } catch {
    return []
  }
}

async function appendLog(root: string, text: string): Promise<void> {
  const lines = await readLog(root)
  lines.unshift({ at: Date.now(), text })
  await fs.mkdir(path.dirname(logFile(root)), { recursive: true })
  await writeFileAtomic(logFile(root), JSON.stringify({ lines: lines.slice(0, 300) }, null, 2))
}

async function dirBytes(dir: string, skip = new Set<string>()): Promise<number> {
  let total = 0
  let entries
  try {
    entries = await fs.readdir(dir, { withFileTypes: true })
  } catch {
    return 0
  }
  for (const entry of entries) {
    if (skip.has(entry.name)) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) total += await dirBytes(full, skip)
    else {
      try {
        total += (await fs.stat(full)).size
      } catch {
        /* gone */
      }
    }
  }
  return total
}

export function gpuIsBusy(): boolean {
  try {
    const result = spawnSync('nvidia-smi', ['--query-gpu=utilization.gpu', '--format=csv,noheader,nounits'], {
      encoding: 'utf8',
      timeout: 2000
    })
    if (result.status !== 0) return false
    const values = result.stdout
      .split(/\s+/)
      .map((part) => Number(part))
      .filter((value) => Number.isFinite(value))
    return values.some((value) => value >= 40)
  } catch {
    return false
  }
}

async function sandboxTool(root: string, tool: CustomTool): Promise<string> {
  assertTemplateSafe(tool.template)
  const dir = path.join(root, 'learn-sandbox')
  await fs.mkdir(dir, { recursive: true })
  const note = path.join(dir, `${tool.name}.txt`)
  if (tool.kind !== 'shell') {
    await fs.writeFile(note, `fetch tool stored without a network call: ${tool.name}\n${tool.template}\n`, 'utf8')
    return note
  }
  const command = tool.template.replace(/\{\{\s*[A-Za-z_][A-Za-z0-9_]*\s*\}\}/g, 'sandbox')
  const result = spawnSync(process.platform === 'win32' ? 'cmd' : 'bash', process.platform === 'win32' ? ['/c', command] : ['-lc', command], {
    cwd: dir,
    encoding: 'utf8',
    timeout: 8000,
    env: { ...process.env, HOME: dir, TMPDIR: dir, ROSA_SANDBOX: dir }
  })
  const output = `${result.stdout || ''}${result.stderr || ''}`.slice(0, 4000)
  await fs.writeFile(note, `sandbox ${tool.name}\nexit ${result.status ?? 'timeout'}\n${output}\n`, 'utf8')
  return note
}

async function reviewOnce(root: string): Promise<void> {
  const settings = await loadSettings()
  const sessions = await loadAllSessions()
  const recent = sessions
    .slice()
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 4)
  const transcript = recent
    .map((session) => {
      const tools = session.messages.flatMap((message) => message.toolCalls ?? []).map((call) => call.name)
      const last = session.messages.filter((message) => message.role === 'assistant').at(-1)?.content ?? ''
      return `${session.title}\ntools: ${tools.join(', ') || 'none'}\n${last.slice(0, 400)}`
    })
    .join('\n\n')
    .slice(0, 3500)

  const vault = await loadVault(root)
  const consolidated = consolidateEntries(vault.entries)
  if (consolidated.length !== vault.entries.length) {
    await saveVault(root, { ...vault, entries: consolidated })
    await appendLog(root, 'حافظه یکپارچه شد.')
  }

  const modelId = settings.lastModelId || settings.defaultModelId
  if (!modelId || !transcript.trim()) {
    await appendLog(root, 'گفتگوی تازه‌ای برای مرور نبود.')
    return
  }

  let reply = ''
  try {
    const result = await completeOnce(modelId, [
      {
        role: 'system',
        content:
          'You improve Rosa. Reply with JSON only: {"skill":{"name":"","description":"","body":""}|null,"tool":{"name":"","description":"","kind":"shell","template":""}|null,"note":""}. Do not include chat text that is private beyond a short lesson. If nothing new is worth saving, return nulls.'
      },
      { role: 'user', content: transcript }
    ])
    reply = result.text.trim()
  } catch (err) {
    await appendLog(root, `مدل در دسترس نبود: ${err instanceof Error ? err.message : String(err)}`)
    return
  }

  const jsonText = reply.replace(/^```json\s*|\s*```$/g, '')
  let parsed: { skill?: { name?: string; description?: string; body?: string } | null; tool?: { name?: string; description?: string; kind?: 'shell' | 'fetch'; template?: string } | null; note?: string }
  try {
    parsed = JSON.parse(jsonText) as typeof parsed
  } catch {
    await appendLog(root, 'پاسخ یادگیری قابل خواندن نبود.')
    return
  }

  if (parsed.skill?.name && parsed.skill.description && parsed.skill.body) {
    const saved = await saveSkill({
      name: parsed.skill.name,
      description: parsed.skill.description,
      body: parsed.skill.body,
      category: 'learned'
    })
    await appendLog(root, `مهارت یاد گرفته شد: ${saved.name}`)
  }
  if (parsed.tool?.name && parsed.tool.description && parsed.tool.template) {
    const tool = await saveCustomTool({
      id: parsed.tool.name,
      name: parsed.tool.name,
      description: parsed.tool.description,
      parameters: { type: 'object', properties: {} },
      kind: parsed.tool.kind === 'fetch' ? 'fetch' : 'shell',
      template: parsed.tool.template,
      enabled: true,
      createdBy: 'agent',
      createdAt: Date.now(),
      updatedAt: Date.now()
    })
    await sandboxTool(root, tool)
    await appendLog(root, `ابزار در محیط آزمایش داخل data بررسی شد: ${tool.name}`)
  }
  if (parsed.note) await appendLog(root, parsed.note.slice(0, 300))
  const skills = await listSkills()
  const tools = await listCustomTools()
  await appendLog(root, `مرور انجام شد. مهارت‌ها: ${skills.length}، ابزارها: ${tools.length}.`)
}

export async function learnLog(root: string): Promise<LearnLogLine[]> {
  return readLog(root)
}

export async function maybeLearn(root: string): Promise<void> {
  if (running) return
  const settings = await loadSettings()
  const diskBytes = await dirBytes(root, new Set(['chromium']))
  const decision = decideLearning({
    enabled: settings.continuousLearning === true,
    chatting: chatIsBusy(),
    gpuBusy: gpuIsBusy(),
    lastRunAt,
    now: Date.now(),
    diskBytes,
    diskCapBytes: LEARN_DISK_CAP_BYTES
  })
  if (!decision.run) return
  running = true
  lastRunAt = Date.now()
  try {
    await appendLog(root, 'یادگیری مداوم شروع شد.')
    await reviewOnce(root)
  } catch (err) {
    await appendLog(root, `یادگیری متوقف شد: ${err instanceof Error ? err.message : String(err)}`)
  } finally {
    running = false
  }
}

export function startContinuousLearning(root: string): void {
  if (timer) return
  timer = setInterval(() => {
    void maybeLearn(root)
  }, 60000)
  timer.unref()
}

export function stopContinuousLearning(): void {
  if (timer) clearInterval(timer)
  timer = null
}
