import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { groupSyncTimeline } from '@shared/sync-events'
import { useApp } from '../app-context'
import { copyToClipboard, errorMessage } from '../utils/format'
import { readableSyncError } from '@shared/sync-events'
import { localeTag } from '../i18n'

type SyncStatus = Awaited<ReturnType<typeof window.rosa.sync.status>>

export function Sync(): ReactNode {
  const { t, toast, locale, navigate } = useApp()
  const [status, setStatus] = useState<SyncStatus | null>(null)
  const [address, setAddress] = useState('')
  const [code, setCode] = useState('')
  const [learn, setLearn] = useState<{ at: number; text: string }[]>([])
  const [open, setOpen] = useState<Record<string, boolean>>({})

  const refresh = async (): Promise<void> => {
    setStatus(await window.rosa.sync.status())
    setLearn(await window.rosa.sync.learnLog())
  }

  useEffect(() => {
    void refresh().catch((e) => toast('error', errorMessage(e)))
    const timer = setInterval(() => void refresh().catch(() => undefined), 4000)
    const stop = window.rosa.on('sync', () => {
      void refresh().catch(() => undefined)
    })
    return () => {
      clearInterval(timer)
      stop()
    }
  }, [toast])

  const when = (value: number): string => (value ? new Date(value).toLocaleString(localeTag(locale)) : t('sync.never'))
  const timeline = groupSyncTimeline(status?.events ?? [])
  const resultText = (result?: string): string => {
    if (result === 'added') return t('sync.added')
    if (result === 'updated') return t('sync.updated')
    if (result === 'skipped') return t('sync.skipped')
    if (result === 'conflict') return t('sync.conflict')
    return ''
  }
  const viewItem = (kind?: string): void => {
    if (kind === 'skill') navigate('skills')
    else if (kind === 'tool') navigate('tools')
    else navigate('memory')
  }

  return (
    <div className="page">
      <h1>{t('sync.title')}</h1>
      <p className="muted">{t('sync.subtitle')}</p>

      <section className="card" style={{ marginTop: 14 }}>
        <strong>{t('sync.thisPc')}</strong>
        <p className="muted" style={{ marginTop: 8 }}>{t('sync.thisPcHint')}</p>
        {(status?.addresses ?? []).length === 0 && <p className="muted">{t('sync.noAddress')}</p>}
        {(status?.addresses ?? []).map((item) => (
          <div className="row" key={`${item.name}:${item.address}`} style={{ marginTop: 8 }}>
            <span className="path">{item.address}:{status?.port ?? 8758}</span>
            <span className="muted">{item.name}</span>
            {item.preferred && item.address === status?.address && <span>{t('sync.preferred')}</span>}
            <button
              type="button"
              className="btn"
              onClick={() => {
                void copyToClipboard(`${item.address}:${status?.port ?? 8758}`).then((ok) => {
                  if (ok) toast('success', t('sync.copy'))
                })
              }}
            >
              {t('sync.copy')}
            </button>
          </div>
        ))}
      </section>

      {status?.inboundBlocked && (
        <section className="card" style={{ marginTop: 12 }}>
          <strong>{t('sync.firewall')}</strong>
          <p className="muted" style={{ marginTop: 8 }}>{t('sync.firewallHint')}</p>
          <pre className="log-view" style={{ marginTop: 8, whiteSpace: 'pre-wrap' }}>{status.firewallCommand}</pre>
          <button
            type="button"
            className="btn"
            style={{ marginTop: 8 }}
            onClick={() => {
              void copyToClipboard(status.firewallCommand).then((ok) => {
                if (ok) toast('success', t('sync.firewallCopy'))
              })
            }}
          >
            {t('sync.firewallCopy')}
          </button>
        </section>
      )}

      <section className="card" style={{ marginTop: 14 }}>
        <strong>{t('sync.pair')}</strong>
        <p className="muted" style={{ marginTop: 8 }}>{t('sync.pairHint')}</p>
        <div className="row" style={{ marginTop: 8 }}>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              void window.rosa.sync.showCode().then(async (shown) => {
                toast('success', shown.code)
                await refresh()
              }).catch((e) => toast('error', readableSyncError(errorMessage(e), locale)))
            }}
          >
            {t('sync.showCode')}
          </button>
          {status?.pairingCode && <strong className="num">{status.pairingCode}</strong>}
        </div>
        <div className="row" style={{ marginTop: 8 }}>
          <input className="input" value={address} onChange={(e) => setAddress(e.target.value)} placeholder={t('sync.address')} />
          <input className="input" value={code} onChange={(e) => setCode(e.target.value)} placeholder={t('sync.code')} />
          <button
            type="button"
            className="btn"
            onClick={() => {
              void window.rosa.sync.pair(address, code).then(async () => {
                toast('success', t('sync.paired'))
                setCode('')
                await refresh()
              }).catch((e) => toast('error', readableSyncError(errorMessage(e), locale)))
            }}
          >
            {t('sync.pairNow')}
          </button>
        </div>
        {(status?.discovered ?? []).map((peer) => (
          <div className="row" key={peer.id} style={{ marginTop: 8 }}>
            <span>{peer.name}</span>
            <span className="muted path">{peer.host}:{peer.port}</span>
            <button type="button" className="btn" onClick={() => setAddress(`${peer.host}:${peer.port}`)}>{t('sync.usePeer')}</button>
          </div>
        ))}
      </section>

      <section className="card" style={{ marginTop: 12 }}>
        <strong>{t('sync.peers')}</strong>
        {(status?.peers ?? []).length === 0 && <p className="muted">{t('sync.noPeers')}</p>}
        {(status?.peers ?? []).map((peer) => (
          <div className="row" key={peer.id} style={{ marginTop: 8 }}>
            <span className={`peer-dot ${peer.online ? 'on' : ''}`} />
            <span>{peer.host} / {peer.name}</span>
            <span className="muted">{peer.online ? t('sync.online') : t('sync.offline')}</span>
            <span className="muted">{t('sync.lastSync')} {when(peer.lastSyncAt)}</span>
            <span className="muted">{peer.lastDetail}</span>
            <button
              type="button"
              className="btn"
              onClick={() => {
                void window.rosa.sync.syncNow(peer.id).then(refresh).catch((e) => toast('error', readableSyncError(errorMessage(e), locale)))
              }}
            >
              {t('sync.now')}
            </button>
          </div>
        ))}
      </section>

      <section className="card" style={{ marginTop: 12 }}>
        <strong>{t('sync.activity')}</strong>
        {timeline.length === 0 && <p className="muted">{t('sync.noActivity')}</p>}
        <div className="sync-timeline">
          {timeline.map((group) => {
            const expanded = open[group.id] ?? group === timeline[0]
            return (
              <div key={group.id} className={group.kind === 'sync' ? 'sync-group' : 'sync-event'}>
                <div className="sync-group-head">
                  <span>{group.text}</span>
                  <span className="muted">{group.host ? `${group.host} / ${group.peerName}` : group.peerName}</span>
                  <span className="muted">{when(group.at)}</span>
                  {group.kind === 'sync' && group.items.length > 0 && (
                    <button type="button" className="btn" onClick={() => setOpen((prev) => ({ ...prev, [group.id]: !expanded }))}>
                      {expanded ? t('sync.collapse') : t('sync.expand')}
                    </button>
                  )}
                </div>
                {group.kind === 'sync' && expanded && group.items.map((event) => (
                  <div className="row" key={event.id} style={{ marginTop: 6 }}>
                    <span>{event.item?.direction === 'sent' ? t('sync.sent') : t('sync.received')}</span>
                    <span>{event.item?.title}</span>
                    <span className="muted">{resultText(event.item?.result)}</span>
                    {event.item && (
                      <button type="button" className="btn" onClick={() => viewItem(event.item?.kind)}>{t('sync.view')}</button>
                    )}
                    {event.item?.direction === 'received' && event.item.logId && !event.item.undone && event.item.result !== 'skipped' && (
                      <button
                        type="button"
                        className="btn"
                        onClick={() => {
                          void window.rosa.sync.undo(event.item!.logId!, event.item!.id).then(refresh).catch((e) => toast('error', readableSyncError(errorMessage(e), locale)))
                        }}
                      >
                        {t('sync.undo')}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )
          })}
        </div>
      </section>

      <section className="card" style={{ marginTop: 12 }}>
        <strong>{t('learn.title')}</strong>
        <p className="muted" style={{ marginTop: 8 }}>{t('learn.hint')}</p>
        {learn.length === 0 && <p className="muted">{t('learn.empty')}</p>}
        <pre className="log-view">{learn.map((line) => `${when(line.at)}  ${line.text}`).join('\n')}</pre>
      </section>
    </div>
  )
}
