/**
 * Tools the model can call. Built-ins are gated by toolsets. Custom tools are
 * templates (shell or HTTP), never eval'd JavaScript. Dangerous calls wait
 * for approval when the policy is "ask".
 */
import { spawn } from 'node:child_process'
import { promises as fsp, type Dirent } from 'node:fs'
import * as path from 'node:path'
import type { AgentToolInfo, CustomTool, TodoItem } from '../../shared/types'
import { extractByName } from '../../shared/extract'
import { applySearchReplace, applyUnifiedDiff, looksLikeUnifiedDiff } from '../../shared/patch'
import { resolveSafe } from '../../shared/path-safe'
import { renderToolTemplate } from '../../shared/tool-template'
import { encodePowerShellCommand, flagEchoedCommand } from '../../shared/powershell'
import { writeTextFile } from '../../shared/file-write'
import { powershellEncodedTooLong, shellCommandTooLong } from '../../shared/tool-args'
import { toolErrorResult } from '../../shared/tool-errors'
import { requestApproval } from '../approval'
import { killBackground, listBackground, pollBackground, startBackground } from '../background'
import { requestClarify } from '../clarify'
import { errMsg, log } from '../logger'
import { getUserProfile, memoryTool, searchMemory } from '../memory'
import { noteLearning } from '../learning-bus'
import { getSkill, listSkills, removeSkill, saveSkill } from '../skills'
import { searchSessions } from '../sessions'
import { searchIndexedSessions } from '../session-index'
import { currentLocale, loadCustomTools, loadTools, saveCustomTools } from '../store'

let toolLocale = 'fa'
import { communityToolNeedsConsent } from '../../shared/community'
import { dataDir, workspaceDir } from '../paths'
import { resolveSessionFolder } from '../workspaces'
import { applyTodo } from '../todos'
import { webSearch } from '../web-search'

export interface ToolContext {
  sessionId?: string
}

interface RuntimeTool {
  id: string
  description: string
  dangerous?: boolean
  toolset?: string
  parameters: { type: 'object'; properties: Record<string, unknown>; required?: string[] }
  execute: (args: Record<string, unknown>, ctx: ToolContext) => Promise<string>
}

const MAX_READ = 32 * 1024
const MAX_SHELL = 16 * 1024
const MAX_FETCH = 32 * 1024

async function workspaceRoot(ctx: ToolContext): Promise<string> {
  const root = path.resolve(await resolveSessionFolder(dataDir(), ctx.sessionId, workspaceDir()))
  await fsp.mkdir(root, { recursive: true })
  return root
}

