import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import type { MemoryEntry } from '@shared/types'
import { useApp } from '../app-context'
import { downloadText, errorMessage, formatNumber } from '../utils/format'

export function Memory(): ReactNode {
  const { t, toast } = useApp()
  const [entries, setEntries] = useState<MemoryEntry[]>([])
  const [profile, setProfile] = useState('')
  const [query, setQuery] = useState('')
  const [key, setKey] = useState('')
  const [content, setContent] = useState('')
  const [kind, setKind] = useState<MemoryEntry['kind']>('fact')
  const [editing, setEditing] = useState<string | null>(null)
  const [editText, setEditText] = useState('')
  const [cap, setCap] = useState({ used: 0, limit: 2200, userUsed: 0, userLimit: 1375 })

  const refresh = async (): Promise<void> => {
    const [list, user, capacity] = await Promise.all([
      window.rosa.memory.list(),
      window.rosa.memory.getUserProfile(),
      window.rosa.memory.capacity()
    ])
    setEntries(list)
    setProfile(user.text)
    setCap(capacity)
  }

  useEffect(() => {
    void refresh().catch((e) => toast('error', errorMessage(e)))
  }, [toast])

  const visible = query.trim()
    ? entries.filter((e) => `${e.key} ${e.content}`.toLowerCase().includes(query.trim().toLowerCase()))
    : entries

  return (
    <div className="page">
      <h1>{t('memory.title')}</h1>
      <p className="muted">
        {t('memory.subtitle')} · {t('memory.title')} {formatNumber(cap.used)}/{formatNumber(cap.limit)} · {t('memory.profile')} {formatNumber(cap.userUsed)}/{formatNumber(cap.userLimit)}
      </p>
      <div className="row" style={{ marginTop: 10 }}>
        <button
          type="button"
          className="btn"
          onClick={() => {
            void window.rosa.memory.importFromFolder().then(async (result) => {
              await refresh()
              if (result.memory || result.profile) toast('success', t('memory.importFolder'))
            }).catch((e) => toast('error', errorMessage(e)))
          }}
        >
          {t('memory.importFolder')}
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => {
            void window.rosa.memory.exportFiles().then((files) => {
              downloadText('MEMORY.md', files.memoryMd, 'text/markdown')
              downloadText('USER.md', files.userMd, 'text/markdown')
              toast('success', t('memory.exported'))
            }).catch((e) => toast('error', errorMessage(e)))
          }}
        >
          {t('memory.export')}
        </button>
      </div>
      <section className="card" style={{ marginTop: 14 }}>
        <div className="field">
          <span className="label">{t('memory.profile')}</span>
          <textarea className="textarea" value={profile} onChange={(e) => setProfile(e.target.value)} />
        </div>
        <button type="button" className="btn btn-primary" onClick={() => void window.rosa.memory.saveUserProfile(profile).then(async () => { await refresh(); toast('success', t('memory.saveProfile')) })}>
          {t('memory.saveProfile')}
        </button>
      </section>
      <section className="card" style={{ marginTop: 12 }}>
        <div className="grid-2">
          <div className="field"><span className="label">{t('memory.key')}</span><input className="input" value={key} onChange={(e) => setKey(e.target.value)} /></div>
          <div className="field">
            <span className="label">{t('memory.kind')}</span>
            <select className="select" value={kind} onChange={(e) => setKind(e.target.value as MemoryEntry['kind'])}>
              <option value="fact">{t('memory.kind.fact')}</option>
              <option value="preference">{t('memory.kind.preference')}</option>
              <option value="convention">{t('memory.kind.convention')}</option>
              <option value="lesson">{t('memory.kind.lesson')}</option>
              <option value="other">{t('memory.kind.other')}</option>
            </select>
          </div>
        </div>
        <div className="field"><span className="label">{t('memory.content')}</span><textarea className="textarea" value={content} onChange={(e) => setContent(e.target.value)} /></div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            void window.rosa.memory.add({ key, content, kind }).then(async () => {
              setKey('')
              setContent('')
              await refresh()
            }).catch((e) => toast('error', errorMessage(e)))
          }}
        >
          {t('memory.add')}
        </button>
      </section>
      <input className="input" style={{ marginTop: 14, maxWidth: 320 }} placeholder={t('memory.search')} value={query} onChange={(e) => setQuery(e.target.value)} />
      <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
        {visible.length === 0 && <p className="muted">{t('memory.empty')}</p>}
        {visible.map((entry) => (
          <article key={entry.id} className="card">
            <div className="row">
              <strong>{entry.key}</strong>
              <span className="chip">{t(`memory.kind.${entry.kind}`)}</span>
              <span style={{ flex: 1 }} />
              <button type="button" className="btn" onClick={() => { setEditing(entry.id); setEditText(entry.content) }}>{t('memory.edit')}</button>
              <button type="button" className="btn btn-danger" onClick={() => void window.rosa.memory.remove(entry.id).then(refresh)}>{t('memory.delete')}</button>
            </div>
            {editing === entry.id ? (
              <div className="field" style={{ marginTop: 8 }}>
                <textarea className="textarea" value={editText} onChange={(e) => setEditText(e.target.value)} />
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    void window.rosa.memory.update(entry.id, { content: editText }).then(async () => {
                      setEditing(null)
                      await refresh()
                    }).catch((e) => toast('error', errorMessage(e)))
                  }}
                >
                  {t('memory.save')}
                </button>
              </div>
            ) : (
              <p style={{ unicodeBidi: 'plaintext', textAlign: 'start' }}>{entry.content}</p>
            )}
          </article>
        ))}
      </div>
    </div>
  )
}
