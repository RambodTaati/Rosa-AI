import { contextBridge, ipcRenderer } from 'electron'
import type { RosaApi } from '../shared/types'

const call = (group: string, method: string, ...args: unknown[]): Promise<unknown> =>
  ipcRenderer.invoke(`rosa:${group}.${method}`, ...args)

const subscribe = (channel: string, cb: (payload: unknown) => void): (() => void) => {
  const listener = (_e: unknown, payload: unknown): void => cb(payload)
  ipcRenderer.on(`rosa:event:${channel}`, listener)
  return () => ipcRenderer.removeListener(`rosa:event:${channel}`, listener)
}

const api: RosaApi = {
  app: {
    getVersion: () => call('app', 'getVersion') as Promise<string>,
    getHome: () => call('app', 'getHome') as Promise<string>,
    getPaths: () => call('app', 'getPaths') as ReturnType<RosaApi['app']['getPaths']>,
    machineName: () => call('app', 'machineName') as Promise<string>,
    openExternal: (url) => call('app', 'openExternal', url) as Promise<void>,
    getLogs: (filter) => call('app', 'getLogs', filter) as ReturnType<RosaApi['app']['getLogs']>,
    clearLogs: () => call('app', 'clearLogs') as Promise<void>
  },
  settings: {
    get: () => call('settings', 'get') as ReturnType<RosaApi['settings']['get']>,
    set: (patch) => call('settings', 'set', patch) as ReturnType<RosaApi['settings']['set']>
  },
  setup: {
    isComplete: () => call('setup', 'isComplete') as Promise<boolean>,
    checkRemote: (url, apiKey) => call('setup', 'checkRemote', url, apiKey) as ReturnType<RosaApi['setup']['checkRemote']>,
    complete: (mode, providerId, apiKey, modelId) =>
      call('setup', 'complete', mode, providerId, apiKey, modelId) as ReturnType<RosaApi['setup']['complete']>
  },
  providers: {
    list: () => call('providers', 'list') as ReturnType<RosaApi['providers']['list']>,
    get: (id) => call('providers', 'get', id) as ReturnType<RosaApi['providers']['get']>,
    save: (p) => call('providers', 'save', p) as ReturnType<RosaApi['providers']['save']>,
    remove: (id) => call('providers', 'remove', id) as Promise<void>,
    discoverModels: (id) => call('providers', 'discoverModels', id) as ReturnType<RosaApi['providers']['discoverModels']>,
    test: (id) => call('providers', 'test', id) as ReturnType<RosaApi['providers']['test']>,
    savedModels: () => call('providers', 'savedModels') as ReturnType<RosaApi['providers']['savedModels']>,
    saveModel: (m) => call('providers', 'saveModel', m) as ReturnType<RosaApi['providers']['saveModel']>,
    removeModel: (id) => call('providers', 'removeModel', id) as Promise<void>,
    builtinModels: () => call('providers', 'builtinModels') as ReturnType<RosaApi['providers']['builtinModels']>
  },
  chat: {
    send: (req) => call('chat', 'send', req) as Promise<void>,
    abort: () => call('chat', 'abort') as Promise<void>,
    resume: (sessionId) => call('chat', 'resume', sessionId) as Promise<void>,
    discard: (sessionId) => call('chat', 'discard', sessionId) as Promise<void>,
    interrupted: () => call('chat', 'interrupted') as ReturnType<RosaApi['chat']['interrupted']>,
    saveQueue: (sessionId, queue) => call('chat', 'saveQueue', sessionId, queue) as Promise<void>,
    loadQueue: (sessionId) => call('chat', 'loadQueue', sessionId) as ReturnType<RosaApi['chat']['loadQueue']>
  },
  sessions: {
    list: (profileId) => call('sessions', 'list', profileId) as ReturnType<RosaApi['sessions']['list']>,
    get: (id) => call('sessions', 'get', id) as ReturnType<RosaApi['sessions']['get']>,
    create: (profileId, modelId, workspaceId) => call('sessions', 'create', profileId, modelId, workspaceId) as ReturnType<RosaApi['sessions']['create']>,
    move: (id, workspaceId) => call('sessions', 'move', id, workspaceId) as Promise<void>,
    remove: (id) => call('sessions', 'remove', id) as Promise<void>,
    rename: (id, title) => call('sessions', 'rename', id, title) as Promise<void>,
    search: (query) => call('sessions', 'search', query) as ReturnType<RosaApi['sessions']['search']>,
    appendMessage: (sessionId, msg) => call('sessions', 'appendMessage', sessionId, msg) as Promise<void>,
    replaceMessages: (sessionId, messages) => call('sessions', 'replaceMessages', sessionId, messages) as Promise<void>,
    usage: (sessionId) => call('sessions', 'usage', sessionId) as ReturnType<RosaApi['sessions']['usage']>,
    exportSession: (id) => call('sessions', 'exportSession', id) as Promise<string>,
    trash: () => call('sessions', 'trash') as ReturnType<RosaApi['sessions']['trash']>,
    restore: (stamp, id) => call('sessions', 'restore', stamp, id) as Promise<void>,
    purge: (stamp, id) => call('sessions', 'purge', stamp, id) as Promise<void>
  },
  workspaces: {
    list: () => call('workspaces', 'list') as ReturnType<RosaApi['workspaces']['list']>,
    create: (name, folder) => call('workspaces', 'create', name, folder) as ReturnType<RosaApi['workspaces']['create']>,
    rename: (id, name) => call('workspaces', 'rename', id, name) as ReturnType<RosaApi['workspaces']['rename']>,
    setFolder: (id, folder) => call('workspaces', 'setFolder', id, folder) as ReturnType<RosaApi['workspaces']['setFolder']>,
    setCollapsed: (id, collapsed) => call('workspaces', 'setCollapsed', id, collapsed) as Promise<void>,
    remove: (id, chats) => call('workspaces', 'remove', id, chats) as Promise<void>,
    pickFolder: () => call('workspaces', 'pickFolder') as Promise<string | null>,
    summary: (id) => call('workspaces', 'summary', id) as ReturnType<RosaApi['workspaces']['summary']>
  },
  profiles: {
    list: () => call('profiles', 'list') as ReturnType<RosaApi['profiles']['list']>,
    create: (name) => call('profiles', 'create', name) as ReturnType<RosaApi['profiles']['create']>,
    rename: (id, name) => call('profiles', 'rename', id, name) as ReturnType<RosaApi['profiles']['rename']>,
    remove: (id) => call('profiles', 'remove', id) as Promise<void>,
    setActive: (id) => call('profiles', 'setActive', id) as ReturnType<RosaApi['profiles']['setActive']>,
    getActive: () => call('profiles', 'getActive') as ReturnType<RosaApi['profiles']['getActive']>,
    getSoul: (id) => call('profiles', 'getSoul', id) as Promise<string>,
    saveSoul: (id, soul) => call('profiles', 'saveSoul', id, soul) as Promise<void>,
    resetSoul: (id) => call('profiles', 'resetSoul', id) as Promise<void>
  },
  tools: {
    list: () => call('tools', 'list') as ReturnType<RosaApi['tools']['list']>,
    setEnabled: (id, enabled) => call('tools', 'setEnabled', id, enabled) as ReturnType<RosaApi['tools']['setEnabled']>,
    runtime: () => call('tools', 'runtime') as ReturnType<RosaApi['tools']['runtime']>,
    custom: () => call('tools', 'custom') as ReturnType<RosaApi['tools']['custom']>,
    saveCustom: (tool) => call('tools', 'saveCustom', tool) as ReturnType<RosaApi['tools']['saveCustom']>,
    removeCustom: (id) => call('tools', 'removeCustom', id) as Promise<void>,
    consentCustom: (id) => call('tools', 'consentCustom', id) as Promise<void>,
    respondApproval: (id, allow) => call('tools', 'respondApproval', id, allow) as Promise<void>
  },
  memory: {
    list: () => call('memory', 'list') as ReturnType<RosaApi['memory']['list']>,
    add: (entry) => call('memory', 'add', entry) as ReturnType<RosaApi['memory']['add']>,
    update: (id, patch) => call('memory', 'update', id, patch) as ReturnType<RosaApi['memory']['update']>,
    remove: (id) => call('memory', 'remove', id) as Promise<void>,
    search: (query) => call('memory', 'search', query) as ReturnType<RosaApi['memory']['search']>,
    capacity: () => call('memory', 'capacity') as ReturnType<RosaApi['memory']['capacity']>,
    getUserProfile: () => call('memory', 'getUserProfile') as ReturnType<RosaApi['memory']['getUserProfile']>,
    saveUserProfile: (text) => call('memory', 'saveUserProfile', text) as ReturnType<RosaApi['memory']['saveUserProfile']>,
    importFromFolder: () => call('memory', 'importFromFolder') as ReturnType<RosaApi['memory']['importFromFolder']>,
    exportFiles: () => call('memory', 'exportFiles') as ReturnType<RosaApi['memory']['exportFiles']>,
    importText: (memoryMd, userMd) => call('memory', 'importText', memoryMd, userMd) as ReturnType<RosaApi['memory']['importText']>
  },
  skills: {
    list: () => call('skills', 'list') as ReturnType<RosaApi['skills']['list']>,
    get: (id) => call('skills', 'get', id) as ReturnType<RosaApi['skills']['get']>,
    save: (draft) => call('skills', 'save', draft) as ReturnType<RosaApi['skills']['save']>,
    remove: (id) => call('skills', 'remove', id) as Promise<void>,
    setEnabled: (id, enabled) => call('skills', 'setEnabled', id, enabled) as ReturnType<RosaApi['skills']['setEnabled']>,
    importFromFolder: () => call('skills', 'importFromFolder') as ReturnType<RosaApi['skills']['importFromFolder']>
  },
  engine: {
    hardware: () => call('engine', 'hardware') as ReturnType<RosaApi['engine']['hardware']>,
    catalog: () => call('engine', 'catalog') as ReturnType<RosaApi['engine']['catalog']>,
    recommended: () => call('engine', 'recommended') as ReturnType<RosaApi['engine']['recommended']>,
    installed: () => call('engine', 'installed') as ReturnType<RosaApi['engine']['installed']>,
    install: (catalogId, packId) => call('engine', 'install', catalogId, packId) as ReturnType<RosaApi['engine']['install']>,
    cancelDownload: () => call('engine', 'cancelDownload') as Promise<void>,
    remove: (id) => call('engine', 'remove', id) as Promise<void>,
    plan: (catalogId, packId, opts) => call('engine', 'plan', catalogId, packId, opts) as ReturnType<RosaApi['engine']['plan']>,
    start: (modelId, opts) => call('engine', 'start', modelId, opts) as ReturnType<RosaApi['engine']['start']>,
    stop: () => call('engine', 'stop') as ReturnType<RosaApi['engine']['stop']>,
    status: () => call('engine', 'status') as ReturnType<RosaApi['engine']['status']>,
    logs: (limit) => call('engine', 'logs', limit) as ReturnType<RosaApi['engine']['logs']>,
    runtime: () => call('engine', 'runtime') as ReturnType<RosaApi['engine']['runtime']>,
    installRuntime: () => call('engine', 'installRuntime') as ReturnType<RosaApi['engine']['installRuntime']>,
    installRuntimeFromFile: (archivePath) =>
      call('engine', 'installRuntimeFromFile', archivePath) as ReturnType<RosaApi['engine']['installRuntimeFromFile']>,
    chooseEngineArchive: () => call('engine', 'chooseEngineArchive') as ReturnType<RosaApi['engine']['chooseEngineArchive']>,
    chooseModelsDir: () => call('engine', 'chooseModelsDir') as ReturnType<RosaApi['engine']['chooseModelsDir']>,
    chooseGguf: () => call('engine', 'chooseGguf') as ReturnType<RosaApi['engine']['chooseGguf']>,
    chooseExtra: (kind) => call('engine', 'chooseExtra', kind) as ReturnType<RosaApi['engine']['chooseExtra']>,
    detectStrata: () => call('engine', 'detectStrata') as ReturnType<RosaApi['engine']['detectStrata']>,
    importModel: (input) => call('engine', 'importModel', input) as ReturnType<RosaApi['engine']['importModel']>,
    setExtras: (id, patch) => call('engine', 'setExtras', id, patch) as ReturnType<RosaApi['engine']['setExtras']>,
    probeStrata: () => call('engine', 'probeStrata') as ReturnType<RosaApi['engine']['probeStrata']>
  },
  agent: {
    todos: (sessionId) => call('agent', 'todos', sessionId) as ReturnType<RosaApi['agent']['todos']>,
    respondClarify: (id, answer) => call('agent', 'respondClarify', id, answer) as Promise<void>
  },
  serve: {
    status: () => call('serve', 'status') as ReturnType<RosaApi['serve']['status']>,
    start: () => call('serve', 'start') as ReturnType<RosaApi['serve']['start']>,
    stop: () => call('serve', 'stop') as ReturnType<RosaApi['serve']['stop']>,
    connectInstructions: (tool) => call('serve', 'connectInstructions', tool) as Promise<string>
  },
  connections: {
    apply: (patch) => call('connections', 'apply', patch) as ReturnType<RosaApi['connections']['apply']>,
    testEngine: () => call('connections', 'testEngine') as ReturnType<RosaApi['connections']['testEngine']>,
    testServe: () => call('connections', 'testServe') as ReturnType<RosaApi['connections']['testServe']>,
    saveRemote: (endpoint) => call('connections', 'saveRemote', endpoint) as ReturnType<RosaApi['connections']['saveRemote']>,
    removeRemote: (id) => call('connections', 'removeRemote', id) as ReturnType<RosaApi['connections']['removeRemote']>,
    testRemote: (id) => call('connections', 'testRemote', id) as ReturnType<RosaApi['connections']['testRemote']>,
    listRemoteModels: (id) => call('connections', 'listRemoteModels', id) as ReturnType<RosaApi['connections']['listRemoteModels']>,
    selectRemote: (id) => call('connections', 'selectRemote', id) as ReturnType<RosaApi['connections']['selectRemote']>,
    selectLocal: () => call('connections', 'selectLocal') as ReturnType<RosaApi['connections']['selectLocal']>
  },
  sync: {
    status: () => call('sync', 'status') as ReturnType<RosaApi['sync']['status']>,
    showCode: () => call('sync', 'showCode') as ReturnType<RosaApi['sync']['showCode']>,
    pair: (address, code) => call('sync', 'pair', address, code) as Promise<void>,
    syncNow: (peerId) => call('sync', 'syncNow', peerId) as Promise<void>,
    undo: (logId, itemId) => call('sync', 'undo', logId, itemId) as Promise<void>,
    learnLog: () => call('sync', 'learnLog') as ReturnType<RosaApi['sync']['learnLog']>
  },
  backup: {
    exportTo: (dir) => call('backup', 'exportTo', dir) as Promise<string>,
    importFrom: (filePath) => call('backup', 'importFrom', filePath) as Promise<void>,
    diagnostics: () => call('backup', 'diagnostics') as ReturnType<RosaApi['backup']['diagnostics']>
  },
  hub: {
    list: (query) => call('hub', 'list', query) as ReturnType<RosaApi['hub']['list']>,
    preview: (id, kind) => call('hub', 'preview', id, kind) as ReturnType<RosaApi['hub']['preview']>,
    install: (id, kind) => call('hub', 'install', id, kind) as ReturnType<RosaApi['hub']['install']>,
    previewShare: (kind, id) => call('hub', 'previewShare', kind, id) as ReturnType<RosaApi['hub']['previewShare']>,
    share: (kind, id) => call('hub', 'share', kind, id) as ReturnType<RosaApi['hub']['share']>
  },
  github: {
    status: () => call('github', 'status') as ReturnType<RosaApi['github']['status']>,
    connect: (token) => call('github', 'connect', token) as ReturnType<RosaApi['github']['connect']>,
    disconnect: () => call('github', 'disconnect') as ReturnType<RosaApi['github']['disconnect']>
  },
  on: ((channel: string, cb: (payload: unknown) => void) => subscribe(channel, cb)) as RosaApi['on']
}

contextBridge.exposeInMainWorld('rosa', api)
