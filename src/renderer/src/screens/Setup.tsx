import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import type { AppSettings, CatalogModel, EngineStatus, HardwareInfo, RunPlanInfo, RuntimeInfo } from '@shared/types'
import { modelFolderLabel } from '@shared/install-layout'
import { hardwareNote, isRtlLocale, makeT, modelBlurb } from '../i18n'
import type { Locale } from '../i18n'
import { LanguagePicker } from '../components/LanguagePicker'
import { errorMessage, formatGb } from '../utils/format'
import { continuousLearningDefault } from '@shared/learn-schedule'

function megabytes(bytes: number): string {
  return `${Math.max(1, Math.round(bytes / 1e6))} MB`
}

export function Setup({
  settings,
  onDone,
  toast
}: {
  settings: AppSettings
  onDone: (next: AppSettings) => Promise<void>
  toast: (kind: 'error' | 'info' | 'success', text: string) => void
}): ReactNode {
  const [locale, setLocale] = useState<Locale>(settings.locale)
  const t = makeT(locale)
  const [step, setStep] = useState(0)
  const [hw, setHw] = useState<HardwareInfo | null>(null)
  const [runtime, setRuntime] = useState<RuntimeInfo | null>(null)
  const [models, setModels] = useState<CatalogModel[]>([])
  const [plans, setPlans] = useState<Record<string, RunPlanInfo>>({})
  const [picked, setPicked] = useState<string>('')
  const [packIds, setPackIds] = useState<Record<string, string>>({})
  const [modelsDir, setModelsDir] = useState(settings.modelsDir)
  const [status, setStatus] = useState<EngineStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [continuous, setContinuous] = useState(false)

  useEffect(() => {
    setContinuous(continuousLearningDefault())
  }, [])

  useEffect(() => {
    document.documentElement.lang = locale
    document.documentElement.dir = isRtlLocale(locale) ? 'rtl' : 'ltr'
    document.documentElement.dataset.theme = settings.theme
  }, [locale, settings.theme])

  useEffect(() => {
    return window.rosa.on('engine', (st) => {
      setStatus(st)
      if (st.download == null) void window.rosa.engine.runtime().then(setRuntime).catch(() => undefined)
    })
  }, [])

  const look = async (): Promise<void> => {
    setBusy(true)
    try {
      await window.rosa.settings.set({ locale })
      const hardware = await window.rosa.engine.hardware()
      setHw(hardware)
      const rt = await window.rosa.engine.runtime()
      setRuntime(rt)
      const rec = await window.rosa.engine.recommended()
      const list = rec.length ? rec : await window.rosa.engine.catalog()
      setModels(list)
      const next: Record<string, RunPlanInfo> = {}
      const packIds: Record<string, string> = {}
      for (const model of list) {
        const packPlans: { id: string; sizeGb: number; zone: string }[] = []
        for (const pack of model.packs) {
          const plan = await window.rosa.engine.plan(model.id, pack.id)
          packPlans.push({ id: pack.id, sizeGb: pack.sizeGb, zone: plan.zone })
          if (!next[model.id] || pack.id === model.packs[0]?.id) next[model.id] = plan
        }
        const ranked = [...packPlans].sort((a, b) => b.sizeGb - a.sizeGb)
        const chosen =
          ranked.find((item) => item.zone !== 'too-big' && item.zone !== 'stream') ??
          ranked.find((item) => item.zone !== 'too-big') ??
          packPlans[0]
        if (chosen) {
          packIds[model.id] = chosen.id
          next[model.id] = await window.rosa.engine.plan(model.id, chosen.id)
        }
      }
      setPlans(next)
      setPackIds(packIds)
      const preferred = list.find((model) => model.recommended) ?? list[0]
      if (preferred) setPicked(preferred.id)
      const current = await window.rosa.settings.get()
      setModelsDir(current.modelsDir)
      setStep(rt.installed && !rt.updateAvailable ? 2 : 1)
    } catch (e) {
      toast('error', errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const installEngine = async (): Promise<void> => {
    setBusy(true)
    const timer = setInterval(() => {
      void window.rosa.engine.runtime().then(setRuntime).catch(() => undefined)
    }, 400)
    try {
      setRuntime(await window.rosa.engine.installRuntime())
      setStep(2)
    } catch (e) {
      toast('error', errorMessage(e))
      setRuntime(await window.rosa.engine.runtime())
    } finally {
      clearInterval(timer)
      setBusy(false)
    }
  }

  const installLocalEngine = async (): Promise<void> => {
    const archive = await window.rosa.engine.chooseEngineArchive()
    if (!archive) return
    setBusy(true)
    try {
      setRuntime(await window.rosa.engine.installRuntimeFromFile(archive))
      setStep(2)
    } catch (e) {
      toast('error', errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const downloadAndStart = async (): Promise<void> => {
    const model = models.find((m) => m.id === picked)
    const pack = model?.packs.find((item) => item.id === packIds[model.id]) ?? model?.packs[0]
    if (!model || !pack) {
      setStep(3)
      return
    }
    setBusy(true)
    setStep(3)
    try {
      const installed = await window.rosa.engine.install(model.id, pack.id)
      const st = await window.rosa.engine.start(installed.id)
      if (st.error) toast('error', st.error)
      else {
        await window.rosa.providers.saveModel({ id: 'rosa-local', name: model.name, providerId: 'rosa-engine', local: true })
        await window.rosa.settings.set({ defaultModelId: 'rosa-local', lastModelId: 'rosa-local' })
      }
      await finish()
    } catch (e) {
      toast('error', errorMessage(e))
      setStep(2)
    } finally {
      setBusy(false)
    }
  }

  const finish = async (): Promise<void> => {
    setBusy(true)
    try {
      await window.rosa.settings.set({ locale, theme: 'light', continuousLearning: continuous })
      const next = await window.rosa.setup.complete('local', 'rosa-engine', '', 'rosa-local')
      await onDone(next)
    } catch (e) {
      toast('error', errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const offer = runtime?.recommended
  const gpu = hw?.gpus.find((g) => g.vramGb > 0) ?? hw?.gpus[0]
  const download = status?.download

  return (
    <div className="setup">
      <div className="setup-card">
        <h1>{step === 0 ? t('setup.welcome') : step === 1 ? t('setup.engineTitle') : step === 3 ? t('setup.preparing') : t('setup.modelTitle')}</h1>
        <p className="muted">{t('setup.subtitle')}</p>
        <div className="row" style={{ margin: '12px 0' }}>
          <span className="muted">{t('setup.language')}</span>
          <LanguagePicker locale={locale} label={t('setup.language')} onChange={setLocale} />
        </div>

        {step === 0 && (
          <div>
            <label className="row" style={{ marginBottom: 12 }}>
              <input type="checkbox" checked={continuous} onChange={(e) => setContinuous(e.target.checked)} />
              <span>{t('setup.continuous')}</span>
            </label>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void look()}>
              {busy ? t('setup.looking') : t('setup.start')}
            </button>
          </div>
        )}

        {step === 1 && (
          <div>
            {gpu ? (
              <p>
                {t('setup.foundGpu')}
                <br />
                <strong className="path">{gpu.name}</strong>
                {gpu.vramGb > 0 && (
                  <>
                    {' · '}
                    <span className="num">{formatGb(gpu.vramGb)}</span>
                  </>
                )}
                {hw?.nvidiaDriverMajor != null && (
                  <>
                    {' · '}
                    {t('setup.driver')} <span className="num">{hw.nvidiaDriverMajor}</span>
                  </>
                )}
              </p>
            ) : (
              <p>{t('setup.noGpu')}</p>
            )}
            {hw?.notes && <p className="muted">{hw.notes.split(/\s+/).filter(Boolean).map((code) => hardwareNote(locale, code)).join(' ')}</p>}
            {offer && (
              <p>
                {t('setup.engineNeed')}
                <br />
                <strong>
                  {t('setup.engineForCard')}: <span className="num">{megabytes(offer.bytes)}</span>
                </strong>
                <br />
                <span className="muted path">{offer.filename}</span>
              </p>
            )}
            <p className="muted">{t('setup.engineChecked')}</p>
            {runtime?.componentsDir && <p className="muted"><span className="path">{runtime.componentsDir}</span></p>}
            {(busy || runtime?.downloading) && (
              <div style={{ margin: '10px 0' }}>
                <div className="progress"><span style={{ width: `${runtime?.downloadPct ?? 0}%` }} /></div>
                <p className="muted"><span className="num">{runtime?.downloadPct ?? 0}%</span> · {t('setup.resumeHint')}</p>
              </div>
            )}
            <div className="row">
              <button type="button" className="btn btn-primary" disabled={busy || !offer} onClick={() => void installEngine()}>
                {busy ? t('setup.downloadingEngine') : runtime?.updateAvailable ? t('models.updateEngine') : t('setup.downloadEngine')}
              </button>
              {runtime?.updateAvailable && (
                <button type="button" className="btn" disabled={busy} onClick={() => setStep(2)}>
                  {t('setup.laterEngine')}
                </button>
              )}
              <button type="button" className="btn" disabled={busy} onClick={() => void installLocalEngine()}>
                {t('setup.haveFile')}
              </button>
              <button type="button" className="btn" disabled={busy} onClick={() => setStep(2)}>
                {t('setup.laterEngine')}
              </button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div>
            <div className="onboard-folder row" style={{ marginBottom: 12 }}>
              <div>
                <strong>{t('setup.modelFolder')}</strong>
                <div className="muted"><span className="path">{modelFolderLabel(modelsDir)}</span></div>
              </div>
            </div>
            <div className="grid-2">
              {models.slice(0, 8).map((model) => (
                <button
                  key={model.id}
                  type="button"
                  className={`card setup-model ${picked === model.id ? 'picked' : ''}`}
                  onClick={() => setPicked(model.id)}
                >
                  <strong><span className="num">{model.name}</span></strong>
                  {model.recommended && <span className="chip good">{t('setup.recommended')}</span>}
                  <div className="muted"><span className="num">{(model.packs.find((item) => item.id === packIds[model.id]) ?? model.packs[0])?.label} · {(model.packs.find((item) => item.id === packIds[model.id]) ?? model.packs[0]) ? formatGb((model.packs.find((item) => item.id === packIds[model.id]) ?? model.packs[0])!.sizeGb) : ''}</span></div>
                  <div className="muted">{modelBlurb(locale, model.id, model.description)}</div>
                  {plans[model.id] && (
                    <div className="muted">
                      {t('models.context')} <span className="num">{plans[model.id].contextLength.toLocaleString('en-US')}</span>
                      {' · '}
                      {t('models.layers')} <span className="num">{plans[model.id].gpuLayers}</span>
                      {' · '}
                      {t(`models.placement.${plans[model.id].placement}`)}
                    </div>
                  )}
                </button>
              ))}
            </div>
            <div className="row" style={{ marginTop: 12 }}>
              <button type="button" className="btn" onClick={() => setStep(1)}>{t('setup.back')}</button>
              <button type="button" className="btn" disabled={busy} onClick={() => void finish()}>{t('setup.skipModel')}</button>
              <button type="button" className="btn btn-primary" disabled={busy || !picked} onClick={() => void downloadAndStart()}>
                {t('setup.downloadModel')}
              </button>
            </div>
          </div>
        )}

        {step === 3 && (
          <div>
            <p>{download?.label ?? t('setup.preparing')}</p>
            <div className="progress"><span style={{ width: `${download?.pct ?? 0}%` }} /></div>
            <p className="muted">
              <span className="num">{download?.pct ?? 0}%</span>
              {download && download.total > 0 && (
                <>
                  {' · '}
                  <span className="num">{(download.received / 1e9).toFixed(2)}</span>
                  {' / '}
                  <span className="num">{(download.total / 1e9).toFixed(2)}</span> GB
                </>
              )}
            </p>
            <p className="muted"><span className="path">{modelFolderLabel(modelsDir)}</span></p>
            <button type="button" className="btn" onClick={() => void window.rosa.engine.cancelDownload()}>{t('models.cancel')}</button>
          </div>
        )}
      </div>
    </div>
  )
}
