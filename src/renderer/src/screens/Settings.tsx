import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import type { AppSettings, LogLine, Profile, ProviderConfig, TrashedSession } from '@shared/types'
import { useApp } from '../app-context'
import { errorMessage, faDigits } from '../utils/format'
import { parseUiNumber } from '../utils/digits'
import { Connections } from './Connections'
import { LanguagePicker } from '../components/LanguagePicker'
import { localeTag } from '../i18n'

export function Settings({ onModelsChanged, onProfilesChanged }: { onModelsChanged: () => void; onProfilesChanged: () => void }): ReactNode {
  const { t, settings, patchSettings, toast, locale } = useApp()
  const [providers, setProviders] = useState<ProviderConfig[]>([])
  const [profiles, setProfiles] = useState<Profile[]>([])
  const [activeId, setActiveId] = useState('')
  const [soul, setSoul] = useState('')
  const [logs, setLogs] = useState<LogLine[]>([])
  const [diag, setDiag] = useState('')
  const [home, setHome] = useState('')
  const [paths, setPaths] = useState({ data: '', engine: '', models: '' })
  const [trash, setTrash] = useState<TrashedSession[]>([])
  const [peerHost, setPeerHost] = useState('')
  const [peerPort, setPeerPort] = useState('8758')
  const [peerUrl, setPeerUrl] = useState('')
  const [peerCode, setPeerCode] = useState('')
  const [githubLogin, setGithubLogin] = useState('')
  const [githubToken, setGithubToken] = useState('')

  useEffect(() => {
    void window.rosa.providers.list().then(setProviders)
    void window.rosa.profiles.list().then(setProfiles)
    void window.rosa.profiles.getActive().then(async (p) => {
      setActiveId(p.id)
      setSoul(await window.rosa.profiles.getSoul(p.id))
    })
    void window.rosa.app.getLogs({ limit: 40 }).then(setLogs)
    void window.rosa.app.getHome().then(setHome)
    void window.rosa.app.getPaths().then(setPaths)
    void window.rosa.sessions.trash().then(setTrash)
    void window.rosa.github.status().then((status) => setGithubLogin(status.connected ? status.login || 'GitHub' : ''))
  }, [])

  const saveProvider = async (p: ProviderConfig): Promise<void> => {
    await window.rosa.providers.save({ ...p, enabled: Boolean(p.apiKey) || p.kind !== 'cloud' })
    setProviders(await window.rosa.providers.list())
    onModelsChanged()
    toast('success', t('settings.save'))
  }

  return (
    <div className="page">
      <h1>{t('settings.title')}</h1>
      <p className="muted">{t('settings.subtitle')}</p>

      <section className="card" style={{ marginTop: 14 }}>
        <strong>{t('settings.appearance')}</strong>
        <div className="row" style={{ marginTop: 10 }}>
          <span className="muted">{t('settings.theme')}</span>
          <button type="button" className={`btn ${settings.theme === 'light' ? 'btn-primary' : ''}`} onClick={() => void patchSettings({ theme: 'light' })}>{t('settings.light')}</button>
          <button type="button" className={`btn ${settings.theme === 'dark' ? 'btn-primary' : ''}`} onClick={() => void patchSettings({ theme: 'dark' })}>{t('settings.dark')}</button>
          <span className="muted">{t('settings.language')}</span>
          <LanguagePicker locale={locale} label={t('settings.language')} onChange={(next) => void patchSettings({ locale: next })} />
        </div>
        <div className="row" style={{ marginTop: 10 }}>
          <span className="muted">{t('settings.textDirection')}</span>
          <button type="button" className={`btn ${(settings.textDirection ?? 'auto') === 'auto' ? 'btn-primary' : ''}`} onClick={() => void patchSettings({ textDirection: 'auto' })}>{t('settings.dirAuto')}</button>
          <button type="button" className={`btn ${settings.textDirection === 'rtl' ? 'btn-primary' : ''}`} onClick={() => void patchSettings({ textDirection: 'rtl' })}>{t('settings.dirRtl')}</button>
          <button type="button" className={`btn ${settings.textDirection === 'ltr' ? 'btn-primary' : ''}`} onClick={() => void patchSettings({ textDirection: 'ltr' })}>{t('settings.dirLtr')}</button>
        </div>
      </section>

      <section className="card" style={{ marginTop: 12 }}>
        <strong>{t('settings.chat')}</strong>
        <Toggle label={t('settings.agentMode')} checked={settings.agentMode} onChange={(v) => void patchSettings({ agentMode: v })} />
        <Toggle label={t('settings.learn')} checked={settings.learnFromChats} onChange={(v) => void patchSettings({ learnFromChats: v })} />
        <Toggle label={t('settings.continuous')} checked={settings.continuousLearning === true} onChange={(v) => void patchSettings({ continuousLearning: v })} />
        <Toggle label={t('settings.syncNotifications')} checked={settings.syncNotifications !== false} onChange={(v) => void patchSettings({ syncNotifications: v })} />
        <Toggle label={t('settings.autoResume')} checked={settings.autoResumeInterrupted !== false} onChange={(v) => void patchSettings({ autoResumeInterrupted: v })} />
        <Toggle label={t('settings.approval')} checked={settings.approvalPolicy === 'ask'} onChange={(v) => void patchSettings({ approvalPolicy: v ? 'ask' : 'never' })} />
        <NumberField label={t('settings.temperature')} value={settings.sendTemperature} onChange={(n) => void patchSettings({ sendTemperature: n })} />
        <NumberField label={t('settings.maxTokens')} value={settings.sendMaxTokens} onChange={(n) => void patchSettings({ sendMaxTokens: n })} />
        <div className="field">
          <span className="label">{t('settings.systemPrompt')}</span>
          <textarea className="textarea" defaultValue={settings.systemPrompt} onBlur={(e) => void patchSettings({ systemPrompt: e.target.value })} />
        </div>
      </section>

      <section className="card" style={{ marginTop: 12 }}>
        <strong>{t('settings.engine')}</strong>
        <NumberField label={t('settings.context')} value={settings.contextLength} onChange={(n) => void patchSettings({ contextLength: n })} />
        <NumberField label={t('settings.gpuLayers')} value={settings.gpuLayers} onChange={(n) => void patchSettings({ gpuLayers: n })} />
        <TextField label={t('settings.llamaPath')} value={settings.llamaServerPath} onSave={(v) => void patchSettings({ llamaServerPath: v })} />
        <ReadOnlyField label={t('settings.dataPath')} value={paths.data} />
        <ReadOnlyField label={t('settings.enginePath')} value={paths.engine} />
        <ReadOnlyField label={t('settings.modelsDir')} value={paths.models || settings.modelsDir} />
        <ReadOnlyField label={t('settings.workspace')} value={settings.workspaceDir} />
        <div className="field">
          <span className="label">{t('settings.hfToken')}</span>
          <input
            className="input"
            dir="ltr"
            type="password"
            autoComplete="off"
            defaultValue={settings.hfToken ?? ''}
            onBlur={(e) => void patchSettings({ hfToken: e.target.value.trim() })}
          />
          <p className="muted">{t('settings.hfTokenHint')}</p>
        </div>
        <div className="field">
          <span className="label">{t('settings.searchKey')}</span>
          <input
            className="input"
            dir="ltr"
            type="password"
            autoComplete="off"
            defaultValue={settings.searchApiKey ?? ''}
            onBlur={(e) => void patchSettings({ searchApiKey: e.target.value.trim() })}
          />
          <p className="muted">{t('settings.searchKeyHint')}</p>
        </div>
      </section>

      <Connections onModelsChanged={onModelsChanged} />

      <section className="card" style={{ marginTop: 12 }}>
        <strong>{t('settings.github')}</strong>
        <p className="muted">{t('settings.githubHint')}</p>
        {githubLogin ? <p>{t('settings.githubConnected')}: {githubLogin}</p> : null}
        <div className="field">
          <span className="label">{t('settings.githubToken')}</span>
          <input className="input" dir="ltr" type="password" autoComplete="off" value={githubToken} onChange={(e) => setGithubToken(e.target.value)} />
        </div>
        <div className="row">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              void window.rosa.github.connect(githubToken).then((status) => {
                setGithubLogin(status.login || 'GitHub')
                setGithubToken('')
                toast('success', t('settings.githubConnected'))
              }).catch((e) => toast('error', errorMessage(e)))
            }}
          >
            {t('settings.githubConnect')}
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              void window.rosa.github.disconnect().then(() => {
                setGithubLogin('')
                toast('success', t('settings.githubDisconnect'))
              }).catch((e) => toast('error', errorMessage(e)))
            }}
          >
            {t('settings.githubDisconnect')}
          </button>
        </div>
        <div className="field" style={{ marginTop: 10 }}>
          <span className="label">{t('settings.hubRepo')}</span>
          <input
            className="input"
            dir="ltr"
            defaultValue={settings.hubRepo}
            onBlur={(e) => void patchSettings({ hubRepo: e.target.value.trim() })}
          />
        </div>
        <div className="row" style={{ marginTop: 10 }}>
          <span className="muted">{t('settings.shareSuggestions')}</span>
          <button type="button" className={`btn ${settings.shareSuggestions !== 'off' ? 'btn-primary' : ''}`} onClick={() => void patchSettings({ shareSuggestions: 'ask' })}>{t('settings.shareAsk')}</button>
          <button type="button" className={`btn ${settings.shareSuggestions === 'off' ? 'btn-primary' : ''}`} onClick={() => void patchSettings({ shareSuggestions: 'off' })}>{t('settings.shareOff')}</button>
        </div>
      </section>

      <section className="card" style={{ marginTop: 12 }}>
        <strong>{t('sync.title')}</strong>
        <p className="muted">{t('sync.pairHint')}</p>
        <div className="field" style={{ marginTop: 8 }}>
          <span className="label">{t('conn.host')}</span>
          <input className="input" dir="ltr" value={peerHost} onChange={(e) => setPeerHost(e.target.value)} />
        </div>
        <div className="field" style={{ marginTop: 8 }}>
          <span className="label">{t('conn.port')}</span>
          <input className="input" dir="ltr" value={peerPort} onChange={(e) => setPeerPort(e.target.value)} />
        </div>
        <div className="field" style={{ marginTop: 8 }}>
          <span className="label">{t('conn.baseUrl')}</span>
          <input className="input" dir="ltr" value={peerUrl} onChange={(e) => setPeerUrl(e.target.value)} />
        </div>
        <div className="field" style={{ marginTop: 8 }}>
          <span className="label">{t('sync.code')}</span>
          <input className="input" dir="ltr" value={peerCode} onChange={(e) => setPeerCode(e.target.value)} />
        </div>
        <div className="row" style={{ marginTop: 8 }}>
          <button
            type="button"
            className="btn"
            onClick={() => {
              void window.rosa.sync.showCode().then((shown) => toast('success', shown.code)).catch((e) => toast('error', errorMessage(e)))
            }}
          >
            {t('sync.showCode')}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              const address = peerUrl.trim() || (peerHost.trim() ? `${peerHost.trim()}:${peerPort.trim() || '8758'}` : '')
              void window.rosa.sync.pair(address, peerCode).then(() => {
                setPeerCode('')
                toast('success', t('sync.paired'))
              }).catch((e) => toast('error', errorMessage(e)))
            }}
          >
            {t('sync.pairNow')}
          </button>
        </div>
      </section>

      <section className="card" style={{ marginTop: 12 }}>
        <strong>{t('settings.providers')}</strong>
        {providers.filter((p) => p.kind === 'cloud').map((p) => (
          <ProviderRow key={p.id} provider={p} onSave={saveProvider} testLabel={t('settings.test')} keyLabel={t('settings.apiKey')} saveLabel={t('settings.save')} toast={toast} />
        ))}
      </section>

      <section className="card" style={{ marginTop: 12 }}>
        <strong>{t('settings.persona')}</strong>
        <div className="row" style={{ marginTop: 8 }}>
          <select
            className="select"
            style={{ maxWidth: 240 }}
            value={activeId}
            onChange={(e) => {
              const id = e.target.value
              void window.rosa.profiles.setActive(id).then(async () => {
                setActiveId(id)
                setSoul(await window.rosa.profiles.getSoul(id))
                onProfilesChanged()
              })
            }}
          >
            {profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <button
            type="button"
            className="btn"
            onClick={() => {
              const name = t('settings.profileName')
              void window.rosa.profiles.create(`${name} ${profiles.length + 1}`).then(async () => {
                setProfiles(await window.rosa.profiles.list())
                onProfilesChanged()
              })
            }}
          >
            {t('settings.newProfile')}
          </button>
        </div>
        <textarea className="textarea" style={{ marginTop: 8 }} value={soul} onChange={(e) => setSoul(e.target.value)} />
        <button type="button" className="btn btn-primary" style={{ marginTop: 8 }} onClick={() => void window.rosa.profiles.saveSoul(activeId, soul).then(() => toast('success', t('settings.save')))}>
          {t('settings.save')}
        </button>
      </section>

      <section className="card" style={{ marginTop: 12 }}>
        <strong>{t('settings.trash')}</strong>
        <p className="muted" style={{ marginTop: 8 }}>{t('settings.trashHint')}</p>
        {trash.length === 0 && <p className="muted">{t('settings.trashEmpty')}</p>}
        {trash.map((item) => (
          <div className="row" key={`${item.stamp}:${item.id}`} style={{ marginTop: 8 }}>
            <span>{item.title}</span>
            <span className="muted">
              {t('settings.trashDeleted')} {new Date(item.deletedAt).toLocaleString(localeTag(locale))}
            </span>
            <button
              type="button"
              className="btn"
              onClick={() => {
                void window.rosa.sessions
                  .restore(item.stamp, item.id)
                  .then(async () => {
                    setTrash(await window.rosa.sessions.trash())
                    window.dispatchEvent(new Event('rosa:sessions'))
                    toast('success', t('settings.restore'))
                  })
                  .catch((e) => toast('error', errorMessage(e)))
              }}
            >
              {t('settings.restore')}
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                if (!window.confirm(t('settings.trashPurgeConfirm'))) return
                void window.rosa.sessions
                  .purge(item.stamp, item.id)
                  .then(async () => {
                    setTrash(await window.rosa.sessions.trash())
                    toast('success', t('settings.trashPurge'))
                  })
                  .catch((e) => toast('error', errorMessage(e)))
              }}
            >
              {t('settings.trashPurge')}
            </button>
          </div>
        ))}
      </section>

      <section className="card" style={{ marginTop: 12 }}>
        <strong>{t('settings.backup')}</strong>
        <div className="row" style={{ marginTop: 8 }}>
          <button type="button" className="btn" onClick={() => void window.rosa.backup.exportTo(home).then((p) => toast('success', p)).catch((e) => toast('error', errorMessage(e)))}>{t('settings.export')}</button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              const file = `${home.replace(/[\\/]$/, '')}/rosa-backup.json`
              void window.rosa.backup.importFrom(file).then(() => toast('success', t('settings.import'))).catch((e) => toast('error', errorMessage(e)))
            }}
          >
            {t('settings.import')}
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              void window.rosa.backup.diagnostics().then((d) => setDiag(d.checks.map((c) => `${c.ok ? 'ok' : 'fail'} ${c.name}: ${c.detail}`).join('\n')))
            }}
          >
            {t('settings.diagnostics')}
          </button>
        </div>
        {diag && <pre className="log-view" style={{ marginTop: 8 }}>{diag}</pre>}
      </section>

      <section className="card" style={{ marginTop: 12 }}>
        <div className="row">
          <strong>{t('settings.logs')}</strong>
          <button type="button" className="btn" onClick={() => void window.rosa.app.clearLogs().then(() => setLogs([]))}>{t('settings.clearLogs')}</button>
        </div>
        <pre className="log-view" style={{ marginTop: 8 }}>{logs.map((l) => l.message).join('\n') || '—'}</pre>
      </section>
    </div>
  )
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }): ReactNode {
  return (
    <label className="row" style={{ marginTop: 8 }}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  )
}

