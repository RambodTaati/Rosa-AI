import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import type { SkillInfo } from '@shared/types'
import { useApp } from '../app-context'
import { errorMessage } from '../utils/format'

export function Skills(): ReactNode {
  const { t, toast } = useApp()
  const [skills, setSkills] = useState<SkillInfo[]>([])
  const [selected, setSelected] = useState<SkillInfo | null>(null)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [body, setBody] = useState('')

  const refresh = async (): Promise<void> => {
    setSkills(await window.rosa.skills.list())
  }

  useEffect(() => {
    void refresh().catch((e) => toast('error', errorMessage(e)))
  }, [toast])

  const open = async (id: string): Promise<void> => {
    const skill = await window.rosa.skills.get(id)
    setSelected(skill)
    setName(skill.name)
    setDescription(skill.description)
    setBody(skill.body ?? '')
  }

  const create = (): void => {
    setSelected(null)
    setName('')
    setDescription('')
    setBody('')
  }

  const save = async (): Promise<void> => {
    try {
      const saved = await window.rosa.skills.save({
        id: selected?.id,
        name,
        description,
        body,
        category: selected?.category ?? 'created',
        enabled: selected?.enabled ?? true
      })
      await refresh()
      await open(saved.id)
      toast('success', t('skills.save'))
    } catch (e) {
      toast('error', errorMessage(e))
    }
  }

  return (
    <div className="page">
      <div className="row">
        <div>
          <h1>{t('skills.title')}</h1>
          <p className="muted">{t('skills.subtitle')}</p>
        </div>
        <span style={{ flex: 1 }} />
        <button
          type="button"
          className="btn"
          onClick={() => {
            void window.rosa.skills.importFromFolder().then(async (result) => {
              await refresh()
              if (result.imported) toast('success', `${t('skills.importFolder')}: ${result.imported}`)
            }).catch((e) => toast('error', errorMessage(e)))
          }}
        >
          {t('skills.importFolder')}
        </button>
        <button type="button" className="btn btn-primary" onClick={create}>{t('skills.new')}</button>
      </div>
      <div className="split" style={{ marginTop: 14 }}>
        <div className="card" style={{ padding: 8 }}>
          {skills.map((s) => (
            <button
              key={s.id}
              type="button"
              className={`nav-item ${selected?.id === s.id ? 'active' : ''}`}
              onClick={() => void open(s.id)}
            >
              <span style={{ flex: 1, textAlign: 'start' }}>{s.name}</span>
              <span className="chip">{s.source === 'bundled' ? t('skills.bundled') : t('skills.created')}</span>
            </button>
          ))}
        </div>
        <div className="card">
          {!name && !selected && !body ? <p className="muted">{t('skills.empty')}</p> : null}
          <div className="field"><span className="label">{t('skills.name')}</span><input className="input" dir="auto" value={name} onChange={(e) => setName(e.target.value)} /></div>
          <div className="field"><span className="label">{t('skills.description')}</span><input className="input" dir="auto" value={description} onChange={(e) => setDescription(e.target.value)} /></div>
          <div className="field"><span className="label">{t('skills.body')}</span><textarea className="textarea" dir="auto" value={body} onChange={(e) => setBody(e.target.value)} /></div>
          {selected && (
            <label className="row" style={{ marginBottom: 10 }}>
              <input
                type="checkbox"
                checked={selected.enabled}
                onChange={(e) => {
                  void window.rosa.skills.setEnabled(selected.id, e.target.checked).then(async (list) => {
                    setSkills(list)
                    setSelected({ ...selected, enabled: e.target.checked })
                  })
                }}
              />
              {t('skills.enabled')}
            </label>
          )}
          <div className="row">
            <button type="button" className="btn btn-primary" onClick={() => void save()}>{t('skills.save')}</button>
            {selected && (
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => {
                  void window.rosa.skills.remove(selected.id).then(async () => {
                    create()
                    await refresh()
                  })
                }}
              >
                {t('skills.delete')}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
