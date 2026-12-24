/**
 * Rosa — Electron main process entry.
 *
 * App lifecycle, BrowserWindow, ring-buffer logger and IPC registration for
 * every RosaApi method (channel `rosa:<group>.<method>`). Push events go out
 * on `rosa:event:<chat|engine|log>` (see events.ts).
 */
import { app, BrowserWindow, dialog, ipcMain, Menu, Notification, shell } from 'electron'
import * as path from 'node:path'
import type {
  BackendMode,
  ChatMessage,
  ChatRequest,
  CustomTool,
  LogLine,
  MemoryEntry,
  ProviderConfig,
  SavedModel,
  SkillDraft
} from '../shared/types'
import { CLOUD_PROVIDERS, LOCAL_PRESETS } from '../shared/types'
import { respondApproval } from './approval'
import * as backup from './backup'
import * as chat from './chat'
import * as connections from './connections'
import * as engine from './engine'
import { detectStrataQwen4, importModel, setModelExtras } from './import-model'
import { clearLogs, errMsg, getLogs, log } from './logger'
import * as memory from './memory'
import { respondClarify } from './clarify'
import { loadTodos } from './todos'
import { stopAllBackground } from './background'
import * as profiles from './profiles'
import * as providers from './providers'
import * as serve from './serve'
import * as sessions from './sessions'
import * as workspaces from './workspaces'
import * as skills from './skills'
import { clearForeignLocalFlags, defaultMigrationSources, migrateLegacyData } from './migrate'
import { currentLayout, prepareInstallPaths, rememberInstallRoot, unwritableRootMessage } from './paths'
import { translate } from '../shared/i18n'
import { normalizeLocale } from '../shared/locale'
import { relocateUpdaterCache } from './updater-cache'
import * as peerSync from './peer-sync'
import * as runStore from './run-store'
import { restoreStoppedBackground, setBackgroundRoot } from './background'
import * as continuousLearn from './continuous-learn'
import { onSyncEvent } from './sync-events'
import * as community from './community'
import * as githubAuth from './github-auth'
import { shouldToastSyncEvent } from '../shared/sync-events'
import { pushEvent } from './events'
import { workspaceIdForNewChat } from '../shared/workspace'
import { initStore, loadProviders, loadSettings, saveSettings, type SettingsRecord } from './store'
import * as os from 'node:os'
import * as tools from './tools'

let mainWindow: BrowserWindow | null = null

// ---------------------------------------------------------------------------
// Window
// ---------------------------------------------------------------------------

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 900,
    minHeight: 600,
    title: 'Rosa AI',
    backgroundColor: '#f9fafb',
    autoHideMenuBar: true,
    icon: path.join(__dirname, '../../build/icon.png'),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })
  mainWindow.on('closed', () => {
    mainWindow = null
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) {
    void mainWindow.loadURL(devUrl)
    mainWindow.webContents.openDevTools({ mode: 'detach' })
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'))
  }
}

// ---------------------------------------------------------------------------
// IPC helpers
// ---------------------------------------------------------------------------

type Handler = (...args: any[]) => unknown

/** Wrap a handler: log failures, then reject so the renderer can react.
 *  NOTE: ipcMain.handle passes the IpcMainInvokeEvent as the first argument —
 *  it must be dropped before forwarding to the typed handler. */
function handle(channel: string, fn: Handler): void {
  ipcMain.handle(channel, async (_event: unknown, ...args: unknown[]) => {
    try {
      return await fn(...args)
    } catch (err) {
      log('main', 'error', `${channel} failed: ${errMsg(err)}`)
      throw err
    }
  })
}

