import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import type { ServeStatus } from '@shared/types'
import { useApp } from '../app-context'
import { copyToClipboard, errorMessage } from '../utils/format'

const TOOLS = ['claude-code', 'codex', 'opencode', 'hermes', 'other'] as const

export function Serve(): ReactNode {
  const { t, toast } = useApp()
  const [status, setStatus] = useState<ServeStatus | null>(null)
  const [tool, setTool] = useState<(typeof TOOLS)[number]>('claude-code')
  const [instructions, setInstructions] = useState('')

  const refresh = async (): Promise<void> => {
    setStatus(await window.rosa.serve.status())
  }

  useEffect(() => {
    void refresh().catch((e) => toast('error', errorMessage(e)))
  }, [toast])

  useEffect(() => {
    void window.rosa.serve.connectInstructions(tool).then(setInstructions).catch(() => setInstructions(''))
  }, [tool, status?.running])

  const copy = async (text: string): Promise<void> => {
    if (await copyToClipboard(text)) toast('success', t('serve.copied'))
  }

  return (
    <div className="page">
      <h1>{t('serve.title')}</h1>
      <p className="muted">{t('serve.subtitle')}</p>
      <div className="card" style={{ marginTop: 16 }}>
        <div className="row">
          {status?.running ? (
            <button type="button" className="btn" onClick={() => void window.rosa.serve.stop().then(setStatus)}>{t('serve.stop')}</button>
          ) : (
            <button type="button" className="btn btn-primary" onClick={() => void window.rosa.serve.start().then(setStatus).catch((e) => toast('error', errorMessage(e)))}>{t('serve.start')}</button>
          )}
          <span className={`chip ${status?.running ? 'good' : ''}`}>{status?.running ? status.advertisedModel : 'stopped'}</span>
        </div>
        {status && (
          <div style={{ marginTop: 12 }}>
            <Field label={t('serve.openai')} value={status.openaiUrl} onCopy={() => void copy(status.openaiUrl)} copyLabel={t('serve.copy')} />
            <Field label={t('serve.anthropic')} value={status.anthropicUrl} onCopy={() => void copy(status.anthropicUrl)} copyLabel={t('serve.copy')} />
            <Field label={t('serve.key')} value={status.apiKey} onCopy={() => void copy(status.apiKey)} copyLabel={t('serve.copy')} />
          </div>
        )}
      </div>
      <div className="card" style={{ marginTop: 12 }}>
        <div className="row">
          <strong>{t('serve.instructions')}</strong>
          <select className="select" style={{ maxWidth: 200 }} value={tool} onChange={(e) => setTool(e.target.value as typeof tool)}>
            {TOOLS.map((id) => <option key={id} value={id}>{id}</option>)}
          </select>
        </div>
        <pre className="log-view" style={{ marginTop: 10 }}>{instructions}</pre>
      </div>
    </div>
  )
}

function Field({ label, value, onCopy, copyLabel }: { label: string; value: string; onCopy: () => void; copyLabel: string }): ReactNode {
  return (
    <div className="field">
      <span className="label">{label}</span>
      <div className="row">
        <input className="input" dir="ltr" readOnly value={value} />
        <button type="button" className="btn" onClick={onCopy}>{copyLabel}</button>
      </div>
    </div>
  )
}