const BUILTIN: RuntimeTool[] = [
  {
    id: 'list_dir',
    toolset: 'file',
    description: 'List files and folders inside the workspace. path "." is the workspace root.',
    parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
    async execute(args, ctx) {
      const root = await workspaceRoot(ctx)
      const abs = resolveSafe(root, String(args.path ?? '.'))
      const entries = await fsp.readdir(abs, { withFileTypes: true })
      const lines: string[] = []
      for (const entry of entries.slice(0, 200)) {
        const st = await fsp.stat(path.join(abs, entry.name)).catch(() => null)
        const kind = entry.isDirectory() ? 'dir' : 'file'
        lines.push(`${entry.name} (${kind}${st && !entry.isDirectory() ? `, ${st.size} bytes` : ''})`)
      }
      if (entries.length > 200) lines.push('… truncated at 200 entries')
      return lines.join('\n') || '(empty directory)'
    }
  },
  {
    id: 'read_file',
    toolset: 'file',
    description: 'Read a text file in the workspace, up to 32KB.',
    parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
    async execute(args, ctx) {
      const root = await workspaceRoot(ctx)
      const abs = resolveSafe(root, String(args.path ?? ''))
      const fh = await fsp.open(abs, 'r')
      try {
        const buf = Buffer.alloc(MAX_READ)
        const { bytesRead } = await fh.read(buf, 0, MAX_READ, 0)
        if (buf.subarray(0, Math.min(bytesRead, 8192)).includes(0)) throw new Error('File looks binary')
        const text = buf.subarray(0, bytesRead).toString('utf8')
        return bytesRead >= MAX_READ ? `${text}\n… [truncated]` : text
      } finally {
        await fh.close()
      }
    }
  },
  {
    id: 'write_file',
    toolset: 'file',
    dangerous: true,
    description:
      'Create or overwrite a text file in the workspace. For a large file, write the first part, then call again with append true for each next part. Do not put file text in a shell command.',
    parameters: {
      type: 'object',
      properties: { path: { type: 'string' }, content: { type: 'string' }, append: { type: 'boolean' } },
      required: ['path', 'content']
    },
    async execute(args, ctx) {
      const root = await workspaceRoot(ctx)
      const abs = resolveSafe(root, String(args.path ?? ''))
      const content = String(args.content ?? '')
      const append = args.append === true
      const chars = await writeTextFile(abs, content, append)
      return append ? `به ${String(args.path)} افزوده شد (${chars} نویسه).` : `فایل ${String(args.path)} نوشته شد (${chars} نویسه).`
    }
  },
  {
    id: 'search_files',
    toolset: 'file',
    description: 'Search text files under a workspace folder. Returns file:line: snippet.',
    parameters: { type: 'object', properties: { pattern: { type: 'string' }, path: { type: 'string' } }, required: ['pattern'] },
    async execute(args, ctx) {
      const root = await workspaceRoot(ctx)
      const start = resolveSafe(root, String(args.path ?? '.'))
      let re: RegExp
      try {
        re = new RegExp(String(args.pattern ?? ''), 'i')
      } catch (err) {
        return toolErrorResult(`invalid regex — ${errMsg(err)}`, toolLocale)
      }
      const hits: string[] = []
      async function walk(dir: string, depth: number): Promise<void> {
        if (hits.length >= 40 || depth > 6) return
        let entries: Dirent[]
        try {
          entries = await fsp.readdir(dir, { withFileTypes: true })
        } catch {
          return
        }
        for (const entry of entries) {
          if (hits.length >= 40) return
          if (entry.name === 'node_modules' || entry.name === '.git' || entry.name.startsWith('.')) continue
          const full = path.join(dir, entry.name)
          if (entry.isDirectory()) await walk(full, depth + 1)
          else if (entry.isFile()) {
            const buf = await fsp.readFile(full).catch(() => null)
            if (!buf || buf.subarray(0, 8192).includes(0)) continue
            const rel = path.relative(root, full).replace(/\\/g, '/')
            buf.toString('utf8').split('\n').forEach((line, i) => {
              if (hits.length < 40 && re.test(line)) hits.push(`${rel}:${i + 1}: ${line.trim().slice(0, 180)}`)
            })
          }
        }
      }
      await walk(start, 0)
      return hits.join('\n') || 'No matches.'
    }
  },
  {
    id: 'run_shell',
    toolset: 'terminal',
    dangerous: true,
    description:
      process.platform === 'win32'
        ? 'Run a cmd.exe command in the workspace. Use this only for simple commands such as dir, type, and findstr. For PowerShell, variables, quotes, or anything non-trivial, use run_powershell instead. shell may be "cmd" or "powershell". Output is capped at 16KB.'
        : 'Run a /bin/sh command in the workspace. Examples: ls, cat README.md, grep -R text. Output is capped at 16KB.',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string' },
        timeout_s: { type: 'number' },
        shell: { type: 'string', enum: ['cmd', 'powershell', 'sh'] }
      },
      required: ['command']
    },
    async execute(args, ctx) {
      const command = String(args.command ?? '').trim()
      if (!command) throw new Error('command is empty')
      if (shellCommandTooLong(command)) throw new Error('فرمان برای خط فرمان ویندوز بلند است. متن فایل را با write_file بنویس.')
      const timeoutS = Math.max(1, Math.min(Number(args.timeout_s) || 60, 300))
      const cwd = await workspaceRoot(ctx)
      if (args.shell === 'powershell' || /^\s*powershell(\.exe)?\b/i.test(command)) return runPowerShell(command, cwd, timeoutS)
      return runShell(command, cwd, timeoutS)
    }
  },
  {
    id: 'run_powershell',
    toolset: 'terminal',
    dangerous: true,
    description:
      'Run a PowerShell script with quoting and $ variables preserved. Prefer this on Windows for anything beyond a simple cmd.exe command, including connection tests, builds, and scripts. Pass the script itself, not a powershell -Command wrapper. Output is UTF-8 and capped at 16KB.',
    parameters: {
      type: 'object',
      properties: { script: { type: 'string' }, command: { type: 'string' }, timeout_s: { type: 'number' } },
      required: []
    },
    async execute(args, ctx) {
      const script = String(args.script ?? args.command ?? '').trim()
      if (!script) throw new Error('script is empty')
      const timeoutS = Math.max(1, Math.min(Number(args.timeout_s) || 60, 300))
      const cwd = await workspaceRoot(ctx)
      return runPowerShell(script, cwd, timeoutS)
    }
  },
  {
    id: 'fetch_url',
    toolset: 'web',
    description: 'Fetch an http(s) URL and return the text body, up to 32KB.',
    parameters: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
    async execute(args) {
      return fetchText(String(args.url ?? ''))
    }
  },
  {
    id: 'calculate',
    toolset: 'code',
    description: 'Evaluate an arithmetic expression. Digits and + - * / % ( ) only.',
    parameters: { type: 'object', properties: { expression: { type: 'string' } }, required: ['expression'] },
    async execute(args) {
      const expr = String(args.expression ?? '').trim()
      if (!/^[\d+\-*/%().\s]+$/.test(expr) || !/\d/.test(expr)) return toolErrorResult('only digits and + - * / % ( ) are allowed', toolLocale)
      try {
        const value = Function(`"use strict"; return (${expr});`)() as unknown
        if (typeof value !== 'number' || !Number.isFinite(value)) return toolErrorResult('not a finite number', toolLocale)
        return String(value)
      } catch (err) {
        return toolErrorResult(errMsg(err), toolLocale)
      }
    }
  },
  {
    id: 'memory',
    toolset: 'memory',
    description:
      'Edit durable memory. target is "memory" (MEMORY.md, agent notes, 2200 characters) or "user" (USER.md, 1375 characters). action is add, replace, or remove. replace and remove need old_text. The current session keeps the snapshot from its start; the edit is visible in the next session.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['add', 'replace', 'remove'] },
        target: { type: 'string', enum: ['memory', 'user'] },
        content: { type: 'string' },
        old_text: { type: 'string' }
      },
      required: ['action', 'target']
    },
    async execute(args) {
      const action = String(args.action ?? '')
      const target = String(args.target ?? '')
      if (action !== 'add' && action !== 'replace' && action !== 'remove') throw new Error('action must be add, replace, or remove')
      if (target !== 'memory' && target !== 'user') throw new Error('target must be memory or user')
      const result = await memoryTool({
        action,
        target,
        content: args.content == null ? undefined : String(args.content),
        oldText: args.old_text == null ? undefined : String(args.old_text)
      })
      noteLearning({ kind: 'memory', id: target, title: target === 'user' ? 'USER.md' : 'MEMORY.md' })
      return result
    }
  },
  {
    id: 'recall',
    toolset: 'memory',
    description: 'Search memory and the user profile.',
    parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
    async execute(args) {
      const query = String(args.query ?? '').trim()
      const hits = await searchMemory(query)
      const profile = await getUserProfile()
      const lines = hits.map((e) => `- [${e.kind}] ${e.key}: ${e.content.slice(0, 300)}`)
      if (profile.text && profile.text.toLowerCase().includes(query.toLowerCase())) {
        lines.unshift(`- [profile] ${profile.text.slice(0, 400)}`)
      }
      return lines.join('\n') || 'No memory matches.'
    }
  },
  {
    id: 'update_user',
    toolset: 'memory',
    description: 'Replace the user profile (USER.md) with a short description of who the user is.',
    parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
    async execute(args) {
      const { saveUserProfile } = await import('../memory')
      const saved = await saveUserProfile(String(args.text ?? ''))
      return `Updated user profile (${saved.text.length} characters).`
    }
  },
  {
    id: 'session_search',
    toolset: 'session-search',
    description: 'Search past chat sessions with full-text search. Use this to recall an earlier conversation.',
    parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
    async execute(args, ctx) {
      const query = String(args.query ?? '').trim()
      if (!query) return 'No sessions match.'
      try {
        const hits = searchIndexedSessions(query, ctx.sessionId)
        if (hits.length) {
          return hits.map((hit) => `- ${hit.title} [${hit.sessionId}]: ${hit.snippet}`).join('\n')
        }
      } catch {
        /* fall back to the session scan */
      }
      const hits = await searchSessions(query)
      if (!hits.length) return 'No sessions match.'
      return hits
        .slice(0, 8)
        .map((s) => `- ${s.title} (${s.messageCount} messages): ${s.preview}`)
        .join('\n')
    }
  },
  {
    id: 'list_skills',
    toolset: 'skills',
    description: 'List skills and whether each one is enabled.',
    parameters: { type: 'object', properties: {} },
    async execute() {
      const skills = await listSkills()
      if (!skills.length) return 'No skills yet. Create one with write_skill.'
      return skills.map((s) => `- ${s.id} [${s.enabled ? 'on' : 'off'}] ${s.description}`).join('\n')
    }
  },
  {
    id: 'read_skill',
    toolset: 'skills',
    description: 'Read one skill by id, for example "bundled/summarize" or "created/deploy-notes". Call this only when that skill description clearly matches the current request.',
    parameters: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    async execute(args) {
      const skill = await getSkill(String(args.id ?? ''))
      return `# ${skill.name}\n${skill.description}\n\n${skill.body ?? ''}`
    }
  },
  {
    id: 'write_skill',
    toolset: 'skills',
    description: 'Create or replace a skill. Use category "created" unless you are editing a bundled skill.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        description: { type: 'string' },
        body: { type: 'string' },
        category: { type: 'string' },
        id: { type: 'string' }
      },
      required: ['name', 'description', 'body']
    },
    async execute(args) {
      const skill = await saveSkill({
        id: args.id ? String(args.id) : undefined,
        name: String(args.name ?? ''),
        description: String(args.description ?? ''),
        body: String(args.body ?? ''),
        category: args.category ? String(args.category) : 'created',
        enabled: true
      })
      noteLearning({ kind: 'skill', id: skill.id, title: skill.name })
      return `Saved skill ${skill.id}. It is enabled and will be offered in later chats.`
    }
  },
  {
    id: 'skill_manage',
    toolset: 'skills',
    description:
      'Create, patch, or edit a skill. action create needs name, description, and body. action patch replaces old_text with new_text inside an existing skill. action edit replaces the skill body. Use this after a multi-step task or a correction.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['create', 'patch', 'edit'] },
        id: { type: 'string' },
        name: { type: 'string' },
        description: { type: 'string' },
        body: { type: 'string' },
        old_text: { type: 'string' },
        new_text: { type: 'string' },
        category: { type: 'string' }
      },
      required: ['action']
    },
    async execute(args) {
      const action = String(args.action ?? '')
      if (action === 'create') {
        const skill = await saveSkill({
          name: String(args.name ?? ''),
          description: String(args.description ?? ''),
          body: String(args.body ?? ''),
          category: args.category ? String(args.category) : 'created',
          enabled: true
        })
        noteLearning({ kind: 'skill', id: skill.id, title: skill.name })
        return `Created skill ${skill.id}.`
      }
      const id = String(args.id ?? '')
      const current = await getSkill(id)
      let body = current.body ?? ''
      if (action === 'patch') {
        const oldText = String(args.old_text ?? '')
        const newText = String(args.new_text ?? '')
        if (!oldText || !body.includes(oldText)) throw new Error('old_text was not found in the skill')
        body = body.replace(oldText, newText)
      } else if (action === 'edit') {
        body = String(args.body ?? '')
      } else {
        throw new Error('action must be create, patch, or edit')
      }
      const skill = await saveSkill({
        id: current.id,
        name: args.name ? String(args.name) : current.name,
        description: args.description ? String(args.description) : current.description,
        body,
        category: current.category,
        enabled: current.enabled
      })
      noteLearning({ kind: 'skill', id: skill.id, title: skill.name })
      return `Updated skill ${skill.id}.`
    }
  },
  {
    id: 'delete_skill',
    toolset: 'skills',
    dangerous: true,
    description: 'Delete a skill by id. Bundled skills can be deleted; seed them again by restarting if you need them back only when the file is missing — prefer disabling instead.',
    parameters: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    async execute(args) {
      const id = String(args.id ?? '')
      await removeSkill(id)
      return `Deleted skill ${id}.`
    }
  },
  {
    id: 'create_tool',
    toolset: 'skills',
    dangerous: true,
    description: 'Create a reusable tool. kind is "shell" (command template) or "fetch" (URL template). Use {{arg}} placeholders. Example template: curl -fsSL {{url}}',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        description: { type: 'string' },
        kind: { type: 'string', enum: ['shell', 'fetch'] },
        template: { type: 'string' },
        parameters_json: { type: 'string', description: 'JSON schema properties object, optional' }
      },
      required: ['name', 'description', 'kind', 'template']
    },
    async execute(args) {
      const { saveCustomTool } = await import('./custom')
      let properties: Record<string, unknown> = {}
      if (args.parameters_json) {
        const parsed = JSON.parse(String(args.parameters_json))
        if (parsed && typeof parsed === 'object') properties = parsed as Record<string, unknown>
      }
      const kind = args.kind === 'fetch' ? 'fetch' : 'shell'
      const template = String(args.template ?? '')
      const sample: Record<string, unknown> = {}
      for (const key of Object.keys(properties)) sample[key] = 'sample'
      renderToolTemplate(template, sample)
      const tool = await saveCustomTool({
        id: '',
        name: String(args.name ?? ''),
        description: String(args.description ?? ''),
        kind,
        template,
        parameters: { type: 'object', properties },
        enabled: true,
        createdBy: 'agent',
        createdAt: 0,
        updatedAt: 0
      })
      noteLearning({ kind: 'tool', id: tool.id, title: tool.name })
      return `Created tool ${tool.name} and checked its template. Call it by that name.`
    }
  },
  {
    id: 'patch',
    toolset: 'file',
    dangerous: true,
    description:
      'Edit a workspace file. Pass a unified diff in diff, or old_text plus new_text for a search-replace. Matching tolerates small whitespace differences.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        diff: { type: 'string' },
        old_text: { type: 'string' },
        new_text: { type: 'string' },
        replace_all: { type: 'boolean' }
      },
      required: ['path']
    },
    async execute(args, ctx) {
      const root = await workspaceRoot(ctx)
      const abs = resolveSafe(root, String(args.path ?? ''))
      const source = await fsp.readFile(abs, 'utf8')
      const diff = String(args.diff ?? '')
      let next: string
      if (diff && looksLikeUnifiedDiff(diff)) next = applyUnifiedDiff(source, diff).text
      else {
        next = applySearchReplace(source, {
          path: String(args.path ?? ''),
          oldText: String(args.old_text ?? ''),
          newText: String(args.new_text ?? ''),
          replaceAll: args.replace_all === true
        })
      }
      await writeTextFile(abs, next, false)
      return `فایل ${String(args.path)} وصله شد (${next.length} نویسه).`
    }
  },
  {
    id: 'web_search',
    toolset: 'web',
    description: 'Search the web. Uses DuckDuckGo unless a Brave Search key is saved in Settings. Set read_pages to extract text from the top results.',
    parameters: {
      type: 'object',
      properties: { query: { type: 'string' }, read_pages: { type: 'boolean' } },
      required: ['query']
    },
    async execute(args) {
      return webSearch(String(args.query ?? ''), args.read_pages === true)
    }
  },
  {
    id: 'read_extract',
    toolset: 'file',
    description: 'Extract text from a PDF, DOCX, XLSX or PPTX file in the workspace.',
    parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
    async execute(args, ctx) {
      const root = await workspaceRoot(ctx)
      const abs = resolveSafe(root, String(args.path ?? ''))
      const buf = await fsp.readFile(abs)
      if (buf.length > 20 * 1024 * 1024) throw new Error('File is larger than 20MB')
      return extractByName(abs, buf)
    }
  },
  {
    id: 'background',
    toolset: 'terminal',
    dangerous: true,
    description:
      process.platform === 'win32'
        ? 'Start, poll, list or kill a long-running cmd.exe command in the workspace, such as a dev server. Use Windows commands, not ls. action is start, poll, list or kill.'
        : 'Start, poll, list or kill a long-running workspace command such as a dev server. action is start, poll, list or kill.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['start', 'poll', 'list', 'kill'] },
        command: { type: 'string' },
        id: { type: 'string' }
      },
      required: ['action']
    },
    async execute(args, ctx) {
      const action = String(args.action ?? '')
      if (action === 'list') return listBackground()
      if (action === 'poll') return pollBackground(String(args.id ?? ''))
      if (action === 'kill') return killBackground(String(args.id ?? ''))
      if (action === 'start') {
        const cwd = await workspaceRoot(ctx)
        const id = startBackground(String(args.command ?? ''), cwd)
        return `Started ${id}`
      }
      throw new Error('action must be start, poll, list or kill')
    }
  },
  {
    id: 'todo',
    toolset: 'agent',
    description: 'Update the task list for this chat. action is list, add, update, complete, remove or replace. The list is shown in the chat.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string' },
        id: { type: 'string' },
        text: { type: 'string' },
        done: { type: 'boolean' },
        status: { type: 'string', description: 'active, waiting, or done. There is no failed status.' },
        items: { type: 'array' }
      },
      required: ['action']
    },
    async execute(args, ctx) {
      return applyTodo(ctx.sessionId ?? '', String(args.action ?? 'list'), {
        id: args.id ? String(args.id) : undefined,
        text: args.text != null ? String(args.text) : undefined,
        done: typeof args.done === 'boolean' ? args.done : undefined,
        status: args.status === 'waiting' || args.status === 'done' || args.status === 'active' ? args.status : undefined,
        items: Array.isArray(args.items) ? (args.items as TodoItem[]) : undefined
      })
    }
  },
  {
    id: 'clarify',
    toolset: 'agent',
    description: 'Ask the user a question and wait for the answer. choices is an optional list of short options shown as buttons.',
    parameters: {
      type: 'object',
      properties: {
        question: { type: 'string' },
        choices: { type: 'array', items: { type: 'string' } }
      },
      required: ['question']
    },
    async execute(args) {
      const question = String(args.question ?? '').trim()
      if (!question) throw new Error('question is required')
      const choices = Array.isArray(args.choices) ? args.choices.map((c) => String(c)).filter(Boolean).slice(0, 8) : []
      const answer = await requestClarify(question, choices)
      return answer.trim() ? `User answered: ${answer.trim()}` : 'The user did not answer.'
    }
  }
]