function NumberField({ label, value, onChange }: { label: string; value: number; onChange: (n: number) => void }): ReactNode {
  const shown = document.documentElement.lang === 'fa' ? faDigits(value) : String(value)
  return (
    <div className="field" style={{ marginTop: 8 }}>
      <span className="label">{label}</span>
      <input
        className="input num-field"
        inputMode="decimal"
        dir="rtl"
        defaultValue={shown}
        onBlur={(e) => {
          const next = parseUiNumber(e.target.value)
          if (Number.isFinite(next)) onChange(next)
        }}
      />
    </div>
  )
}

function TextField({ label, value, onSave }: { label: string; value: string; onSave: (v: string) => void }): ReactNode {
  return (
    <div className="field">
      <span className="label">{label}</span>
      <input className="input" dir="ltr" defaultValue={value} onBlur={(e) => onSave(e.target.value)} />
    </div>
  )
}

function ReadOnlyField({ label, value }: { label: string; value: string }): ReactNode {
  return (
    <div className="field">
      <span className="label">{label}</span>
      <input className="input" dir="ltr" readOnly value={value} />
    </div>
  )
}

function ProviderRow({
  provider,
  onSave,
  testLabel,
  keyLabel,
  saveLabel,
  toast
}: {
  provider: ProviderConfig
  onSave: (p: ProviderConfig) => Promise<void>
  testLabel: string
  keyLabel: string
  saveLabel: string
  toast: (kind: 'error' | 'info' | 'success', text: string) => void
}): ReactNode {
  const [key, setKey] = useState(provider.apiKey ?? '')
  return (
    <div className="field" style={{ marginTop: 10 }}>
      <span className="label">{provider.name}</span>
      <div className="row">
        <input className="input" dir="ltr" type="password" placeholder={keyLabel} value={key} onChange={(e) => setKey(e.target.value)} />
        <button type="button" className="btn" onClick={() => void onSave({ ...provider, apiKey: key })}>{saveLabel}</button>
        <button
          type="button"
          className="btn"
          onClick={() => {
            void window.rosa.providers.test(provider.id).then((r) => toast(r.ok ? 'success' : 'error', r.detail))
          }}
        >
          {testLabel}
        </button>
      </div>
    </div>
  )
}

export type { AppSettings }
