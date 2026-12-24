import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import type { CatalogModel, EngineStatus, FitZone, HardwareInfo, InstalledModel, ModelStorage, RunPlanInfo, RuntimeInfo, SpecType } from '@shared/types'
import { preferredQwen4Pack, rankCatalog } from '@shared/catalog-rank'
import { STRATA_BASE_URL } from '@shared/strata'
import { useApp } from '../app-context'
import { engineStateLabel, hardwareNote, modelBlurb } from '../i18n'
import { copyToClipboard, errorMessage, formatGb, formatNumber } from '../utils/format'

function recommendPackId(model: CatalogModel, plans: Record<string, RunPlanInfo>): string {
  if (model.id === 'qwen4-35b-a3b') return preferredQwen4Pack(model)
  const ranked = [...model.packs].sort((a, b) => b.sizeGb - a.sizeGb)
  const comfortable = ranked.find((pack) => {
    const zone = plans[`${model.id}:${pack.id}`]?.zone
    return zone && zone !== 'too-big' && zone !== 'stream'
  })
  const runnable = ranked.find((pack) => plans[`${model.id}:${pack.id}`]?.zone !== 'too-big')
  return comfortable?.id ?? runnable?.id ?? model.packs[0]?.id ?? ''
}

function zoneClass(zone: FitZone): string {
  if (zone === 'great' || zone === 'ok') return 'good'
  if (zone === 'tight' || zone === 'cpu' || zone === 'stream') return 'warn'
  return 'bad'
}

function PathLine({ value, copyLabel }: { value: string; copyLabel: string }): ReactNode {
  return (
    <div className="path-line">
      <span className="path" title={value}>{value}</span>
      <button type="button" className="btn" onClick={() => void copyToClipboard(value)}>{copyLabel}</button>
    </div>
  )
}