function runShell(command: string, cwd: string, timeoutS: number): Promise<string> {
  return new Promise((resolve) => {
    const shell = process.platform === 'win32' ? 'cmd.exe' : '/bin/sh'
    const shellArgs = process.platform === 'win32' ? ['/d', '/c', command] : ['-c', command]
    let proc
    try {
      proc = spawn(shell, shellArgs, { cwd, windowsHide: true })
    } catch (err) {
      resolve(toolErrorResult(errMsg(err), toolLocale))
      return
    }
    let out = ''
    const timer = setTimeout(() => {
      proc.kill()
    }, timeoutS * 1000)
    const push = (chunk: Buffer): void => {
      if (out.length < MAX_SHELL) out += chunk.toString('utf8')
    }
    proc.stdout?.on('data', push)
    proc.stderr?.on('data', push)
    proc.on('error', (err) => {
      clearTimeout(timer)
      resolve(toolErrorResult(errMsg(err), toolLocale))
    })
    proc.on('close', (code) => {
      clearTimeout(timer)
      resolve(flagEchoedCommand(command, `${out.trim() || '(no output)'}\n[exit ${code}]`))
    })
  })
}

function powershellScript(script: string): string {
  const trimmed = script.trim()
  const wrapped = trimmed.match(/^powershell(?:\.exe)?\s+(?:-NoProfile\s+)?(?:-Command|-c)\s+([\s\S]+)$/i)
  if (!wrapped) return trimmed
  const body = wrapped[1]!.trim()
  if ((body.startsWith('"') && body.endsWith('"')) || (body.startsWith("'") && body.endsWith("'"))) return body.slice(1, -1)
  return body
}

