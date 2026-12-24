import { Check, ChevronDown, ChevronUp, CircleStop, Copy, Pencil, RotateCcw, Send, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import type { ChatImage, ChatMessage, ChatStreamEvent, ClarifyRequest, ProviderConfig, SavedModel, Session, TodoItem, ToolCallInfo } from '@shared/types'
import { modelRouteLabel, pickNewChatModel } from '@shared/chat-model'
import { workspaceIdForNewChat } from '@shared/workspace'
import { isStrataModel, STRATA_BASE_URL } from '@shared/strata'
import { SLASH_COMMANDS } from '@shared/types'
import {
  clearQueue,
  dropSent,
  emptyQueue,
  enqueue,
  holdQueue,
  moveQueued,
  peekSend,
  releaseQueue,
  removeQueued,
  updateQueued,
  type OutboundQueue
} from '@shared/message-queue'
import { useApp } from '../app-context'
import { MarkdownView, markdownLabels } from '../utils/markdown'
import { errorMessage, uid } from '../utils/format'
import { doneTodos, todoStatus, visibleTodos } from '@shared/persist-loop'

export function Chat({ models, profileId }: { models: SavedModel[]; profileId: string }): ReactNode {
  const { t, settings, openSessionId, openSession, activeModelId, setActiveModelId, toast, patchSettings, navigate, pendingWorkspaceId } = useApp()
  const [workspaceLabel, setWorkspaceLabel] = useState('')
  const [workspaceFolder, setWorkspaceFolder] = useState('')
  const [folderSummary, setFolderSummary] = useState('')
  const [learned, setLearned] = useState<{ kind: 'skill' | 'tool' | 'memory'; id: string; title: string }[]>([])
  const [share, setShare] = useState<{ kind: 'skill' | 'tool'; id: string; title: string; content: string; findings: { kind: string; sample: string }[] } | null>(null)
  const [peerChips, setPeerChips] = useState<{ id: string; text: string }[]>([])
  const [interrupted, setInterrupted] = useState(false)
  const resumedOnce = useRef('')
  const [session, setSession] = useState<Session | null>(null)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [input, setInput] = useState('')
  const [images, setImages] = useState<ChatImage[]>([])
  const [todos, setTodos] = useState<TodoItem[]>([])
  const [fadingTodos, setFadingTodos] = useState<string[]>([])
  const [historyOpen, setHistoryOpen] = useState(false)
  const seenDoneTodos = useRef<Set<string>>(new Set())
  const [clarify, setClarify] = useState<ClarifyRequest | null>(null)
  const [clarifyText, setClarifyText] = useState('')
  const [streaming, setStreaming] = useState(false)
  const textDir = settings.textDirection === 'rtl' || settings.textDirection === 'ltr' ? settings.textDirection : 'auto'
  const [queue, setQueueState] = useState<OutboundQueue>(emptyQueue)
  const [providers, setProviders] = useState<ProviderConfig[]>([])
  const [modelMenu, setModelMenu] = useState(false)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const answerLabels = markdownLabels((key) => t(key))
  const streamId = useRef<string | null>(null)
  const streamSession = useRef<string | null>(null)
  const streamingRef = useRef(false)
  const queueRef = useRef<OutboundQueue>(emptyQueue())
  const bottom = useRef<HTMLDivElement>(null)
  const messagesRef = useRef<ChatMessage[]>([])
  messagesRef.current = messages
  const sessionRef = useRef<Session | null>(null)
  sessionRef.current = session
  const sendTextRef = useRef<(text: string, existing: Session | null, historyOverride?: ChatMessage[], keepInput?: boolean) => Promise<void>>(
    async () => undefined
  )
  const drainRef = useRef<() => void>(() => undefined)
  const pendingWorkspaceIdRef = useRef(pendingWorkspaceId)
  pendingWorkspaceIdRef.current = pendingWorkspaceId

  const modelId = activeModelId || pickNewChatModel({ lastModelId: settings.lastModelId, defaultModelId: settings.defaultModelId, availableIds: models.map((m) => m.id) })

  const commitQueue = (next: OutboundQueue): void => {
    queueRef.current = next
    setQueueState(next)
    const sessionId = sessionRef.current?.id
    if (sessionId) void window.rosa.chat.saveQueue(sessionId, next)
  }

  useEffect(() => {
    let cancelled = false
    void (async () => {
      setLearned([])
      setPeerChips([])
      if (!openSessionId) {
        if (streamId.current) return
        setSession(null)
        setMessages([])
        const next = pickNewChatModel({
          lastModelId: settings.lastModelId,
          defaultModelId: settings.defaultModelId,
          availableIds: models.map((m) => m.id)
        })
        if (next) setActiveModelId(next)
        const summary = await window.rosa.workspaces.summary(pendingWorkspaceId || 'general').catch(() => null)
        if (!cancelled && summary) {
          setWorkspaceLabel(summary.workspace.name)
          setWorkspaceFolder(summary.workspace.folder ?? '')
          setFolderSummary(summary.workspace.folder ? summary.files.slice(0, 4).join('، ') : '')
        }
        return
      }
      if (streamId.current && sessionRef.current?.id === openSessionId) return
      const loaded = await window.rosa.sessions.get(openSessionId)
      if (cancelled) return
      setSession(loaded)
      setMessages(loaded?.messages ?? [])
      if (loaded?.modelId) setActiveModelId(loaded.modelId)
      const loadedTodos = loaded ? await window.rosa.agent.todos(loaded.id) : []
      seenDoneTodos.current = new Set(loadedTodos.filter((item) => todoStatus(item) === 'done').map((item) => item.id))
      setFadingTodos([])
      setHistoryOpen(false)
      setTodos(loadedTodos)
      if (loaded) {
        const savedQueue = await window.rosa.chat.loadQueue(loaded.id).catch(() => ({ items: [], held: false }))
        if (!cancelled) commitQueue(savedQueue)
        const openRuns = await window.rosa.chat.interrupted().catch(() => [])
        const mine = openRuns.find((run) => run.sessionId === loaded.id)
        if (!cancelled) setInterrupted(Boolean(mine))
      } else if (!cancelled) {
        setInterrupted(false)
      }
      const workspaceId = loaded?.workspaceId || pendingWorkspaceId || 'general'
      const summary = await window.rosa.workspaces.summary(workspaceId).catch(() => null)
      if (!cancelled && summary) {
        setWorkspaceLabel(summary.workspace.name)
        setWorkspaceFolder(summary.workspace.folder ?? '')
        setFolderSummary(
          summary.workspace.folder
            ? `${summary.hasAgents ? 'AGENTS.md' : ''}${summary.hasAgents && summary.hasReadme ? ' · ' : ''}${summary.hasReadme ? 'README' : ''}${summary.files.length ? ` · ${summary.files.slice(0, 4).join('، ')}` : ''}`
            : ''
        )
      }
    })()
    return () => {
      cancelled = true
    }
  }, [models, openSessionId, pendingWorkspaceId, setActiveModelId, settings.defaultModelId, settings.lastModelId])

  useEffect(() => {
    void window.rosa.providers.list().then(setProviders).catch(() => undefined)
  }, [models])

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'end' })
  }, [messages, streaming, queue.items.length])

  useEffect(() => {
    return window.rosa.on('chat', (ev: ChatStreamEvent) => {
      if (ev.type === 'peer-origin') {
        setPeerChips((prev) => (prev.some((chip) => chip.id === ev.id) ? prev : [...prev, { id: ev.id, text: ev.text }]))
        return
      }
      const id = streamId.current
      if (!id) return
      if (ev.type === 'delta') {
        setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, content: m.content + ev.text } : m)))
      } else if (ev.type === 'reasoning') {
        setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, reasoning: (m.reasoning ?? '') + ev.text } : m)))
      } else if (ev.type === 'tool') {
        setMessages((prev) =>
          prev.map((m) => {
            if (m.id !== id) return m
            const calls = [...(m.toolCalls ?? [])]
            const idx = calls.findIndex((c) => c.id === ev.call.id)
            if (idx >= 0) calls[idx] = ev.call
            else calls.push(ev.call)
            return { ...m, toolCalls: calls }
          })
        )
      } else if (ev.type === 'usage') {
        setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, usage: ev.usage } : m)))
      } else if (ev.type === 'error') {
        setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, error: ev.message } : m)))
      } else if (ev.type === 'learned') {
        setLearned((prev) => [...prev, { kind: ev.kind, id: ev.id, title: ev.title }])
      } else if (ev.type === 'done') {
        streamingRef.current = false
        setStreaming(false)
        streamId.current = null
        window.dispatchEvent(new Event('rosa:sessions'))
        const sid = streamSession.current
        streamSession.current = null
        void (async () => {
          if (sid) {
            const loaded = await window.rosa.sessions.get(sid)
            if (loaded && sessionRef.current?.id === sid) {
              setSession(loaded)
              setMessages(loaded.messages)
              messagesRef.current = loaded.messages
            }
          }
          drainRef.current()
        })()
      }
    })
  }, [])

  useEffect(() => {
    const offClarify = window.rosa.on('clarify', (req) => {
      setClarify(req)
      setClarifyText('')
    })
    const offTodo = window.rosa.on('todo', (payload) => {
      if (!sessionRef.current || payload.sessionId === sessionRef.current.id) setTodos(payload.items)
    })
    return () => {
      offClarify()
      offTodo()
    }
  }, [])

  useEffect(() => {
    const fresh = todos.filter((item) => todoStatus(item) === 'done' && !seenDoneTodos.current.has(item.id))
    if (!fresh.length) return
    for (const item of fresh) seenDoneTodos.current.add(item.id)
    setFadingTodos((prev) => [...prev, ...fresh.map((item) => item.id)])
    toast('success', t('chat.todoDoneToast'))
    const timer = window.setTimeout(() => {
      setFadingTodos((prev) => prev.filter((id) => !fresh.some((item) => item.id === id)))
    }, 3000)
    return () => window.clearTimeout(timer)
  }, [todos, toast, t])

  const note = useCallback((text: string): void => {
    setMessages((prev) => [
      ...prev,
      { id: uid(), role: 'assistant', content: text, createdAt: Date.now() }
    ])
  }, [])

  const handleSlash = useCallback(
    async (raw: string): Promise<boolean> => {
      const [cmd, ...rest] = raw.trim().split(/\s+/)
      const arg = rest.join(' ')
      if (!SLASH_COMMANDS.some((c) => c.cmd === cmd)) return false
      if (cmd === '/help') {
        note(SLASH_COMMANDS.map((c) => `${c.cmd}${c.args ? ` ${c.args}` : ''} — ${t(`slash.${c.cmd.slice(1)}` as 'slash.help')}`).join('\n'))
        return true
      }
      if (cmd === '/new') {
        openSession(null)
        return true
      }
      if (cmd === '/clear' && session) {
        await window.rosa.sessions.replaceMessages(session.id, [])
        setMessages([])
        return true
      }
      if (cmd === '/model') {
        if (arg) {
          setActiveModelId(arg)
          await patchSettings({ defaultModelId: arg, lastModelId: arg })
          note(arg)
        } else note(modelId || t('chat.noModel'))
        return true
      }
      if (cmd === '/usage' && session) {
        const usage = await window.rosa.sessions.usage(session.id)
        note(`${usage.promptTokens} + ${usage.completionTokens}`)
        return true
      }
      if (cmd === '/tools') {
        const tools = await window.rosa.tools.runtime()
        note(tools.map((x) => `- ${x.name}: ${x.description}`).join('\n') || '—')
        return true
      }
      if (cmd === '/skills') {
        const skills = await window.rosa.skills.list()
        note(skills.map((s) => `- ${s.id} ${s.enabled ? '' : '(off)'} ${s.description}`).join('\n') || '—')
        return true
      }
      if (cmd === '/memory') {
        const mem = await window.rosa.memory.list()
        note(mem.slice(0, 30).map((m) => `- ${m.key}: ${m.content}`).join('\n') || '—')
        return true
      }
      if (cmd === '/persona') {
        const active = await window.rosa.profiles.getActive()
        note(await window.rosa.profiles.getSoul(active.id))
        return true
      }
      if (cmd === '/engine' || cmd === '/status') {
        const st = await window.rosa.engine.status()
        const serve = await window.rosa.serve.status()
        note(`${st.state} ${st.modelName ?? ''} ${st.speedTokS ? `${st.speedTokS} tok/s` : ''}\nserve: ${serve.running ? serve.openaiUrl : 'stopped'}\nmodel: ${modelId}`)
        return true
      }
      if (cmd === '/serve') {
        const serve = await window.rosa.serve.status()
        note(serve.running ? `${serve.openaiUrl}\n${serve.anthropicUrl}` : 'stopped')
        return true
      }
      if (cmd === '/version') {
        note(await window.rosa.app.getVersion())
        return true
      }
      if (cmd === '/undo' && session) {
        const next = [...messagesRef.current]
        if (next.at(-1)?.role === 'assistant') next.pop()
        if (next.at(-1)?.role === 'user') next.pop()
        await window.rosa.sessions.replaceMessages(session.id, next)
        setMessages(next)
        return true
      }
      if (cmd === '/retry' && session) {
        const next = [...messagesRef.current]
        if (next.at(-1)?.role === 'assistant') next.pop()
        const lastUser = [...next].reverse().find((m) => m.role === 'user')
        if (!lastUser) return true
        if (next.at(-1)?.role === 'user') next.pop()
        await window.rosa.sessions.replaceMessages(session.id, next)
        setMessages(next)
        setInput(lastUser.content)
        return true
      }
      if (cmd === '/compact' && session) {
        const transcript = messagesRef.current.map((m) => `${m.role}: ${m.content}`).join('\n').slice(0, 12000)
        const summary: ChatMessage = {
          id: uid(),
          role: 'user',
          content: `Summarize this conversation so far in the user's language. Keep decisions and facts.\n\n${transcript}`,
          createdAt: Date.now()
        }
        setInput('')
        await sendTextRef.current(summary.content, session, [summary])
        return true
      }
      return true
    },
    [modelId, note, openSession, patchSettings, session, setActiveModelId, t]
  )

  const sendText = useCallback(
    async (text: string, existing: Session | null, historyOverride?: ChatMessage[], keepInput = false, attached: ChatImage[] = []): Promise<void> => {
      const trimmed = text.trim()
      if (!trimmed && attached.length === 0) return
      if (streamingRef.current) {
        commitQueue(enqueue(queueRef.current, { id: uid(), text: trimmed }))
        if (!keepInput) setInput('')
        return
      }
      if (!modelId) {
        toast('error', t('chat.noModel'))
        return
      }
      let target = existing
      if (!target) {
        target = await window.rosa.sessions.create(profileId, modelId, workspaceIdForNewChat(pendingWorkspaceIdRef.current))
        setSession(target)
        sessionRef.current = target
        openSession(target.id)
        window.dispatchEvent(new Event('rosa:sessions'))
      }
      const userMsg: ChatMessage = { id: uid(), role: 'user', content: trimmed || ' ', createdAt: Date.now(), images: attached.length ? attached : undefined }
      const assistantMsg: ChatMessage = { id: uid(), role: 'assistant', content: '', createdAt: Date.now(), model: modelId }
      const history = historyOverride ?? [...messagesRef.current.filter((m) => m.content.trim() || m.error || (m.images && m.images.length > 0)), userMsg]
      setMessages((prev) => (historyOverride ? [assistantMsg] : [...prev, userMsg, assistantMsg]))
      streamId.current = assistantMsg.id
      streamSession.current = target.id
      streamingRef.current = true
      setStreaming(true)
      if (!keepInput) {
        setInput('')
        setImages([])
      }
      try {
        if (!historyOverride) await window.rosa.sessions.appendMessage(target.id, userMsg)
        await window.rosa.chat.send({
          sessionId: target.id,
          messages: history,
          modelId,
          temperature: settings.sendTemperature,
          maxTokens: settings.sendMaxTokens
        })
      } catch (e) {
        streamingRef.current = false
        setStreaming(false)
        streamId.current = null
        streamSession.current = null
        commitQueue(holdQueue(queueRef.current))
        setMessages((prev) => prev.map((m) => (m.id === assistantMsg.id ? { ...m, error: errorMessage(e) } : m)))
      }
    },
    [modelId, openSession, pendingWorkspaceId, profileId, settings.sendMaxTokens, settings.sendTemperature, t, toast]
  )
  sendTextRef.current = sendText

  const resumeInterrupted = async (target: Session, assistantId: string): Promise<void> => {
    if (streamingRef.current) return
    setInterrupted(false)
    streamId.current = assistantId
    streamSession.current = target.id
    streamingRef.current = true
    setStreaming(true)
    setMessages((prev) => (prev.some((message) => message.id === assistantId) ? prev : [...prev, { id: assistantId, role: 'assistant', content: '', createdAt: Date.now(), model: target.modelId }]))
    try {
      await window.rosa.chat.resume(target.id)
      streamingRef.current = false
      setStreaming(false)
      streamId.current = null
      const loaded = await window.rosa.sessions.get(target.id)
      if (loaded) {
        setSession(loaded)
        setMessages(loaded.messages)
      }
      drainRef.current()
    } catch (e) {
      streamingRef.current = false
      setStreaming(false)
      streamId.current = null
      streamSession.current = null
      setInterrupted(true)
      toast('error', errorMessage(e))
    }
  }

  useEffect(() => {
    if (!interrupted || !session || settings.autoResumeInterrupted === false || resumedOnce.current === session.id || streamingRef.current) return
    const assistant = messages.find((message) => message.role === 'assistant' && message.resume)
    if (!assistant) return
    resumedOnce.current = session.id
    void resumeInterrupted(session, assistant.id)
  }, [interrupted, session, settings.autoResumeInterrupted, messages])

  const drainQueue = useCallback((): void => {
    if (streamingRef.current || queueRef.current.held) return
    let nextQueue = queueRef.current
    while (nextQueue.items[0] && !nextQueue.items[0].text.trim()) {
      nextQueue = dropSent(nextQueue, nextQueue.items[0].id)
    }
    const next = peekSend(nextQueue)
    if (!next) {
      if (nextQueue !== queueRef.current) commitQueue(nextQueue)
      return
    }
    commitQueue(dropSent(nextQueue, next.id))
    void sendTextRef.current(next.text, sessionRef.current, undefined, true)
  }, [])
  drainRef.current = drainQueue

  const submit = useCallback(async (): Promise<void> => {
    const trimmed = input.trim()
    if (!trimmed && images.length === 0) {
      if (!streamingRef.current && queueRef.current.held && queueRef.current.items.length > 0) {
        commitQueue(releaseQueue(queueRef.current))
        drainQueue()
      }
      return
    }
    if (trimmed.startsWith('/')) {
      const handled = await handleSlash(trimmed)
      if (handled) {
        setInput('')
        return
      }
    }
    if (streamingRef.current || queueRef.current.held || queueRef.current.items.length > 0) {
      commitQueue(enqueue(queueRef.current, { id: uid(), text: trimmed }))
      setInput('')
      if (!streamingRef.current && !queueRef.current.held) drainQueue()
      return
    }
    await sendText(trimmed, session, undefined, false, images)
  }, [drainQueue, handleSlash, images, input, sendText, session])

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      void submit()
    }
  }

  const stop = (): void => {
    commitQueue(holdQueue(queueRef.current))
    void window.rosa.chat.abort()
  }

  const copyMessage = async (message: ChatMessage): Promise<void> => {
    try {
      await navigator.clipboard.writeText(message.content)
      setCopiedId(message.id)
      window.setTimeout(() => setCopiedId((current) => (current === message.id ? null : current)), 1600)
    } catch {
      toast('error', t('chat.copyFailed'))
    }
  }

  const regenerate = async (assistantId: string): Promise<void> => {
    if (!session || streamingRef.current || !modelId) return
    const list = messagesRef.current
    const index = list.findIndex((message) => message.id === assistantId)
    if (index < 0) return
    const kept = list.slice(0, index)
    if (!kept.some((message) => message.role === 'user')) return
    await window.rosa.sessions.replaceMessages(session.id, kept)
    const assistantMsg: ChatMessage = { id: uid(), role: 'assistant', content: '', createdAt: Date.now(), model: modelId }
    setMessages([...kept, assistantMsg])
    messagesRef.current = [...kept, assistantMsg]
    streamId.current = assistantMsg.id
    streamSession.current = session.id
    streamingRef.current = true
    setStreaming(true)
    try {
      await window.rosa.chat.send({
        sessionId: session.id,
        messages: kept,
        modelId,
        temperature: settings.sendTemperature,
        maxTokens: settings.sendMaxTokens
      })
    } catch (e) {
      streamingRef.current = false
      setStreaming(false)
      streamId.current = null
      streamSession.current = null
      setMessages((prev) => prev.map((message) => (message.id === assistantMsg.id ? { ...message, error: errorMessage(e) } : message)))
    }
  }

  return (
    <div className="main" style={{ minHeight: 0 }}>
      <div className="topbar">
        <div className="model-chip-wrap">
          <button type="button" className="model-chip" aria-haspopup="listbox" aria-expanded={modelMenu} onClick={() => setModelMenu((open) => !open)}>
            <span className="model-chip-dot" />
            <span className="model-chip-name">
              {(() => {
                const picked = models.find((m) => m.id === modelId)
                if (!picked) return modelId || t('chat.noModel')
                const engine = picked.providerId === 'rosa-engine' || picked.providerId === 'rosa-local' || picked.id === 'rosa-local'
                const strata = !engine && (picked.providerId === 'strata' || isStrataModel(picked.id))
                const provider = providers.find((p) => p.id === (strata ? 'strata' : picked.providerId))
                const url = strata ? STRATA_BASE_URL : engine ? settings.engineBaseUrl : provider?.baseUrl ?? ''
                return modelRouteLabel({
                  name: picked.name,
                  providerName: strata ? 'Strata' : engine ? '' : provider?.name ?? picked.providerId,
                  url
                })
              })()}
            </span>
          </button>
          {modelMenu && (
            <div className="model-menu" role="listbox">
              {models.map((m) => {
                const engine = m.providerId === 'rosa-engine' || m.providerId === 'rosa-local' || m.id === 'rosa-local'
                const strata = !engine && (m.providerId === 'strata' || isStrataModel(m.id))
                const provider = providers.find((p) => p.id === (strata ? 'strata' : m.providerId))
                const url = strata ? STRATA_BASE_URL : engine ? settings.engineBaseUrl : provider?.baseUrl ?? ''
                return (
                  <button
                    key={m.id}
                    type="button"
                    role="option"
                    aria-selected={m.id === modelId}
                    onClick={() => {
                      setActiveModelId(m.id)
                      setModelMenu(false)
                      void patchSettings({ defaultModelId: m.id, lastModelId: m.id })
                      void window.rosa.providers.saveModel(m)
                    }}
                  >
                    <strong>{m.name}</strong>
                    <small>
                      {modelRouteLabel({
                        name: m.name,
                        providerName: strata ? 'Strata' : engine ? '' : provider?.name ?? m.providerId,
                        url
                      })}
                    </small>
                  </button>
                )
              })}
            </div>
          )}
        </div>
        {workspaceLabel && <span className="chip">{workspaceLabel}</span>}
        {workspaceFolder && (
          <span className="chip workspace-chip" dir="ltr" title={workspaceFolder} data-latin-digits="true">
            {workspaceFolder}
          </span>
        )}
        <span className="chip">{settings.agentMode ? t('chat.agent') : t('chat.model')}</span>
        <span style={{ flex: 1 }} />
        {streaming && <span className="muted">{t('chat.thinking')}</span>}
      </div>
      <div className="chat-scroll">
        {messages.length === 0 && (
          <div className="chat-empty">
            <h1>{t('chat.emptyTitle')}</h1>
            <p>{t('chat.emptyBody')}</p>
            {workspaceLabel && (
              <p className="folder-summary">
                {workspaceLabel}
                {workspaceFolder ? ` · ${workspaceFolder}` : ''}
                {folderSummary ? ` · ${folderSummary}` : ''}
              </p>
            )}
            <div className="chat-starters">
              {[t('chat.starterPlan'), t('chat.starterSkill'), t('chat.starterMemory'), t('chat.starterTool')].map((prompt) => (
                <button key={prompt} type="button" className="chat-starter" onClick={() => setInput(prompt)}>
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m) => (
          <article key={m.id} className={`msg ${m.role === 'user' ? 'msg-user' : 'msg-assistant'}`}>
            {m.toolCalls && m.toolCalls.length > 0 && (
              <div className="tool-cards">
                {m.toolCalls.map((call: ToolCallInfo) => (
                  <details key={call.id} className={`tool-card ${call.status === 'error' ? 'bad' : call.status === 'done' ? 'good' : ''}`}>
                    <summary>
                      <span className="tool-card-name">{call.name}</span>
                      <span className="tool-card-status">
                        {call.status === 'error'
                          ? t('chat.toolError')
                          : call.status === 'done'
                            ? t('chat.toolDone')
                            : call.status === 'running'
                              ? t('chat.toolRunning')
                              : t('chat.toolPending')}
                      </span>
                    </summary>
                    {call.args ? (
                      <pre className="tool-card-body" dir="ltr" data-latin-digits="true">
                        {call.args}
                      </pre>
                    ) : null}
                    {call.result ? (
                      <pre className="tool-card-body" dir="auto">
                        {call.result}
                      </pre>
                    ) : null}
                  </details>
                ))}
              </div>
            )}
            <div className="bubble" dir={m.role === 'user' ? 'auto' : undefined}>
              {m.role === 'assistant' ? (
                <MarkdownView
                  dir={textDir}
                  streaming={streaming && m.id === streamId.current}
                  labels={answerLabels}
                  text={m.content}
                  reasoning={m.reasoning}
                />
              ) : (
                m.content
              )}
              {m.images?.map((image) => (
                <img key={image.name + image.dataUrl.slice(-12)} className="chat-image" src={image.dataUrl} alt={image.name} />
              ))}
              {m.error && m.error !== m.content && <p style={{ color: 'var(--st-danger)' }}>{m.error}</p>}
              {m.error && m.role === 'assistant' && (
                <button type="button" className="btn" disabled={streaming} onClick={() => void regenerate(m.id)}>
                  {t('chat.retry')}
                </button>
              )}
              {m.role === 'assistant' && m.resume && !interrupted && m.id === messages.at(-1)?.id && (
                <div style={{ marginTop: 8 }}>
                  {m.notice && <p className="muted">{m.notice}</p>}
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={streaming}
                    onClick={() => void sendTextRef.current(t('chat.continue'), session)}
                  >
                    {t('chat.continue')}
                  </button>
                </div>
              )}
            </div>
            <div className="msg-actions">
              <button type="button" className="msg-action" title={copiedId === m.id ? t('chat.copied') : t('chat.copy')} aria-label={copiedId === m.id ? t('chat.copied') : t('chat.copy')} onClick={() => void copyMessage(m)}>
                {copiedId === m.id ? <Check size={14} /> : <Copy size={14} />}
              </button>
              {m.role === 'assistant' && (
                <button type="button" className="msg-action" title={t('chat.regenerate')} aria-label={t('chat.regenerate')} disabled={streaming} onClick={() => void regenerate(m.id)}>
                  <RotateCcw size={14} />
                </button>
              )}
              {m.role === 'user' && (
                <button type="button" className="msg-action" title={t('chat.edit')} aria-label={t('chat.edit')} onClick={() => setInput(m.content)}>
                  <Pencil size={14} />
                </button>
              )}
            </div>
          </article>
        ))}
        {interrupted && session && (
          <div className="learn-notice">
            <span>{t('chat.interrupted')}</span>
            <button
              type="button"
              className="btn btn-primary"
              disabled={streaming}
              onClick={() => {
                const assistant = messages.find((message) => message.role === 'assistant' && message.resume)
                if (assistant) void resumeInterrupted(session, assistant.id)
              }}
            >
              {t('chat.resumeHere')}
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                void window.rosa.chat.discard(session.id).then(() => setInterrupted(false)).catch((e) => toast('error', errorMessage(e)))
              }}
            >
              {t('chat.discardRun')}
            </button>
          </div>
        )}
        {peerChips.map((chip) => (
          <div key={chip.id} className="peer-chip">{chip.text}</div>
        ))}
        {learned.map((notice, index) => (
          <div key={`${notice.id}-${index}`} className="learn-notice">
            <span>
              {notice.kind === 'skill' ? t('chat.learnedSkill') : notice.kind === 'tool' ? t('chat.learnedTool') : t('chat.learnedMemory')} {notice.title}
            </span>
            <button type="button" className="btn" onClick={() => navigate(notice.kind === 'skill' ? 'skills' : notice.kind === 'tool' ? 'tools' : 'memory')}>{t('chat.learnedView')}</button>
            {notice.kind !== 'memory' && (
              <button
                type="button"
                className="btn"
                onClick={() => {
                  const undo = notice.kind === 'skill' ? window.rosa.skills.remove(notice.id) : window.rosa.tools.removeCustom(notice.id)
                  void undo.then(() => setLearned((prev) => prev.filter((_, i) => i !== index))).catch((e) => toast('error', errorMessage(e)))
                }}
              >
                {t('chat.learnedUndo')}
              </button>
            )}
            <button type="button" className="btn" onClick={() => setLearned((prev) => prev.filter((_, i) => i !== index))}>{t('chat.learnedDismiss')}</button>
            {(notice.kind === 'skill' || notice.kind === 'tool') && settings.shareSuggestions !== 'off' && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  const kind = notice.kind === 'tool' ? 'tool' : 'skill'
                  void window.rosa.hub.previewShare(kind, notice.id).then((preview) => {
                    setShare({ kind: preview.kind, id: preview.id, title: preview.title, content: preview.content, findings: preview.findings })
                  }).catch((e) => toast('error', errorMessage(e)))
                }}
              >
                {t('chat.shareAsk')}
              </button>
            )}
          </div>
        ))}
        {share && (
          <div className="modal-backdrop" onClick={() => setShare(null)}>
            <div className="modal" onClick={(event) => event.stopPropagation()}>
              <h2 style={{ marginTop: 0 }}>{t('chat.shareAsk')}</h2>
              <p>{share.title}</p>
              {share.findings.length > 0 && <p className="muted">{t('chat.shareWarning')}</p>}
              <pre className="log-view" dir="ltr">{share.content}</pre>
              <div className="row" style={{ marginTop: 12 }}>
                <button type="button" className="btn" onClick={() => setShare(null)}>{t('chat.shareCancel')}</button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    void window.rosa.hub.share(share.kind, share.id).then((result) => {
                      toast('success', t('chat.shareDone'))
                      void window.rosa.app.openExternal(result.url)
                      setShare(null)
                    }).catch((e) => toast('error', errorMessage(e)))
                  }}
                >
                  {t('chat.shareConfirm')}
                </button>
              </div>
            </div>
          </div>
        )}
        <div ref={bottom} />
      </div>
      <div className="composer-wrap">
        {(visibleTodos(todos).length > 0 || fadingTodos.length > 0 || doneTodos(todos).length > 0) && (
          <div className="todo-card">
            {(visibleTodos(todos).length > 0 || fadingTodos.length > 0) && <strong>{t('chat.todo')}</strong>}
            {(visibleTodos(todos).length > 0 || fadingTodos.length > 0) && (
              <ul style={{ margin: '6px 0 0', paddingInlineStart: 18 }}>
                {visibleTodos(todos).map((item) => (
                  <li key={item.id}>
                    {item.text}
                    <span className="todo-status">{todoStatus(item) === 'waiting' ? t('chat.todoWaiting') : t('chat.todoActive')}</span>
                  </li>
                ))}
                {todos
                  .filter((item) => fadingTodos.includes(item.id))
                  .map((item) => (
                    <li key={item.id} className="todo-fading">
                      {item.text}
                      <span className="todo-status">{t('chat.todoDone')}</span>
                    </li>
                  ))}
              </ul>
            )}
            {doneTodos(todos).length > 0 && (
              <button type="button" className="todo-history-toggle" onClick={() => setHistoryOpen((open) => !open)}>
                {t('chat.todoHistory')}
              </button>
            )}
            {historyOpen && doneTodos(todos).length > 0 && (
              <ul className="todo-history">
                {doneTodos(todos).map((item) => (
                  <li key={item.id}>{item.text}</li>
                ))}
              </ul>
            )}
          </div>
        )}
        {clarify && (
          <div className="clarify-card">
            <strong>{t('chat.clarify')}</strong>
            <p>{clarify.question}</p>
            <div className="row">
              {clarify.choices.map((choice) => (
                <button
                  key={choice}
                  type="button"
                  className="btn"
                  onClick={() => {
                    void window.rosa.agent.respondClarify(clarify.id, choice)
                    setClarify(null)
                  }}
                >
                  {choice}
                </button>
              ))}
            </div>
            <div className="row" style={{ marginTop: 8 }}>
              <input className="input" dir={textDir} value={clarifyText} onChange={(e) => setClarifyText(e.target.value)} />
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  void window.rosa.agent.respondClarify(clarify.id, clarifyText)
                  setClarify(null)
                }}
              >
                {t('chat.clarifySend')}
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  void window.rosa.agent.respondClarify(clarify.id, '')
                  setClarify(null)
                }}
              >
                {t('chat.clarifySkip')}
              </button>
            </div>
          </div>
        )}
        {queue.items.length > 0 && (
          <div className="queue">
            <div className="row">
              <strong>{t('queue.title')}</strong>
              <span className="chip num">{queue.items.length}</span>
              {queue.held && <span className="chip warn">{t('queue.held')}</span>}
              <span style={{ flex: 1 }} />
              {queue.held && !streaming && (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    commitQueue(releaseQueue(queueRef.current))
                    drainQueue()
                  }}
                >
                  {t('queue.resume')}
                </button>
              )}
              <button type="button" className="btn" onClick={() => commitQueue(clearQueue())}>
                {t('queue.clear')}
              </button>
            </div>
            {queue.items.map((item, index) => (
              <div key={item.id} className="queue-item">
                <span className="muted num">{index + 1}</span>
                <textarea
                  dir="auto"
                  rows={2}
                  aria-label={t('queue.edit')}
                  value={item.text}
                  onChange={(e) => commitQueue(updateQueued(queueRef.current, item.id, e.target.value))}
                />
                <div className="queue-actions">
                  <button
                    type="button"
                    className="btn"
                    aria-label={t('queue.earlier')}
                    disabled={index === 0}
                    onClick={() => commitQueue(moveQueued(queueRef.current, item.id, -1))}
                  >
                    <ChevronUp size={14} />
                  </button>
                  <button
                    type="button"
                    className="btn"
                    aria-label={t('queue.later')}
                    disabled={index === queue.items.length - 1}
                    onClick={() => commitQueue(moveQueued(queueRef.current, item.id, 1))}
                  >
                    <ChevronDown size={14} />
                  </button>
                  <button
                    type="button"
                    className="btn"
                    aria-label={t('queue.remove')}
                    onClick={() => commitQueue(removeQueued(queueRef.current, item.id))}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
        <div className="composer">
          <textarea
            dir={textDir}
            value={input}
            placeholder={t('chat.placeholder')}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKey}
            rows={2}
          />
          {images.length > 0 && (
            <div className="row">
              {images.map((image) => (
                <img key={image.name} className="chat-image" src={image.dataUrl} alt={image.name} />
              ))}
            </div>
          )}
          <div className="composer-row">
            <label className="btn">
              {t('chat.attach')}
              <input
                type="file"
                accept="image/png,image/jpeg,image/gif,image/bmp,image/webp"
                hidden
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  e.target.value = ''
                  if (!file || file.size > 4 * 1024 * 1024) return
                  const reader = new FileReader()
                  reader.onload = () => {
                    const dataUrl = String(reader.result ?? '')
                    if (dataUrl.startsWith('data:image/')) setImages((prev) => [...prev.slice(-3), { name: file.name, mime: file.type, dataUrl }])
                  }
                  reader.readAsDataURL(file)
                }}
              />
            </label>
            <span className="spacer" />
            {streaming && (
              <button type="button" className="btn btn-stop" onClick={stop}>
                <CircleStop size={16} />
                {t('chat.stop')}
              </button>
            )}
            <button type="button" className="btn btn-primary" onClick={() => void submit()}>
              <Send size={15} className="icon-dir" />
              {streaming || queue.held ? t('chat.queue') : t('chat.send')}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