export function Models({ onModelsChanged }: { onModelsChanged: () => void }): ReactNode {
  const { t, toast, setActiveModelId, patchSettings, locale } = useApp()
  const [hw, setHw] = useState<HardwareInfo | null>(null)
  const [catalog, setCatalog] = useState<CatalogModel[]>([])
  const [installed, setInstalled] = useState<InstalledModel[]>([])
  const [runtime, setRuntime] = useState<RuntimeInfo | null>(null)
  const [status, setStatus] = useState<EngineStatus | null>(null)
  const [query, setQuery] = useState('')
  const [onlyFit, setOnlyFit] = useState(false)
  const [plans, setPlans] = useState<Record<string, RunPlanInfo>>({})
  const [busy, setBusy] = useState(false)
  const [hfToken, setHfToken] = useState('')
  const [pickedPack, setPickedPack] = useState<Record<string, string>>({})
  const [strataFile, setStrataFile] = useState<{ path: string; present: boolean } | null>(null)
  const [strata, setStrata] = useState<Awaited<ReturnType<typeof window.rosa.engine.probeStrata>> | null>(null)
  const [importStorage, setImportStorage] = useState<ModelStorage>('copy')

  const refresh = useCallback(async (): Promise<void> => {
    const [hardware, models, have, rt, st, settings, probe] = await Promise.all([
      window.rosa.engine.hardware(),
      window.rosa.engine.catalog(),
      window.rosa.engine.installed(),
      window.rosa.engine.runtime(),
      window.rosa.engine.status(),
      window.rosa.settings.get(),
      window.rosa.engine.probeStrata()
    ])
    setHfToken(settings.hfToken ?? '')
    setHw(hardware)
    setCatalog(models)
    setInstalled(have)
    setRuntime(rt)
    setStatus(st)
    setStrata(probe)
    const next: Record<string, RunPlanInfo> = {}
    const picks: Record<string, string> = {}
    for (const model of models) {
      for (const pack of model.packs) {
        next[`${model.id}:${pack.id}`] = await window.rosa.engine.plan(model.id, pack.id)
      }
      picks[model.id] = recommendPackId(model, next)
    }
    setPlans(next)
    setPickedPack((prev) => ({ ...picks, ...prev }))
    setStrataFile(await window.rosa.engine.detectStrata())
  }, [])

  useEffect(() => {
    void refresh().catch((e) => toast('error', errorMessage(e)))
    return window.rosa.on('engine', (st) => setStatus(st))
  }, [refresh, toast])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    const filtered = catalog.filter((m) => {
      if (q && !`${m.name} ${m.family} ${m.params}`.toLowerCase().includes(q)) return false
      if (!onlyFit) return true
      const packId = pickedPack[m.id] ?? m.packs[0]?.id
      const plan = packId ? plans[`${m.id}:${packId}`] : undefined
      return !plan || plan.zone !== 'too-big'
    })
    return rankCatalog(filtered, plans, pickedPack)
  }, [catalog, onlyFit, pickedPack, plans, query])

  const installEngine = async (): Promise<void> => {
    setBusy(true)
    try {
      setRuntime(await window.rosa.engine.installRuntime())
      toast('success', t('models.engineReady'))
    } catch (e) {
      toast('error', errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const download = async (catalogId: string, packId: string): Promise<void> => {
    setBusy(true)
    try {
      await window.rosa.engine.install(catalogId, packId)
      await refresh()
    } catch (e) {
      toast('error', errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const start = async (id: string): Promise<void> => {
    setBusy(true)
    try {
      const st = await window.rosa.engine.start(id)
      setStatus(st)
      if (st.state === 'running' || st.state === 'starting') {
        await window.rosa.providers.saveModel({
          id: 'rosa-local',
          name: st.modelName || 'Rosa Local Engine',
          providerId: 'rosa-engine',
          local: true
        })
        setActiveModelId('rosa-local')
        await patchSettings({ defaultModelId: 'rosa-local', lastModelId: 'rosa-local' })
        onModelsChanged()
      } else if (st.error) toast('error', st.error)
    } catch (e) {
      toast('error', errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const setDefault = async (modelId: string, name: string): Promise<void> => {
    await window.rosa.providers.saveModel({ id: modelId, name, providerId: 'strata' })
    await patchSettings({ defaultModelId: modelId, lastModelId: modelId })
    setActiveModelId(modelId)
    onModelsChanged()
    toast('success', t('models.defaultSet'))
  }

  return (
    <div className="page models-page">
      <h1>{t('models.title')}</h1>
      <p className="muted">{t('models.subtitle')}</p>

      <section className="card" style={{ marginTop: 16 }}>
        <div className="row">
          <strong>{t('models.servers')}</strong>
          <span className={`chip ${strata?.ok ? 'good' : 'bad'}`}>{strata?.ok ? t('models.serverOn') : t('models.serverOff')}</span>
        </div>
        <p className="path" dir="ltr" data-latin-digits="true">{STRATA_BASE_URL}</p>
        {strata?.ok ? (
          <div className="models-grid" style={{ marginTop: 10 }}>
            {strata.models.map((model) => (
              <article key={model.id} className="card">
                <strong className="num">{model.name || model.id}</strong>
                <p className="muted">
                  {model.contextLength ? <>{t('models.context')} <span className="num">{formatNumber(model.contextLength)}</span></> : null}
                  {model.modalities?.length ? <> · {model.modalities.join(' + ')}</> : null}
                </p>
                <div className="row">
                  <button type="button" className="btn btn-primary" onClick={() => void setDefault(model.id, model.name || model.id)}>{t('models.setDefault')}</button>
                  <button type="button" className="btn" onClick={() => void window.rosa.engine.probeStrata().then(setStrata)}>{t('models.testServer')}</button>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <p className="muted">{t('models.serverOff')}</p>
        )}
      </section>

      <div className="models-grid" style={{ marginTop: 12 }}>
        <section className="card">
          <strong>{t('models.hardware')}</strong>
          {hw && (
            <div className="grid-2" style={{ marginTop: 10 }}>
              <div className="stat"><span className="muted">{t('models.cpu')}</span><b className="num">{formatNumber(hw.cpuCores)}</b><span className="muted path">{hw.cpuName}</span></div>
              <div className="stat"><span className="muted">{t('models.ram')}</span><b className="num">{formatGb(hw.ramGb)}</b></div>
              <div className="stat"><span className="muted">{t('models.gpu')}</span><b className="path">{hw.gpus[0]?.name ?? '—'}</b><span className="muted num">{hw.gpus[0] ? formatGb(hw.gpus[0].vramGb) : ''}</span></div>
              <div className="stat"><span className="muted">{t('models.backend')}</span><b className="num">{hw.recommendedBackend}</b></div>
              {hw.diskFreeGb != null && <div className="stat"><span className="muted">{t('models.disk')}</span><b className="num">{formatGb(hw.diskFreeGb)}</b></div>}
            </div>
          )}
          {hw?.notes && <p className="muted">{hw.notes.split(/\s+/).filter(Boolean).map((code) => hardwareNote(locale, code)).join(' ')}</p>}
        </section>
        <section className="card">
          <strong>{t('models.engine')}</strong>
          <p>{runtime?.updateAvailable ? t('models.engineUpdate') : runtime?.installed ? t('models.engineReady') : t('models.engineMissing')}</p>
          <p className="muted">{t('models.engineVersion')}: <span className="num">{runtime?.installedBuild || runtime?.build || 'b13465'}</span></p>
          <p><span className={`chip ${status?.state === 'running' ? 'good' : ''}`}>{status ? engineStateLabel(locale, status.state) : '…'}</span></p>
          {runtime?.path ? <PathLine value={runtime.path} copyLabel={t('models.copy')} /> : null}
          {runtime?.downloading && (
            <div className="progress" style={{ margin: '8px 0' }}>
              <span style={{ width: `${runtime.downloadPct ?? 0}%` }} />
            </div>
          )}
          <div className="row">
            {(!runtime?.installed || runtime.updateAvailable) && (
              <button type="button" className="btn btn-primary" disabled={busy || runtime?.downloading} onClick={() => void installEngine()}>
                {runtime?.downloading
                  ? runtime.updateAvailable
                    ? t('models.updatingEngine')
                    : t('models.installingEngine')
                  : runtime?.updateAvailable
                    ? t('models.updateEngine')
                    : t('models.installEngine')}
              </button>
            )}
            {runtime?.installed && status?.state !== 'running' && installed[0] && (
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void start(installed[0]!.id)}>{t('models.start')}</button>
            )}
            {status?.state === 'running' && (
              <button type="button" className="btn" onClick={() => void window.rosa.engine.stop().then(setStatus)}>{t('models.stop')}</button>
            )}
          </div>
        </section>
      </div>

      {status?.download && (
        <section className="card" style={{ marginTop: 12 }}>
          <div className="row">
            <strong>{status.download.label}</strong>
            <span className="muted">{formatNumber(Math.round(status.download.pct))}%</span>
            <button type="button" className="btn" onClick={() => void window.rosa.engine.cancelDownload()}>{t('models.cancel')}</button>
          </div>
          <div className="progress" style={{ marginTop: 8 }}><span style={{ width: `${status.download.pct}%` }} /></div>
        </section>
      )}

      <section className="card" style={{ marginTop: 12 }}>
        <strong>{t('models.import')}</strong>
        <div className="row" style={{ marginTop: 8 }}>
          <select className="select" style={{ maxWidth: 280 }} value={importStorage} onChange={(e) => setImportStorage(e.target.value as ModelStorage)}>
            <option value="copy">{t('models.importCopy')}</option>
            <option value="link">{t('models.importLink')}</option>
            <option value="inplace">{t('models.importInPlace')}</option>
          </select>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() => {
              void (async () => {
                const file = await window.rosa.engine.chooseGguf()
                if (!file) return
                setBusy(true)
                try {
                  await window.rosa.engine.importModel({ path: file, storage: importStorage })
                  await refresh()
                  onModelsChanged()
                } catch (e) {
                  toast('error', errorMessage(e))
                } finally {
                  setBusy(false)
                }
              })()
            }}
          >
            {t('models.import')}
          </button>
        </div>
        {strataFile?.present && (
          <div className="row" style={{ marginTop: 8 }}>
            <p className="muted" style={{ flex: 1 }}>{t('models.strataFound')}</p>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => {
                void (async () => {
                  setBusy(true)
                  try {
                    await window.rosa.engine.importModel({
                      path: strataFile.path,
                      storage: 'inplace',
                      catalogId: 'qwen4-35b-a3b',
                      packId: 'imported-ud-q6-k-xl',
                      name: 'Qwen4 35B A3B · UD-Q6_K_XL'
                    })
                    await refresh()
                    onModelsChanged()
                  } catch (e) {
                    toast('error', errorMessage(e))
                  } finally {
                    setBusy(false)
                  }
                })()
              }}
            >
              {t('models.strataRegister')}
            </button>
          </div>
        )}
      </section>

      <section className="card" style={{ marginTop: 12 }}>
        <strong>{t('models.mmproj')}</strong>
        {installed.length === 0 && <p className="muted">{t('models.noExtra')}</p>}
        {installed.map((model) => (
          <div key={model.id} className="extra-row">
            <span className="label">{model.name}</span>
            <p className="muted">{model.mmprojPath || model.draftPath ? '' : t('models.noExtra')}</p>
            {model.mmprojPath ? <PathLine value={model.mmprojPath} copyLabel={t('models.copy')} /> : null}
            {model.draftPath ? <PathLine value={model.draftPath} copyLabel={t('models.copy')} /> : null}
            <div className="row">
              <button
                type="button"
                className="btn"
                onClick={() => {
                  void window.rosa.engine.chooseExtra('mmproj').then(async (file) => {
                    if (!file) return
                    await window.rosa.engine.setExtras(model.id, { mmprojPath: file })
                    await refresh()
                  }).catch((e) => toast('error', errorMessage(e)))
                }}
              >
                {t('models.attachMmproj')}
              </button>
              <button type="button" className="btn" onClick={() => void window.rosa.engine.setExtras(model.id, { mmprojPath: '' }).then(() => refresh())}>{t('models.clearExtra')}</button>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  void window.rosa.engine.chooseExtra('draft').then(async (file) => {
                    if (!file) return
                    await window.rosa.engine.setExtras(model.id, { draftPath: file, specType: model.specType || 'draft-dflash', specDraftNMax: model.specDraftNMax || 7 })
                    await refresh()
                  }).catch((e) => toast('error', errorMessage(e)))
                }}
              >
                {t('models.attachDraft')}
              </button>
              <label className="row">
                <span className="muted">{t('models.specLabel')}</span>
                <select
                  className="select"
                  style={{ maxWidth: 180 }}
                  value={model.draftPath ? model.specType || 'draft-dflash' : ''}
                  onChange={(e) => {
                    const specType = e.target.value as SpecType
                    void window.rosa.engine.setExtras(model.id, { specType, draftPath: specType ? model.draftPath : '' }).then(() => refresh())
                  }}
                >
                  <option value="">{t('models.specOff')}</option>
                  <option value="draft-dflash">{t('models.specDflash')}</option>
                  <option value="draft-mtp">{t('models.specMtp')}</option>
                </select>
              </label>
            </div>
          </div>
        ))}
      </section>

      {installed.length > 0 && (
        <>
          <h2 className="section-title">{t('models.installed')}</h2>
          <div className="models-grid">
            {installed.map((model) => {
              const running = status?.state === 'running' && status.modelId === model.id
              return (
                <article key={model.id} className="card model-card">
                  <strong>{model.name}</strong>
                  <PathLine value={model.path} copyLabel={t('models.copy')} />
                  <div className="row">
                    {!running && <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void start(model.id)}>{t('models.start')}</button>}
                    {running && <span className="chip good">{t('models.running')}</span>}
                    <button type="button" className="btn btn-danger" onClick={() => void window.rosa.engine.remove(model.id).then(() => refresh())}>{t('models.remove')}</button>
                  </div>
                </article>
              )
            })}
          </div>
        </>
      )}

      <div className="row" style={{ margin: '18px 0 10px' }}>
        <input className="input" style={{ maxWidth: 280 }} placeholder={t('models.search')} value={query} onChange={(e) => setQuery(e.target.value)} />
        <button type="button" className={`btn ${onlyFit ? 'btn-primary' : ''}`} onClick={() => setOnlyFit(true)}>{t('models.recommended')}</button>
        <button type="button" className={`btn ${!onlyFit ? 'btn-primary' : ''}`} onClick={() => setOnlyFit(false)}>{t('models.all')}</button>
      </div>

      <div className="models-grid">
        {visible.map((model) => {
          const pack = model.packs.find((item) => item.id === pickedPack[model.id]) ?? model.packs[0]
          const plan = pack ? plans[`${model.id}:${pack.id}`] : undefined
          const have = installed.find((m) => m.catalogId === model.id)
          const running = status?.state === 'running' && have && status.modelId === have.id
          return (
            <article key={model.id} className="card model-card">
              <div className="row">
                <strong className="num">{model.name}</strong>
                <span className="chip num">{model.params}</span>
                {pack && hw && (() => {
                  const budget = hw.ramGb + hw.gpus.reduce((sum, gpu) => sum + gpu.vramGb, 0)
                  const resident = pack.sizeGb - (pack.lazyGb ?? 0)
                  const fits = resident <= budget && plan?.zone !== 'too-big'
                  return <span className={`chip ${fits ? 'good' : 'bad'}`}>{fits ? t('models.fits') : t('models.noFit')}</span>
                })()}
              </div>
              <p className="muted model-blurb">{modelBlurb(locale, model.id, model.description)}</p>
              {model.packs.length > 1 && (
                <label className="field">
                  <span className="label">{t('models.quant')}</span>
                  <select
                    className="select"
                    dir="ltr"
                    value={pack?.id ?? ''}
                    onChange={(e) => setPickedPack((prev) => ({ ...prev, [model.id]: e.target.value }))}
                  >
                    {model.packs.map((item) => (
                      <option key={item.id} value={item.id}>{item.label} · {formatGb(item.sizeGb)}</option>
                    ))}
                  </select>
                </label>
              )}
              {pack && (
                <p className="muted">
                  <span className="num">{pack.label}</span>
                  {' · '}
                  <span className="num">{formatGb(pack.sizeGb)}</span>
                </p>
              )}
              {pack?.gated && !hfToken && <p className="muted">{t('models.gatedHint')}</p>}
              {plan && (
                <p className="muted">
                  {t('models.plan')}: {t('models.context')} <span className="num">{formatNumber(plan.contextLength)}</span>
                  {' · '}
                  {t('models.layers')} <span className="num">{formatNumber(plan.gpuLayers)}</span>
                </p>
              )}
              <div className="row">
                {!have && pack && (
                  <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void download(model.id, pack.id)}>{t('models.download')}</button>
                )}
                {have && !running && (
                  <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void start(have.id)}>{t('models.start')}</button>
                )}
                {running && <span className="chip good">{t('models.running')}</span>}
                {have && (
                  <button type="button" className="btn btn-danger" onClick={() => void window.rosa.engine.remove(have.id).then(() => refresh())}>{t('models.remove')}</button>
                )}
              </div>
            </article>
          )
        })}
      </div>
    </div>
  )
}
