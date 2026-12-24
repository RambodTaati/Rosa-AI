import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import type { EngineStatus, HardwareInfo, LogLine } from '@shared/types'
import { useApp } from '../app-context'
import { engineStateLabel } from '../i18n'
import { formatGb, formatMb, formatUptime } from '../utils/format'

export function Monitor(): ReactNode {
  const { t, locale } = useApp()
  const [status, setStatus] = useState<EngineStatus | null>(null)
  const [hw, setHw] = useState<HardwareInfo | null>(null)
  const [logs, setLogs] = useState<LogLine[]>([])

  useEffect(() => {
    void window.rosa.engine.status().then(setStatus)
    void window.rosa.engine.hardware().then(setHw)
    const loadLogs = (): void => {
      void window.rosa.engine.logs(80).then(setLogs)
    }
    loadLogs()
    const timer = setInterval(() => {
      void window.rosa.engine.status().then(setStatus)
      loadLogs()
    }, 2000)
    const off = window.rosa.on('engine', setStatus)
    return () => {
      clearInterval(timer)
      off()
    }
  }, [])

  return (
    <div className="page">
      <h1>{t('monitor.title')}</h1>
      <p className="muted">{t('monitor.subtitle')}</p>
      <div className="grid-2" style={{ marginTop: 16 }}>
        <div className="card stat"><span className="muted">{t('monitor.state')}</span><b>{status ? engineStateLabel(locale, status.state) : '—'}</b><span className="num">{status?.modelName}</span></div>
        <div className="card stat"><span className="muted">{t('monitor.speed')}</span><b>{status?.speedTokS ? `${status.speedTokS.toFixed(1)} tok/s` : '—'}</b></div>
        <div className="card stat"><span className="muted">{t('monitor.uptime')}</span><b>{status?.uptimeS != null ? formatUptime(status.uptimeS) : '—'}</b></div>
        <div className="card stat"><span className="muted">{t('monitor.memory')}</span><b>{status?.memUsedMb != null ? formatMb(status.memUsedMb) : '—'}</b></div>
        <div className="card stat"><span className="muted">{t('models.context')}</span><b>{status?.contextLength ?? '—'}</b></div>
        <div className="card stat"><span className="muted">{t('models.layers')}</span><b>{status?.gpuLayers ?? '—'}</b></div>
        <div className="card stat"><span className="muted">{t('models.placement')}</span><b>{status?.placement ? t(`models.placement.${status.placement}`) : '—'}</b></div>
        <div className="card stat"><span className="muted">{t('models.moeCache')}</span><b className="num">{status?.moeCacheMib ? `${status.moeCacheMib} MiB` : '—'}</b></div>
      </div>
      {status?.state !== 'running' && <p className="muted" style={{ marginTop: 12 }}>{t('monitor.stopped')}</p>}
      {status?.error && <p style={{ color: 'var(--st-danger)' }}>{status.error}</p>}
      {hw && (
        <p className="muted">
          <span className="path">{hw.cpuName}</span>
          {' · '}
          <span className="num">{formatGb(hw.ramGb)}</span>
          {' · '}
          <span className="path">{hw.gpus.map((g) => g.name).join(', ') || 'CPU'}</span>
        </p>
      )}
      <h2 style={{ fontSize: 16 }}>{t('monitor.logs')}</h2>
      <div className="log-view">{logs.map((l) => `${new Date(l.ts).toLocaleTimeString()} ${l.message}`).join('\n') || '—'}</div>
    </div>
  )
}