function registerIpc(): void {
  // -- app -----------------------------------------------------------------
  handle('rosa:app.getVersion', () => app.getVersion())
  handle('rosa:app.getHome', () => app.getPath('home'))
  handle('rosa:app.machineName', () => os.hostname())
  handle('rosa:app.getPaths', () => {
    const layout = currentLayout()
    return { root: layout.root, data: layout.data, engine: layout.engine, models: layout.models }
  })
  handle('rosa:app.openExternal', (url: string) => shell.openExternal(String(url)))
  handle('rosa:app.getLogs', (filter?: { source?: LogLine['source']; limit?: number }) => getLogs(filter))
  handle('rosa:app.clearLogs', () => clearLogs())

  // -- settings ---------------------------------------------------------------
  handle('rosa:settings.get', () => loadSettings())
  handle('rosa:settings.set', async (patch: Partial<SettingsRecord>) => {
    const next = patch ?? {}
    if (connections.touchesConnections(next)) return connections.applyConnections(next)
    return saveSettings(next)
  })
  handle('rosa:connections.apply', (patch: Partial<SettingsRecord>) => connections.applyConnections(patch ?? {}))
  handle('rosa:connections.testEngine', () => connections.testEngine())
  handle('rosa:connections.testServe', () => connections.testServe())
  handle('rosa:connections.saveRemote', (endpoint: { name: string }) => connections.saveRemote(endpoint))
  handle('rosa:connections.removeRemote', (id: string) => connections.removeRemote(id))
  handle('rosa:connections.testRemote', (id: string) => connections.testRemote(id))
  handle('rosa:connections.listRemoteModels', (id: string) => connections.listRemoteModels(id))
  handle('rosa:connections.selectRemote', (id: string) => connections.selectRemote(id))
  handle('rosa:connections.selectLocal', () => connections.selectLocal())

  // -- setup ------------------------------------------------------------------
  handle('rosa:setup.isComplete', async () => (await loadSettings()).firstRunComplete === true)
  handle('rosa:setup.checkRemote', async (url: string, apiKey: string) => {
    try {
      const base = String(url).replace(/\/$/, '')
      const res = await fetch(`${base}/models`, {
        headers: apiKey ? { authorization: `Bearer ${apiKey}` } : {},
        signal: AbortSignal.timeout(15000)
      })
      if (res.ok) return { ok: true, detail: 'Remote server reachable' }
      return { ok: false, detail: `HTTP ${res.status} ${res.statusText}` }
    } catch (err) {
      return { ok: false, detail: errMsg(err) }
    }
  })
  handle('rosa:setup.complete', async (mode: BackendMode, providerId: string, apiKey: string, modelId?: string) => {
    const list = await loadProviders()
    let prov = list.find((p) => p.id === providerId)
    if (prov) {
      prov.apiKey = apiKey
      prov.enabled = true
    } else {
      const known = CLOUD_PROVIDERS.find((c) => c.id === providerId)
      const knownLocal = LOCAL_PRESETS.find((l) => l.id === providerId)
      if (knownLocal) {
        // Local preset (LM Studio, Ollama, Strata, Rosa engine, …)
        prov = {
          id: providerId,
          name: knownLocal.name,
          kind: 'local',
          baseUrl: knownLocal.baseUrl,
          apiKey,
          enabled: true,
          modelIds: modelId ? [modelId] : []
        }
      } else {
        prov = {
          id: providerId,
          name: known?.name ?? providerId,
          kind: 'cloud',
          baseUrl: known?.baseUrl ?? '',
          apiKey,
          anthropicStyle: known?.anthropic === true,
          enabled: true,
          modelIds: modelId ? [modelId] : []
        }
      }
      list.push(prov)
    }
    await providers.saveProvider(prov)
    const patch: Partial<SettingsRecord> = { backendMode: mode, firstRunComplete: true }
    if (modelId) patch.defaultModelId = modelId
    if (mode === 'remote' && prov.baseUrl) {
      patch.remoteUrl = prov.baseUrl
      patch.remoteApiKey = apiKey
    }
    return saveSettings(patch)
  })

  // -- providers --------------------------------------------------------------
  handle('rosa:providers.list', () => providers.listProviders())
  handle('rosa:providers.get', (id: string) => providers.getProvider(id))
  handle('rosa:providers.save', (p: ProviderConfig) => providers.saveProvider(p))
  handle('rosa:providers.remove', (id: string) => providers.removeProvider(id))
  handle('rosa:providers.discoverModels', (id: string) => providers.discoverModels(id))
  handle('rosa:providers.test', (id: string) => providers.test(id))
  handle('rosa:providers.savedModels', () => providers.savedModels())
  handle('rosa:providers.saveModel', (m: SavedModel) => providers.saveModel(m))
  handle('rosa:providers.removeModel', (id: string) => providers.removeModel(id))
  handle('rosa:providers.builtinModels', () => providers.builtinModels())

  // -- chat -------------------------------------------------------------------
  handle('rosa:chat.send', (req: ChatRequest) => chat.chatSend(req))
  handle('rosa:chat.abort', () => chat.chatAbort())
  handle('rosa:chat.resume', (sessionId: string) => chat.chatResume(sessionId))
  handle('rosa:chat.discard', (sessionId: string) => chat.chatDiscard(sessionId))
  handle('rosa:chat.interrupted', () => chat.chatInterrupted())
  handle('rosa:chat.saveQueue', (sessionId: string, queue: { items: { id: string; text: string }[]; held: boolean }) =>
    runStore.saveQueue(currentLayout().data, sessionId, queue)
  )
  handle('rosa:chat.loadQueue', (sessionId: string) => runStore.loadQueue(currentLayout().data, sessionId))

  // -- sessions -----------------------------------------------------------------
  handle('rosa:sessions.list', (profileId?: string) => sessions.listSessions(profileId))
  handle('rosa:sessions.get', (id: string) => sessions.getSession(id))
  handle('rosa:sessions.create', async (profileId: string, modelId: string, workspaceId?: string) => {
    const settings = await loadSettings()
    const chosen = modelId || settings.lastModelId || settings.defaultModelId
    return sessions.createSession(profileId, chosen, workspaceIdForNewChat(workspaceId))
  })
  handle('rosa:sessions.move', (id: string, workspaceId: string) => workspaces.moveSession(currentLayout().data, id, workspaceId))
  handle('rosa:sessions.remove', (id: string) => sessions.removeSession(id))
  handle('rosa:sessions.trash', () => sessions.listSessionTrash())
  handle('rosa:sessions.restore', (stamp: string, id: string) => sessions.restoreSession(stamp, id))
  handle('rosa:sessions.purge', (stamp: string, id: string) => sessions.purgeSession(stamp, id))
  handle('rosa:sessions.rename', (id: string, title: string) => sessions.renameSession(id, title))
  handle('rosa:sessions.search', (query: string) => sessions.searchSessions(query))
  handle('rosa:sessions.appendMessage', (sessionId: string, msg: ChatMessage) => sessions.appendMessage(sessionId, msg))
  handle('rosa:sessions.usage', (sessionId: string) => sessions.getSessionUsage(sessionId))
  handle('rosa:sessions.exportSession', (id: string) => sessions.exportSession(id))
  handle('rosa:sessions.replaceMessages', (sessionId: string, messages: ChatMessage[]) => sessions.replaceMessages(sessionId, messages))

  // -- workspaces ---------------------------------------------------------------
  handle('rosa:workspaces.list', () => workspaces.loadWorkspaces(currentLayout().data))
  handle('rosa:workspaces.create', (name: string, folder?: string) => workspaces.createWorkspace(currentLayout().data, name, folder))
  handle('rosa:workspaces.rename', (id: string, name: string) => workspaces.renameWorkspace(currentLayout().data, id, name))
  handle('rosa:workspaces.setFolder', (id: string, folder: string | null) => workspaces.setWorkspaceFolder(currentLayout().data, id, folder))
  handle('rosa:workspaces.setCollapsed', (id: string, collapsed: boolean) => workspaces.setWorkspaceCollapsed(currentLayout().data, id, collapsed))
  handle('rosa:workspaces.remove', (id: string, chats: 'move' | 'delete') => workspaces.removeWorkspace(currentLayout().data, id, chats))
  handle('rosa:workspaces.summary', (id: string) => workspaces.workspaceSummary(currentLayout().data, id))
  handle('rosa:workspaces.pickFolder', async () => {
    const picked = await dialog.showOpenDialog({
      title: translate(normalizeLocale((await loadSettings()).locale), 'dialog.projectFolder'),
      properties: ['openDirectory']
    })
    if (picked.canceled || !picked.filePaths[0]) return null
    return picked.filePaths[0]
  })

  // -- profiles -----------------------------------------------------------------
  handle('rosa:profiles.list', () => profiles.listProfiles())
  handle('rosa:profiles.create', (name: string) => profiles.createProfile(name))
  handle('rosa:profiles.rename', (id: string, name: string) => profiles.renameProfile(id, name))
  handle('rosa:profiles.remove', (id: string) => profiles.removeProfile(id))
  handle('rosa:profiles.setActive', (id: string) => profiles.setActiveProfile(id))
  handle('rosa:profiles.getActive', () => profiles.getActiveProfile())
  handle('rosa:profiles.getSoul', (id: string) => profiles.getSoul(id))
  handle('rosa:profiles.saveSoul', (id: string, soul: string) => profiles.saveSoul(id, soul))
  handle('rosa:profiles.resetSoul', (id: string) => profiles.resetSoul(id))

  // -- tools ----------------------------------------------------------------------
  handle('rosa:tools.list', () => tools.listToolsets())
  handle('rosa:tools.setEnabled', (id: string, enabled: boolean) => tools.setToolEnabled(id, enabled))
  handle('rosa:tools.runtime', () => tools.runtimeTools())
  handle('rosa:tools.custom', () => tools.customTools())
  handle('rosa:tools.saveCustom', (tool: CustomTool) => tools.saveCustom(tool))
  handle('rosa:tools.removeCustom', (id: string) => tools.removeCustom(id))
  handle('rosa:tools.consentCustom', (id: string) => community.consentCommunityTool(id))
  handle('rosa:tools.respondApproval', (id: string, allow: boolean) => respondApproval(id, allow))

  handle('rosa:hub.list', (query?: string) => community.listHub(query ?? ''))
  handle('rosa:hub.preview', (id: string, kind: 'skill' | 'tool') => community.previewHubItem(id, kind))
  handle('rosa:hub.install', (id: string, kind: 'skill' | 'tool') => community.installHubItem(id, kind))
  handle('rosa:hub.previewShare', (kind: 'skill' | 'tool', id: string) => community.previewShare(kind, id))
  handle('rosa:hub.share', (kind: 'skill' | 'tool', id: string) => community.shareToHub(kind, id))
  handle('rosa:github.status', () => githubAuth.githubStatus())
  handle('rosa:github.connect', (token: string) => githubAuth.saveGithubToken(String(token ?? '')))
  handle('rosa:github.disconnect', () => githubAuth.clearGithubToken())

  // -- memory -------------------------------------------------------------------------
  handle('rosa:memory.list', () => memory.listMemory())
  handle('rosa:memory.add', (entry: Omit<MemoryEntry, 'id' | 'createdAt' | 'updatedAt'>) => memory.addMemory(entry))
  handle('rosa:memory.update', (id: string, patch: Partial<MemoryEntry>) => memory.updateMemory(id, patch))
  handle('rosa:memory.remove', (id: string) => memory.removeMemory(id))
  handle('rosa:memory.search', (query: string) => memory.searchMemory(query))
  handle('rosa:memory.capacity', () => memory.memoryCapacity())
  handle('rosa:memory.getUserProfile', () => memory.getUserProfile())
  handle('rosa:memory.saveUserProfile', (text: string) => memory.saveUserProfile(text))
  handle('rosa:memory.importFromFolder', async () => {
    const picked = await dialog.showOpenDialog({
      title: 'Memory folder',
      properties: ['openDirectory']
    })
    if (picked.canceled || !picked.filePaths[0]) return { memory: 0, profile: false }
    return memory.importMemoryFolder(picked.filePaths[0])
  })
  handle('rosa:memory.exportFiles', () => memory.exportMemoryFiles())
  handle('rosa:memory.importText', (memoryMd: string, userMd: string) => memory.importMemoryText(memoryMd, userMd))

  // -- skills ----------------------------------------------------------------------------
  handle('rosa:skills.list', () => skills.listSkills())
  handle('rosa:skills.get', (id: string) => skills.getSkill(id))
  handle('rosa:skills.save', (draft: SkillDraft) => skills.saveSkill(draft))
  handle('rosa:skills.remove', (id: string) => skills.removeSkill(id))
  handle('rosa:skills.setEnabled', (id: string, enabled: boolean) => skills.setSkillEnabled(id, enabled))
  handle('rosa:skills.importFromFolder', async () => {
    const picked = await dialog.showOpenDialog({
      title: 'Skills folder',
      properties: ['openDirectory']
    })
    if (picked.canceled || !picked.filePaths[0]) return { imported: 0, ids: [] }
    return skills.importSkillsFromFolder(picked.filePaths[0])
  })

  // -- engine ----------------------------------------------------------------------------------
  handle('rosa:engine.hardware', () => engine.hardware())
  handle('rosa:engine.catalog', () => engine.catalog())
  handle('rosa:engine.recommended', () => engine.recommended())
  handle('rosa:engine.installed', () => engine.installed())
  handle('rosa:engine.install', (catalogId: string, packId: string) => engine.installModel(catalogId, packId))
  handle('rosa:engine.cancelDownload', () => engine.cancelDownload())
  handle('rosa:engine.remove', (id: string) => engine.removeInstalled(id))
  handle('rosa:engine.plan', (catalogId: string, packId: string, opts?: { contextLength?: number; gpuLayers?: number }) =>
    engine.planFor(catalogId, packId, opts)
  )
  handle('rosa:engine.start', (modelId: string, opts?: { contextLength?: number; gpuLayers?: number }) =>
    engine.engineStart(modelId, opts)
  )
  handle('rosa:engine.stop', () => engine.engineStop())
  handle('rosa:engine.status', () => engine.engineStatus())
  handle('rosa:engine.logs', (limit?: number) => engine.engineLogs(limit))
  handle('rosa:engine.runtime', () => engine.runtimeInfo())
  handle('rosa:engine.installRuntime', () => engine.installRuntime())
  handle('rosa:engine.installRuntimeFromFile', (archivePath: string) => engine.installRuntimeFromFile(archivePath))
  handle('rosa:engine.chooseEngineArchive', async () => {
    const picked = await dialog.showOpenDialog({
      title: 'Engine archive',
      properties: ['openFile'],
      filters: [{ name: 'Engine archive', extensions: ['zip', 'gz', 'tgz'] }]
    })
    return picked.canceled ? null : picked.filePaths[0] ?? null
  })
  handle('rosa:engine.chooseModelsDir', async () => currentLayout().models)
  handle('rosa:engine.chooseGguf', async () => {
    const picked = await dialog.showOpenDialog({
      title: 'GGUF model',
      properties: ['openFile'],
      filters: [{ name: 'GGUF', extensions: ['gguf'] }]
    })
    return picked.canceled ? null : picked.filePaths[0] ?? null
  })
  handle('rosa:engine.chooseExtra', async (kind: 'mmproj' | 'draft') => {
    const picked = await dialog.showOpenDialog({
      title: kind === 'mmproj' ? 'Vision projector' : 'Draft model',
      properties: ['openFile'],
      filters: [{ name: 'GGUF', extensions: ['gguf'] }]
    })
    return picked.canceled ? null : picked.filePaths[0] ?? null
  })
  handle('rosa:engine.detectStrata', () => detectStrataQwen4())
  handle('rosa:engine.probeStrata', async () => {
    const { probeStrata } = await import('./strata-probe')
    return probeStrata()
  })
  handle('rosa:engine.importModel', (input: { path: string; storage: 'copy' | 'link' | 'inplace'; catalogId?: string; packId?: string; name?: string }) =>
    importModel(input)
  )
  handle(
    'rosa:engine.setExtras',
    (id: string, patch: { mmprojPath?: string; draftPath?: string; specType?: '' | 'draft-dflash' | 'draft-mtp'; specDraftNMax?: number }) =>
      setModelExtras(id, patch)
  )
  handle('rosa:agent.todos', (sessionId: string) => loadTodos(sessionId))
  handle('rosa:agent.respondClarify', (id: string, answer: string) => respondClarify(id, answer))

  // -- serve -----------------------------------------------------------------------------------
  handle('rosa:serve.status', () => serve.serveStatus())
  handle('rosa:serve.start', () => serve.serveStart())
  handle('rosa:serve.stop', () => serve.serveStop())
  handle('rosa:serve.connectInstructions', (tool: string) => serve.connectInstructions(tool))

  handle('rosa:sync.status', () => peerSync.peerStatus(currentLayout().data))
  handle('rosa:sync.showCode', () => peerSync.showPairingCode(currentLayout().data))
  handle('rosa:sync.pair', async (address: string, code: string) => {
    await peerSync.pairWithPeer(currentLayout().data, address, code)
  })
  handle('rosa:sync.syncNow', async (peerId: string) => {
    await peerSync.syncWithPeer(currentLayout().data, peerId)
  })
  handle('rosa:sync.undo', (logId: string, itemId: string) => peerSync.undoReceivedItem(currentLayout().data, logId, itemId))
  handle('rosa:sync.learnLog', () => continuousLearn.learnLog(currentLayout().data))

  // -- backup -----------------------------------------------------------------------------------
  handle('rosa:backup.exportTo', (dir: string) => backup.exportBackup(dir))
  handle('rosa:backup.importFrom', (filePath: string) => backup.importBackup(filePath))
  handle('rosa:backup.diagnostics', () => backup.diagnostics())
}

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------

