import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import type { AppSettings, RemoteEndpoint } from '@shared/types'
import { normalizeEngine, normalizeServe } from '@shared/connection'
import { useApp } from '../app-context'
import { errorMessage } from '../utils/format'

const emptyRemote = { name: '', host: '', port: '8080', baseUrl: '', apiKey: '' }

export function Connections({ onModelsChanged }: { onModelsChanged: () => void }): ReactNode {
  const { t, settings, toast, refreshSettings, setActiveModelId } = useApp()
  const [engineHost, setEngineHost] = useState(settings.engineHost)
  const [enginePort, setEnginePort] = useState(String(settings.enginePort))
  const [engineBaseUrl, setEngineBaseUrl] = useState(settings.engineBaseUrl)
  const [engineApiKey, setEngineApiKey] = useState(settings.engineApiKey)
  const [serveBind, setServeBind] = useState(settings.serveBind)
  const [servePort, setServePort] = useState(String(settings.servePort))
  const [serveBaseUrl, setServeBaseUrl] = useState(settings.serveBaseUrl)
  const [draft, setDraft] = useState(emptyRemote)
  const [editingId, setEditingId] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [listed, setListed] = useState<Record<string, string>>({})

  useEffect(() => {
    setEngineHost(settings.engineHost)
    setEnginePort(String(settings.enginePort))
    setEngineBaseUrl(settings.engineBaseUrl)
    setEngineApiKey(settings.engineApiKey)
    setServeBind(settings.serveBind)
    setServePort(String(settings.servePort))
    setServeBaseUrl(settings.serveBaseUrl)
  }, [settings])

  const applyLocal = async (): Promise<void> => {
    setBusy(true)
    setNote('')
    try {
      const engine = normalizeEngine({
        engineHost,
        enginePort: Number(enginePort),
        engineBaseUrl,
        engineApiKey
      })
      const serve = normalizeServe({ serveBind, servePort: Number(servePort), serveBaseUrl })
      await window.rosa.connections.apply({ ...engine, ...serve })
      await refreshSettings()
      toast('success', t('conn.saved'))
    } catch (e) {
      toast('error', errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const saveRemote = async (): Promise<void> => {
    setBusy(true)
    try {
      await window.rosa.connections.saveRemote({
        id: editingId || undefined,
        name: draft.name,
        host: draft.host,
        port: Number(draft.port),
        baseUrl: draft.baseUrl,
        apiKey: draft.apiKey
      })
      setDraft(emptyRemote)
      setEditingId('')
      await refreshSettings()
      onModelsChanged()
      toast('success', t('conn.saved'))
    } catch (e) {
      toast('error', errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const edit = (endpoint: RemoteEndpoint): void => {
    setEditingId(endpoint.id)
    setDraft({
      name: endpoint.name,
      host: endpoint.host,
      port: String(endpoint.port),
      baseUrl: endpoint.baseUrl,
      apiKey: endpoint.apiKey
    })
  }

  return (
    <section className="card" style={{ marginTop: 12 }}>
      <strong>{t('conn.title')}</strong>
      <p className="muted">{t('conn.subtitle')}</p>
      <p className="muted path">{t('conn.persist')}</p>

      <strong style={{ display: 'block', marginTop: 12 }}>{t('conn.engine')}</strong>
      <Field label={t('conn.host')} value={engineHost} onChange={setEngineHost} />
      <Field label={t('conn.port')} value={enginePort} onChange={setEnginePort} />
      <Field label={t('conn.baseUrl')} value={engineBaseUrl} onChange={setEngineBaseUrl} />
      <Field label={t('conn.apiKey')} value={engineApiKey} onChange={setEngineApiKey} password />
      <div className="row">
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void applyLocal()}>{t('conn.apply')}</button>
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() => {
            void window.rosa.connections.testEngine().then((r) => {
              setNote(r.detail)
              toast(r.ok ? 'success' : 'error', r.detail)
            })
          }}
        >
          {t('conn.test')}
        </button>
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() => void window.rosa.connections.selectLocal().then(async () => {
            await refreshSettings()
            setActiveModelId('rosa-local')
            onModelsChanged()
          })}
        >
          {t('conn.useLocal')}
        </button>
      </div>

      <strong style={{ display: 'block', marginTop: 16 }}>{t('conn.serve')}</strong>
      <p className="muted">{t('conn.serveHint')}</p>
      <div className="field">
        <span className="label">{t('conn.bind')}</span>
        <select className="select" dir="ltr" value={serveBind === '0.0.0.0' ? '0.0.0.0' : serveBind === '127.0.0.1' ? '127.0.0.1' : 'custom'} onChange={(e) => {
          if (e.target.value !== 'custom') setServeBind(e.target.value)
        }}>
          <option value="127.0.0.1">127.0.0.1</option>
          <option value="0.0.0.0">0.0.0.0</option>
          <option value="custom">{t('conn.customBind')}</option>
        </select>
      </div>
      {serveBind !== '127.0.0.1' && serveBind !== '0.0.0.0' && (
        <Field label={t('conn.customBind')} value={serveBind} onChange={setServeBind} />
      )}
      <Field label={t('conn.port')} value={servePort} onChange={setServePort} />
      <Field label={t('conn.baseUrl')} value={serveBaseUrl} onChange={setServeBaseUrl} />
      <div className="row">
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void applyLocal()}>{t('conn.apply')}</button>
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() => {
            void window.rosa.connections.testServe().then((r) => {
              setNote(r.detail)
              toast(r.ok ? 'success' : 'error', r.detail)
            })
          }}
        >
          {t('conn.test')}
        </button>
      </div>

      <strong style={{ display: 'block', marginTop: 16 }}>{t('conn.remote')}</strong>
      <p className="muted">{t('conn.remoteHint')}</p>
      {(settings.remoteEndpoints ?? []).map((endpoint) => (
        <div key={endpoint.id} className="field" style={{ marginTop: 10 }}>
          <span className="label">{endpoint.name}{settings.activeRemoteId === endpoint.id ? ` · ${t('conn.active')}` : ''}</span>
          <div className="muted path">{endpoint.baseUrl}</div>
          <div className="row">
            <button
              type="button"
              className="btn"
              onClick={() => {
                void window.rosa.connections.testRemote(endpoint.id).then((r) => {
                  setNote(r.detail)
                  toast(r.ok ? 'success' : 'error', r.detail)
                  if (r.ok) onModelsChanged()
                })
              }}
            >
              {t('conn.test')}
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                void window.rosa.connections.listRemoteModels(endpoint.id).then((models) => {
                  setListed((prev) => ({ ...prev, [endpoint.id]: models.map((m) => m.id).join(', ') || t('conn.noModels') }))
                  onModelsChanged()
                }).catch((e) => toast('error', errorMessage(e)))
              }}
            >
              {t('conn.listModels')}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                void window.rosa.connections.selectRemote(endpoint.id).then(async (next) => {
                  await refreshSettings()
                  if (next.defaultModelId) setActiveModelId(next.defaultModelId)
                  onModelsChanged()
                  toast('success', t('conn.selected'))
                }).catch((e) => toast('error', errorMessage(e)))
              }}
            >
              {t('conn.select')}
            </button>
            <button type="button" className="btn" onClick={() => edit(endpoint)}>{t('conn.edit')}</button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => {
                void window.rosa.connections.removeRemote(endpoint.id).then(async () => {
                  await refreshSettings()
                  onModelsChanged()
                }).catch((e) => toast('error', errorMessage(e)))
              }}
            >
              {t('conn.remove')}
            </button>
          </div>
          {listed[endpoint.id] && <p className="muted path">{listed[endpoint.id]}</p>}
        </div>
      ))}

      <Field label={t('conn.name')} value={draft.name} onChange={(v) => setDraft({ ...draft, name: v })} ltr={false} />
      <Field label={t('conn.host')} value={draft.host} onChange={(v) => setDraft({ ...draft, host: v })} />
      <Field label={t('conn.port')} value={draft.port} onChange={(v) => setDraft({ ...draft, port: v })} />
      <Field label={t('conn.baseUrl')} value={draft.baseUrl} onChange={(v) => setDraft({ ...draft, baseUrl: v })} />
      <Field label={t('conn.apiKey')} value={draft.apiKey} onChange={(v) => setDraft({ ...draft, apiKey: v })} password />
      <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void saveRemote()}>
        {editingId ? t('conn.updateRemote') : t('conn.addRemote')}
      </button>
      {note && <p className="muted" style={{ marginTop: 8 }}>{note}</p>}
    </section>
  )
}

function Field({
  label,
  value,
  onChange,
  password,
  ltr = true
}: {
  label: string
  value: string
  onChange: (v: string) => void
  password?: boolean
  ltr?: boolean
}): ReactNode {
  return (
    <div className="field" style={{ marginTop: 8 }}>
      <span className="label">{label}</span>
      <input className="input" dir={ltr ? 'ltr' : 'auto'} type={password ? 'password' : 'text'} autoComplete="off" value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  )
}

export type { AppSettings }