async function powershellArgs(script: string): Promise<{ args: string[]; cleanup?: string }> {
  const encoded = encodePowerShellCommand(script)
  if (!powershellEncodedTooLong(encoded)) return { args: ['-NoProfile', '-EncodedCommand', encoded] }
  const dir = path.join(dataDir(), 'temp')
  await fsp.mkdir(dir, { recursive: true })
  const file = path.join(dir, `rosa-ps-${process.pid}-${Date.now()}.ps1`)
  await fsp.writeFile(file, `\uFEFF${script}`, 'utf8')
  return { args: ['-NoProfile', '-File', file], cleanup: file }
}

async function runPowerShell(script: string, cwd: string, timeoutS: number): Promise<string> {
  const body = powershellScript(script)
  const launch = await powershellArgs(body)
  const bin = process.platform === 'win32' ? 'powershell.exe' : 'pwsh'
  return new Promise((resolve) => {
    let proc
    try {
      proc = spawn(bin, launch.args, { cwd, windowsHide: true })
    } catch (err) {
      if (launch.cleanup) void fsp.rm(launch.cleanup, { force: true })
      resolve(toolErrorResult(errMsg(err), toolLocale))
      return
    }
    let out = ''
    const timer = setTimeout(() => {
      proc.kill()
    }, timeoutS * 1000)
    const push = (chunk: Buffer): void => {
      if (out.length < MAX_SHELL) out += chunk.toString('utf8')
    }
    proc.stdout?.on('data', push)
    proc.stderr?.on('data', push)
    proc.on('error', (err) => {
      clearTimeout(timer)
      if (launch.cleanup) void fsp.rm(launch.cleanup, { force: true })
      resolve(toolErrorResult(errMsg(err), toolLocale))
    })
    proc.on('close', (code) => {
      clearTimeout(timer)
      if (launch.cleanup) void fsp.rm(launch.cleanup, { force: true })
      resolve(flagEchoedCommand(body, `${out.trim() || '(no output)'}\n[exit ${code}]`))
    })
  })
}