let prepared = prepareInstallPaths()

async function chooseLinuxRoot(): Promise<void> {
  if (prepared.ok || process.platform !== 'linux') return
  await app.whenReady()
  const picked = await dialog.showOpenDialog({
    title: 'رزا',
    message: 'پوشه‌ای را انتخاب کنید. رزا یک پوشه rosa می‌سازد و همه داده‌ها داخل آن می‌ماند.',
    properties: ['openDirectory', 'createDirectory']
  })
  const parent = picked.filePaths[0]
  if (picked.canceled || !parent) return
  const root = path.basename(parent) === 'rosa' ? parent : path.join(parent, 'rosa')
  rememberInstallRoot(root)
  const args = process.argv.slice(1).filter((item) => !item.startsWith('--rosa-install-root='))
  app.relaunch({ args: [...args, `--rosa-install-root=${root}`] })
  app.exit(0)
}

async function startRosa(): Promise<void> {
  await chooseLinuxRoot()
  if (!prepared.ok) {
    dialog.showErrorBox('Rosa AI', `${unwritableRootMessage('fa')}\n\n${prepared.root}\n${prepared.detail}`)
    app.exit(1)
    return
  }
  relocateUpdaterCache(prepared.layout.data)
  if (!app.requestSingleInstanceLock()) {
    app.quit()
    return
  }
  let focusWhenReady = false
  const focusMainWindow = (): void => {
    if (!mainWindow) {
      focusWhenReady = true
      return
    }
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
  }
  app.on('second-instance', () => {
    focusMainWindow()
  })

  app
    .whenReady()
    .then(async () => {
      Menu.setApplicationMenu(null)
      const layout = currentLayout()
      await migrateLegacyData(
        layout,
        defaultMigrationSources({
          platform: process.platform,
          home: os.homedir(),
          appData: process.env.APPDATA,
          localAppData: process.env.LOCALAPPDATA,
          xdgDataHome: process.env.XDG_DATA_HOME,
          documents: app.getPath('documents')
        })
      )
      await initStore()
      setBackgroundRoot(layout.data)
      await restoreStoppedBackground(layout.data)
      await runStore.recoverInterruptedRuns(layout.data)
      const { purgeExpiredSessionTrash } = await import('./session-trash')
      await purgeExpiredSessionTrash(layout.data)
      await clearForeignLocalFlags(layout.data)
      await workspaces.migrateWorkspaces(layout.data)
      const { rebuildSessionIndex } = await import('./session-index')
      await rebuildSessionIndex(layout.data)
      await skills.seedSkills()
      registerIpc()
      createWindow()
      if (focusWhenReady) focusMainWindow()
      log('main', 'info', `Rosa ${app.getVersion()} started`)
      onSyncEvent((event) => {
        pushEvent('sync', { kind: event.kind, text: event.text, peerName: event.peerName })
        if (!shouldToastSyncEvent(event.kind)) return
        void loadSettings()
          .then((settings) => {
            if (settings.syncNotifications === false) return
            if (!Notification.isSupported()) return
            new Notification({ title: 'Rosa AI', body: event.text }).show()
          })
          .catch(() => undefined)
      })
      try {
        await peerSync.startPeerSync(layout.data)
      } catch (err) {
        log('main', 'warn', `peer sync did not start: ${errMsg(err)}`)
      }
      continuousLearn.startContinuousLearning(layout.data)

      app.on('before-quit', async () => {
        try {
          stopAllBackground()
          continuousLearn.stopContinuousLearning()
          await Promise.allSettled([engine.engineStop(), serve.serveStop(), peerSync.stopPeerSync()])
        } catch {
          /* best effort */
        }
      })
    })
    .catch((err) => {
      // As a last resort, still show a window so the user sees something.
      log('main', 'error', `startup failed: ${errMsg(err)}`)
      try {
        registerIpc()
        createWindow()
      } catch {
        /* give up */
      }
    })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
}

void startRosa()