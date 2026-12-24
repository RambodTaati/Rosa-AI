import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { useApp } from '../app-context'
import { errorMessage } from '../utils/format'

interface HubItem {
  id: string
  kind: 'skill' | 'tool'
  name: string
  nameFa?: string
  description: string
  author: string
  version: string
  tags: string[]
}

export function Hub(): ReactNode {
  const { t, locale, toast } = useApp()
  const [query, setQuery] = useState('')
  const [repo, setRepo] = useState('')
  const [ready, setReady] = useState(true)
  const [items, setItems] = useState<HubItem[]>([])
  const [preview, setPreview] = useState<{ item: HubItem; content: string } | null>(null)
  const [busy, setBusy] = useState(false)

  const load = async (nextQuery = query): Promise<void> => {
    const listing = await window.rosa.hub.list(nextQuery)
    setRepo(listing.repo)
    setReady(listing.ready)
    setItems(listing.items)
  }

  useEffect(() => {
    void load('').catch((e) => toast('error', errorMessage(e)))
  }, [toast])

  const openPreview = async (item: HubItem): Promise<void> => {
    try {
      const next = await window.rosa.hub.preview(item.id, item.kind)
      setPreview({ item, content: next.content })
    } catch (e) {
      toast('error', errorMessage(e))
    }
  }

  const install = async (): Promise<void> => {
    if (!preview) return
    setBusy(true)
    try {
      await window.rosa.hub.install(preview.item.id, preview.item.kind)
      toast('success', t('hub.installed'))
      setPreview(null)
    } catch (e) {
      toast('error', errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="page">
      <h1>{t('hub.title')}</h1>
      <p className="muted">{t('hub.subtitle')}</p>
      <p className="muted" dir="ltr">{repo}</p>
      {!ready && <p className="muted">{t('hub.needOwner')}</p>}
      <div className="row" style={{ marginTop: 12 }}>
        <input
          className="input"
          value={query}
          placeholder={t('hub.search')}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void load(query).catch((err) => toast('error', errorMessage(err)))
          }}
        />
        <button type="button" className="btn" onClick={() => void load(query).catch((e) => toast('error', errorMessage(e)))}>
          {t('hub.searchAction')}
        </button>
      </div>
      {ready && items.length === 0 && <p className="muted">{t('hub.empty')}</p>}
      <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
        {items.map((item) => (
          <article key={`${item.kind}-${item.id}`} className="card">
            <div className="row">
              <strong>{locale === 'fa' && item.nameFa ? item.nameFa : item.name}</strong>
              <span className="chip">{item.kind === 'skill' ? t('hub.skill') : t('hub.tool')}</span>
              <span className="chip" dir="ltr">{item.version}</span>
              <span style={{ flex: 1 }} />
              <button type="button" className="btn" onClick={() => void openPreview(item)}>{t('hub.preview')}</button>
            </div>
            <p className="muted">{item.description}</p>
            <p className="muted">{t('hub.author')}: {item.author}</p>
          </article>
        ))}
      </div>
      {preview && (
        <div className="modal-backdrop" onClick={() => setPreview(null)}>
          <div className="modal" onClick={(event) => event.stopPropagation()}>
            <h2 style={{ marginTop: 0 }}>{t('hub.preview')}</h2>
            <p><strong>{preview.item.name}</strong></p>
            <p className="muted">{preview.item.description}</p>
            {preview.item.kind === 'tool' && <p className="muted">{t('hub.toolWarning')}</p>}
            <pre className="log-view" dir="ltr">{preview.content}</pre>
            <div className="row" style={{ marginTop: 12 }}>
              <button type="button" className="btn" onClick={() => setPreview(null)}>{t('hub.cancel')}</button>
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void install()}>{t('hub.install')}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
