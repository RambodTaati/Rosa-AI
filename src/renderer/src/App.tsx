import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { X } from 'lucide-react'
import type { ApprovalRequest, AppSettings, Profile, SavedModel } from '@shared/types'
import { AppContext } from './app-context'
import type { ScreenId, ToastItem, ToastKind } from './app-context'
import { Nav } from './components/Nav'
import { isRtlLocale, makeT } from './i18n'
import type { Locale } from './i18n'
import { Chat } from './screens/Chat'
import { Memory } from './screens/Memory'
import { Models } from './screens/Models'
import { Monitor } from './screens/Monitor'
import { Serve } from './screens/Serve'
import { Settings } from './screens/Settings'
import { Setup } from './screens/Setup'
import { Skills } from './screens/Skills'
import { Hub } from './screens/Hub'
import { Sync } from './screens/Sync'
import { Tools } from './screens/Tools'
import { errorMessage, uid } from './utils/format'

const TOAST_TTL = 4500

export default function App(): ReactNode {
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [profiles, setProfiles] = useState<Profile[]>([])
  const [activeProfileId, setActiveProfileId] = useState('')
  const [models, setModels] = useState<SavedModel[]>([])
  const [activeModelId, setActiveModelId] = useState('')
  const [screen, setScreen] = useState<ScreenId>('chat')
  const [openSessionId, setOpenSessionId] = useState<string | null>(null)
  const [pendingWorkspaceId, setPendingWorkspaceId] = useState('general')
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const [approval, setApproval] = useState<ApprovalRequest | null>(null)

  const toast = useCallback((kind: ToastKind, text: string): void => {
    const item: ToastItem = { id: uid(), kind, text }
    setToasts((prev) => [...prev.slice(-4), item])
    setTimeout(() => setToasts((prev) => prev.filter((x) => x.id !== item.id)), TOAST_TTL)
  }, [])

  const refreshSettings = useCallback(async (): Promise<void> => {
    setSettings(await window.rosa.settings.get())
  }, [])

  const patchSettings = useCallback(
    async (patch: Partial<AppSettings>): Promise<void> => {
      try {
        setSettings(await window.rosa.settings.set(patch))
      } catch (e) {
        toast('error', errorMessage(e))
      }
    },
    [toast]
  )

  const refreshProfiles = useCallback(async (): Promise<void> => {
    const list = await window.rosa.profiles.list()
    setProfiles(list)
    const active = await window.rosa.profiles.getActive()
    setActiveProfileId(active.id)
  }, [])

  const refreshModels = useCallback(async (): Promise<void> => {
    const [saved, builtin, providers] = await Promise.all([
      window.rosa.providers.savedModels(),
      window.rosa.providers.builtinModels(),
      window.rosa.providers.list()
    ])
    const enabled = new Set(providers.filter((p) => p.enabled || p.kind !== 'cloud' || (p.apiKey ?? '').length > 0).map((p) => p.id))
    const byId = new Map<string, SavedModel>()
    for (const m of builtin) {
      if (m.id === 'rosa-local' || enabled.has(m.providerId) || saved.some((s) => s.providerId === m.providerId)) byId.set(m.id, m)
    }
    for (const m of saved) byId.set(m.id, m)
    if (![...byId.values()].some((m) => m.id === 'rosa-local')) {
      byId.set('rosa-local', { id: 'rosa-local', name: 'Rosa Local Engine', providerId: 'rosa-engine', local: true })
    }
    const preferred = settings?.lastModelId || settings?.defaultModelId || ''
    if (preferred && !byId.has(preferred)) {
      const strata = preferred.includes('qwen4') || preferred.startsWith('strata:')
      byId.set(preferred, {
        id: preferred,
        name: preferred,
        providerId: saved.find((m) => m.id === preferred)?.providerId || (strata ? 'strata' : '')
      })
    }
    const merged = [...byId.values()]
    setModels(merged)
    setActiveModelId((prev) => {
      const preferred = settings?.lastModelId || settings?.defaultModelId || ''
      if (preferred && merged.some((m) => m.id === preferred)) {
        if (!prev || (prev === 'rosa-local' && preferred !== 'rosa-local')) return preferred
      }
      if (prev && merged.some((m) => m.id === prev)) return prev
      return preferred || merged.find((m) => m.id !== 'rosa-local')?.id || merged[0]?.id || ''
    })
  }, [settings?.defaultModelId, settings?.lastModelId])

  useEffect(() => {
    void (async () => {
      try {
        const s = await window.rosa.settings.get()
        setSettings(s)
        if (s.firstRunComplete) {
          await Promise.all([refreshProfiles(), refreshModels()])
        }
      } catch (e) {
        toast('error', errorMessage(e))
      }
    })()
  }, [toast, refreshProfiles, refreshModels])

  useEffect(() => {
    return window.rosa.on('approval', (req) => setApproval(req))
  }, [])

  useEffect(() => {
    return window.rosa.on('sync', (event) => {
      if (event.kind === 'connected' || event.kind === 'sync-finished') toast('success', event.text)
      else if (event.kind === 'disconnected') toast('info', event.text)
    })
  }, [toast])

  const locale: Locale = settings?.locale ?? 'fa'
  const t = useMemo(() => makeT(locale), [locale])

  useEffect(() => {
    const root = document.documentElement
    root.dataset.theme = settings?.theme ?? 'light'
    root.setAttribute('dir', isRtlLocale(locale) ? 'rtl' : 'ltr')
    root.setAttribute('lang', locale)
    root.dataset.textDir = settings?.textDirection ?? 'auto'
  }, [settings?.theme, settings?.textDirection, locale])

  const navigate = useCallback((s: ScreenId): void => setScreen(s), [])
  const openSession = useCallback((id: string | null): void => {
    setOpenSessionId(id)
    setScreen('chat')
  }, [])

  useEffect(() => {
    if (!settings?.firstRunComplete) return
    void window.rosa.chat.interrupted().then((runs) => {
      if (runs[0]) openSession(runs[0].sessionId)
    }).catch(() => undefined)
  }, [settings?.firstRunComplete, openSession])

  if (!settings) {
    return <div className="setup"><p className="muted">Rosa…</p></div>
  }

  if (!settings.firstRunComplete) {
    return (
      <Setup
        settings={settings}
        toast={toast}
        onDone={async (next) => {
          setSettings(next)
          await Promise.all([refreshProfiles(), refreshModels()])
          setScreen('chat')
        }}
      />
    )
  }

  const ctx = {
    settings,
    refreshSettings,
    patchSettings,
    screen,
    navigate,
    openSessionId,
    openSession,
    pendingWorkspaceId,
    setPendingWorkspaceId,
    toasts,
    toast,
    t,
    locale,
    activeModelId,
    setActiveModelId
  }

  return (
    <AppContext.Provider value={ctx}>
      <div className="app-shell">
        <Nav />
        <div className="main">
          {screen === 'chat' && <Chat models={models} profileId={activeProfileId || profiles[0]?.id || ''} />}
          {screen === 'models' && <Models onModelsChanged={() => void refreshModels()} />}
          {screen === 'monitor' && <Monitor />}
          {screen === 'serve' && <Serve />}
          {screen === 'skills' && <Skills />}
          {screen === 'hub' && <Hub />}
          {screen === 'memory' && <Memory />}
          {screen === 'tools' && <Tools />}
          {screen === 'sync' && <Sync />}
          {screen === 'settings' && <Settings onModelsChanged={() => void refreshModels()} onProfilesChanged={() => void refreshProfiles()} />}
        </div>
      </div>

      {approval && (
        <div className="modal-backdrop">
          <div className="modal">
            <h2 style={{ marginTop: 0 }}>{t('approval.title')}</h2>
            <p><strong dir="ltr">{approval.name}</strong></p>
            <pre className="log-view">{approval.args}</pre>
            <div className="row" style={{ marginTop: 12 }}>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  void window.rosa.tools.respondApproval(approval.id, false)
                  setApproval(null)
                }}
              >
                {t('approval.deny')}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  void window.rosa.tools.respondApproval(approval.id, true)
                  setApproval(null)
                }}
              >
                {t('approval.allow')}
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="toast-stack">
        {toasts.map((item) => (
          <div key={item.id} className={`toast ${item.kind}`}>
            <div className="row">
              <span style={{ flex: 1 }}>{item.text}</span>
              <button type="button" className="btn" style={{ border: 0, padding: 2 }} onClick={() => setToasts((prev) => prev.filter((x) => x.id !== item.id))}>
                <X size={14} />
              </button>
            </div>
          </div>
        ))}
      </div>
    </AppContext.Provider>
  )
}
