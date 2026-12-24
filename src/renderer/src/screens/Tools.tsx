import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import type { CustomTool, ToolsetStatus } from '@shared/types'
import { useApp } from '../app-context'
import { errorMessage } from '../utils/format'

export function Tools(): ReactNode {
  const { t, toast } = useApp()
  const [sets, setSets] = useState<ToolsetStatus[]>([])
  const [custom, setCustom] = useState<CustomTool[]>([])
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [kind, setKind] = useState<'shell' | 'fetch'>('shell')
  const [template, setTemplate] = useState('')

  const refresh = async (): Promise<void> => {
    const [list, tools] = await Promise.all([window.rosa.tools.list(), window.rosa.tools.custom()])
    setSets(list)
    setCustom(tools)
  }

  useEffect(() => {
    void refresh().catch((e) => toast('error', errorMessage(e)))
  }, [toast])

  const save = async (): Promise<void> => {
    try {
      await window.rosa.tools.saveCustom({
        id: '',
        name,
        description,
        kind,
        template,
        parameters: { type: 'object', properties: {} },
        enabled: true,
        createdBy: 'user',
        createdAt: 0,
        updatedAt: 0
      })
      setName('')
      setDescription('')
      setTemplate('')
      await refresh()
    } catch (e) {
      toast('error', errorMessage(e))
    }
  }

  return (
    <div className="page">
      <h1>{t('tools.title')}</h1>
      <p className="muted">{t('tools.subtitle')}</p>
      <h2 style={{ fontSize: 16 }}>{t('tools.builtin')}</h2>
      <div className="grid-2">
        {sets.map((tool) => (
          <label key={tool.id} className="card row tool-card">
            <input
              type="checkbox"
              checked={tool.enabled}
              onChange={(e) => void window.rosa.tools.setEnabled(tool.id, e.target.checked).then(setSets)}
            />
            <span>
              <strong>{t(`tools.set.${tool.id}` as 'tools.set.web')}</strong>
              <div className="muted">{t(`tools.set.${tool.id}.desc` as 'tools.set.web.desc')}</div>
            </span>
          </label>
        ))}
      </div>
      <h2 style={{ fontSize: 16 }}>{t('tools.custom')}</h2>
      <section className="card">
        <p className="muted">{t('tools.hint')}</p>
        <div className="grid-2">
          <div className="field"><span className="label">{t('tools.name')}</span><input className="input" dir="ltr" value={name} onChange={(e) => setName(e.target.value)} /></div>
          <div className="field">
            <span className="label">{t('tools.kind')}</span>
            <select className="select" value={kind} onChange={(e) => setKind(e.target.value as 'shell' | 'fetch')}>
              <option value="shell">{t('tools.shell')}</option>
              <option value="fetch">{t('tools.fetch')}</option>
            </select>
          </div>
        </div>
        <div className="field"><span className="label">{t('tools.description')}</span><input className="input" value={description} onChange={(e) => setDescription(e.target.value)} /></div>
        <div className="field"><span className="label">{t('tools.template')}</span><input className="input" dir="ltr" value={template} onChange={(e) => setTemplate(e.target.value)} /></div>
        <button type="button" className="btn btn-primary" onClick={() => void save()}>{t('tools.save')}</button>
      </section>
      <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
        {custom.map((tool) => (
          <article key={tool.id} className="card">
            <div className="row">
              <strong dir="ltr">{tool.name}</strong>
              <span className="chip">{tool.kind}</span>
              <span className="chip">{tool.createdBy}</span>
              {tool.source && <span className="chip" dir="ltr">{tool.source}</span>}
              {tool.source?.startsWith('community:') && tool.consented !== true && (
                <button type="button" className="btn" onClick={() => void window.rosa.tools.consentCustom(tool.id).then(refresh)}>{t('tools.consent')}</button>
              )}
              <span style={{ flex: 1 }} />
              <label className="row">
                <input
                  type="checkbox"
                  checked={tool.enabled}
                  onChange={(e) => void window.rosa.tools.saveCustom({ ...tool, enabled: e.target.checked }).then(refresh)}
                />
                {tool.enabled ? t('tools.enabled') : t('tools.disabled')}
              </label>
              <button type="button" className="btn btn-danger" onClick={() => void window.rosa.tools.removeCustom(tool.id).then(refresh)}>{t('tools.delete')}</button>
            </div>
            <p className="muted">{tool.description}</p>
            <code dir="ltr">{tool.template}</code>
          </article>
        ))}
      </div>
    </div>
  )
}