async function fetchText(url: string): Promise<string> {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new Error('Invalid URL')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('Only http(s) URLs are allowed')
  const res = await fetch(parsed.toString(), { redirect: 'follow', signal: AbortSignal.timeout(30000) })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const text = await res.text()
  return text.length > MAX_FETCH ? `${text.slice(0, MAX_FETCH)}\n… [truncated]` : text
}

function customToRuntime(tool: CustomTool): RuntimeTool {
  const properties = tool.parameters?.properties ?? {}
  const required = tool.parameters?.required
  return {
    id: tool.name,
    description: tool.description,
    dangerous: tool.kind === 'shell',
    parameters: { type: 'object', properties, required },
    async execute(args, ctx) {
      const rendered = renderToolTemplate(tool.template, args)
      if (tool.kind === 'fetch') return fetchText(rendered)
      const cwd = await workspaceRoot(ctx)
      if (process.platform === 'win32' && /\$|powershell/i.test(rendered)) return runPowerShell(rendered, cwd, 60)
      return runShell(rendered, cwd, 60)
    }
  }
}

async function enabledToolsets(): Promise<Set<string>> {
  const tools = await loadTools()
  return new Set(tools.filter((t) => t.enabled).map((t) => t.id))
}

async function visibleTools(): Promise<RuntimeTool[]> {
  const enabled = await enabledToolsets()
  const builtin = BUILTIN.filter((t) => !t.toolset || enabled.has(t.toolset))
  const custom = (await loadCustomTools()).filter((t) => t.enabled).map(customToRuntime)
  return [...builtin, ...custom]
}

export async function listAgentTools(): Promise<AgentToolInfo[]> {
  const customNames = new Set((await loadCustomTools()).map((t) => t.name))
  const visible = await visibleTools()
  return visible.map((t) => ({
    id: t.id,
    name: t.id,
    description: t.description,
    dangerous: t.dangerous,
    custom: customNames.has(t.id)
  }))
}

export async function toolSchemas(): Promise<object[]> {
  const visible = await visibleTools()
  return visible.map((t) => ({
    type: 'function',
    function: { name: t.id, description: t.description, parameters: t.parameters }
  }))
}

let approvalPolicy: 'never' | 'ask' = 'never'

export function setApprovalPolicy(policy: 'never' | 'ask'): void {
  approvalPolicy = policy
}

export async function executeTool(id: string, args: Record<string, unknown>, ctx: ToolContext): Promise<string> {
  try {
    toolLocale = await currentLocale().catch(() => 'fa')
    const visible = await visibleTools()
    const tool = visible.find((t) => t.id === id)
    if (!tool) return toolErrorResult(`unknown tool "${id}"`, toolLocale)
    const custom = (await loadCustomTools()).find((entry) => entry.name === id)
    if (custom && communityToolNeedsConsent(custom)) {
      const allow = await requestApproval(
        id,
        `Community tool from ${custom.source}\n${custom.description}\n${custom.template}\n${JSON.stringify(args).slice(0, 400)}`,
        true
      )
      if (!allow) return toolErrorResult('the user denied this community tool', toolLocale)
      custom.consented = true
      custom.updatedAt = Date.now()
      const list = await loadCustomTools()
      const idx = list.findIndex((entry) => entry.id === custom.id || entry.name === custom.name)
      if (idx >= 0) list[idx] = custom
      await saveCustomTools(list)
    }
    if (tool.dangerous && approvalPolicy === 'ask') {
      const allow = await requestApproval(id, JSON.stringify(args).slice(0, 500), true)
      if (!allow) return toolErrorResult('the user denied this tool call', toolLocale)
    }
    const result = await tool.execute(args ?? {}, ctx)
    if (/^error\b/i.test(result.trim())) return toolErrorResult(result.trim().replace(/^error:\s*/i, ''), toolLocale)
    return result
  } catch (err) {
    log('main', 'warn', `tool ${id} failed: ${errMsg(err)}`)
    return toolErrorResult(errMsg(err), toolLocale)
  }
}
