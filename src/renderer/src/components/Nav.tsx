import {
  Activity,
  BookOpen,
  Brain,
  ChevronDown,
  ChevronLeft,
  Cpu,
  Folder,
  FolderPlus,
  MessageSquarePlus,
  MoreHorizontal,
  Plus,
  Server,
  Settings,
  Trash2,
  RefreshCw,
  Wrench,
  Store
} from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import type { DragEvent, ReactNode } from 'react'
import type { SessionSummary, Workspace } from '@shared/types'
import { shortFolderPath } from '@shared/workspace'
import { useApp } from '../app-context'
import type { ScreenId } from '../app-context'
import { localeTag } from '../i18n'

const FOOTER: { id: ScreenId; icon: typeof BookOpen; key: 'nav.skills' | 'nav.hub' | 'nav.memory' | 'nav.tools' | 'nav.sync' | 'nav.monitor' | 'nav.models' | 'nav.serve' | 'nav.settings' }[] = [
  { id: 'skills', icon: BookOpen, key: 'nav.skills' },
  { id: 'hub', icon: Store, key: 'nav.hub' },
  { id: 'memory', icon: Brain, key: 'nav.memory' },
  { id: 'tools', icon: Wrench, key: 'nav.tools' },
  { id: 'sync', icon: RefreshCw, key: 'nav.sync' },
  { id: 'monitor', icon: Activity, key: 'nav.monitor' },
  { id: 'models', icon: Cpu, key: 'nav.models' },
  { id: 'serve', icon: Server, key: 'nav.serve' },
  { id: 'settings', icon: Settings, key: 'nav.settings' }
]

export function Nav(): ReactNode {
  const { t, locale, screen, navigate, openSessionId, openSession, toast, pendingWorkspaceId, setPendingWorkspaceId } = useApp()
  const [sessions, setSessions] = useState<SessionSummary[]>([])
  const [workspaces, setWorkspaces] = useState<Workspace[]>([])
  const [menu, setMenu] = useState<{ kind: 'workspace' | 'chat'; id: string } | null>(null)
  const [creating, setCreating] = useState(false)
  const [draftName, setDraftName] = useState('')
  const [renaming, setRenaming] = useState<string | null>(null)
  const [renameText, setRenameText] = useState('')
  const [deleting, setDeleting] = useState<Workspace | null>(null)
  const [peerStatus, setPeerStatus] = useState<{ name: string; online: boolean; lastSyncAt: number } | null>(null)

  const refresh = useCallback(async (): Promise<void> => {
    try {
      const [nextSessions, nextWorkspaces] = await Promise.all([window.rosa.sessions.list(), window.rosa.workspaces.list()])
      setSessions(nextSessions)
      setWorkspaces(nextWorkspaces)
    } catch (e) {
      toast('error', e instanceof Error ? e.message : String(e))
    }
  }, [toast])

  useEffect(() => {
    void refresh()
    const onChange = (): void => {
      void refresh()
    }
    window.addEventListener('rosa:sessions', onChange)
    window.addEventListener('rosa:workspaces', onChange)
    return () => {
      window.removeEventListener('rosa:sessions', onChange)
      window.removeEventListener('rosa:workspaces', onChange)
    }
  }, [refresh, openSessionId, screen])

  useEffect(() => {
    const loadPeers = (): void => {
      void window.rosa.sync.status().then((status) => {
        const peers = status.peers ?? []
        if (!peers.length) {
          setPeerStatus(null)
          return
        }
        const online = peers.find((peer) => peer.online) ?? peers[0]!
        setPeerStatus({ name: online.name, online: peers.some((peer) => peer.online), lastSyncAt: online.lastSyncAt })
      }).catch(() => undefined)
    }
    loadPeers()
    const timer = setInterval(loadPeers, 4000)
    const stop = window.rosa.on('sync', () => loadPeers())
    return () => {
      clearInterval(timer)
      stop()
    }
  }, [])

  const notify = (): void => {
    window.dispatchEvent(new Event('rosa:sessions'))
    window.dispatchEvent(new Event('rosa:workspaces'))
  }

  const startChat = (workspaceId: string): void => {
    setPendingWorkspaceId(workspaceId)
    openSession(null)
  }

  const createWorkspace = async (): Promise<void> => {
    const name = draftName.trim()
    if (!name) return
    try {
      await window.rosa.workspaces.create(name)
      setDraftName('')
      setCreating(false)
      notify()
    } catch (e) {
      toast('error', e instanceof Error ? e.message : String(e))
    }
  }

  const linkFolder = async (id: string): Promise<void> => {
    const folder = await window.rosa.workspaces.pickFolder()
    if (!folder) return
    await window.rosa.workspaces.setFolder(id, folder)
    notify()
  }

  const dropChat = async (event: DragEvent, workspaceId: string): Promise<void> => {
    event.preventDefault()
    const id = event.dataTransfer.getData('text/rosa-session')
    if (!id) return
    await window.rosa.sessions.move(id, workspaceId)
    notify()
  }

  return (
    <aside className="sidebar" onClick={() => setMenu(null)}>
      <div className="sidebar-top">
        <div className="brand">
          <span className="brand-mark">ر</span>
          <span>{t('app.name')}</span>
        </div>
      </div>
      <div className="sidebar-scroll">
        <button
          type="button"
          className="new-chat"
          onClick={() => startChat(pendingWorkspaceId || 'general')}
        >
          <MessageSquarePlus size={16} />
          {t('nav.newChat')}
        </button>
        <div className="side-label-row">
          <div className="side-label">{t('nav.workspaces')}</div>
          <button type="button" className="icon-quiet" title={t('workspace.create')} aria-label={t('workspace.create')} onClick={() => setCreating(true)}>
            <Plus size={14} />
          </button>
        </div>
        {creating && (
          <form
            className="workspace-create"
            onSubmit={(event) => {
              event.preventDefault()
              void createWorkspace()
            }}
          >
            <input className="input" value={draftName} placeholder={t('workspace.name')} onChange={(event) => setDraftName(event.target.value)} autoFocus />
            <button type="submit" className="btn btn-primary">
              {t('workspace.save')}
            </button>
          </form>
        )}
        <div className="workspace-list">
          {workspaces.map((workspace) => {
            const chats = sessions.filter((session) => session.workspaceId === workspace.id)
            const collapsed = workspace.collapsed === true
            return (
              <section
                key={workspace.id}
                className="workspace-group"
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => void dropChat(event, workspace.id)}
              >
                <div className="workspace-head">
                  <button
                    type="button"
                    className="workspace-toggle"
                    aria-expanded={!collapsed}
                    onClick={() => {
                      void window.rosa.workspaces.setCollapsed(workspace.id, !collapsed).then(notify)
                    }}
                  >
                    {collapsed ? <ChevronLeft size={14} /> : <ChevronDown size={14} />}
                    <Folder size={15} />
                    {renaming === workspace.id ? (
                      <input
                        className="input"
                        value={renameText}
                        autoFocus
                        onClick={(event) => event.stopPropagation()}
                        onChange={(event) => setRenameText(event.target.value)}
                        onBlur={() => {
                          void window.rosa.workspaces.rename(workspace.id, renameText).then(() => {
                            setRenaming(null)
                            notify()
                          })
                        }}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') (event.target as HTMLInputElement).blur()
                        }}
                      />
                    ) : (
                      <span className="workspace-name">{workspace.name}</span>
                    )}
                  </button>
                  <button type="button" className="icon-quiet" title={t('workspace.newChat')} aria-label={t('workspace.newChat')} onClick={() => startChat(workspace.id)}>
                    <MessageSquarePlus size={14} />
                  </button>
                  <button
                    type="button"
                    className="icon-quiet"
                    title={t('workspace.menu')}
                    aria-label={t('workspace.menu')}
                    onClick={(event) => {
                      event.stopPropagation()
                      setMenu({ kind: 'workspace', id: workspace.id })
                    }}
                  >
                    <MoreHorizontal size={14} />
                  </button>
                </div>
                {workspace.folder && (
                  <div className="workspace-folder" dir="ltr" title={workspace.folder} data-latin-digits="true">
                    {shortFolderPath(workspace.folder)}
                  </div>
                )}
                {menu?.kind === 'workspace' && menu.id === workspace.id && (
                  <div className="side-menu" onClick={(event) => event.stopPropagation()}>
                    <button
                      type="button"
                      onClick={() => {
                        setRenaming(workspace.id)
                        setRenameText(workspace.name)
                        setMenu(null)
                      }}
                    >
                      {t('workspace.rename')}
                    </button>
                    <button type="button" onClick={() => void linkFolder(workspace.id).then(() => setMenu(null))}>
                      {workspace.folder ? t('workspace.changeFolder') : t('workspace.linkFolder')}
                    </button>
                    {workspace.folder && (
                      <button
                        type="button"
                        onClick={() => {
                          void window.rosa.workspaces.setFolder(workspace.id, null).then(() => {
                            setMenu(null)
                            notify()
                          })
                        }}
                      >
                        {t('workspace.unlinkFolder')}
                      </button>
                    )}
                    {workspace.id !== 'general' && (
                      <button
                        type="button"
                        onClick={() => {
                          setDeleting(workspace)
                          setMenu(null)
                        }}
                      >
                        {t('workspace.delete')}
                      </button>
                    )}
                  </div>
                )}
                {!collapsed && (
                  <div className="session-list">
                    {chats.length === 0 && <div className="muted workspace-empty">{t('nav.noChats')}</div>}
                    {chats.map((session) => (
                      <div
                        key={session.id}
                        className={`session-item ${openSessionId === session.id && screen === 'chat' ? 'active' : ''}`}
                        draggable
                        onDragStart={(event) => event.dataTransfer.setData('text/rosa-session', session.id)}
                        onContextMenu={(event) => {
                          event.preventDefault()
                          setMenu({ kind: 'chat', id: session.id })
                        }}
                      >
                        <button type="button" className="title" onClick={() => openSession(session.id)}>
                          {session.title}
                        </button>
                        <button
                          type="button"
                          className="icon-quiet"
                          title={t('workspace.move')}
                          aria-label={t('workspace.move')}
                          onClick={(event) => {
                            event.stopPropagation()
                            setMenu({ kind: 'chat', id: session.id })
                          }}
                        >
                          <FolderPlus size={13} />
                        </button>
                        <button
                          type="button"
                          className="icon-quiet"
                          title={t('nav.deleteChat')}
                          onClick={() => {
                            void window.rosa.sessions.remove(session.id).then(() => {
                              if (openSessionId === session.id) openSession(null)
                              notify()
                            })
                          }}
                        >
                          <Trash2 size={13} />
                        </button>
                        {menu?.kind === 'chat' && menu.id === session.id && (
                          <div className="side-menu chat-menu" onClick={(event) => event.stopPropagation()}>
                            {workspaces
                              .filter((item) => item.id !== session.workspaceId)
                              .map((item) => (
                                <button
                                  key={item.id}
                                  type="button"
                                  onClick={() => {
                                    void window.rosa.sessions.move(session.id, item.id).then(() => {
                                      setMenu(null)
                                      notify()
                                    })
                                  }}
                                >
                                  {t('workspace.moveTo')} {item.name}
                                </button>
                              ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )
          })}
        </div>
      </div>
      <nav className="side-footer">
        {peerStatus && (
          <button type="button" className="peer-status" onClick={() => navigate('sync')}>
            <span className={`peer-dot ${peerStatus.online ? 'on' : ''}`} />
            <span className="peer-status-text">
              <span>{peerStatus.name}</span>
              <span className="muted">
                {peerStatus.lastSyncAt
                  ? new Date(peerStatus.lastSyncAt).toLocaleString(localeTag(locale))
                  : t('sync.never')}
              </span>
            </span>
          </button>
        )}
        {FOOTER.map((item) => {
          const Icon = item.icon
          return (
            <button key={item.id} type="button" className={`nav-item ${screen === item.id ? 'active' : ''}`} onClick={() => navigate(item.id)}>
              <Icon size={18} />
              {t(item.key)}
            </button>
          )
        })}
      </nav>
      {deleting && (
        <div className="modal-backdrop" onClick={() => setDeleting(null)}>
          <div className="modal" onClick={(event) => event.stopPropagation()}>
            <h2>{t('workspace.deleteTitle')}</h2>
            <p>{t('workspace.deleteBody')}</p>
            <div className="row">
              <button
                type="button"
                className="btn"
                onClick={() => {
                  void window.rosa.workspaces.remove(deleting.id, 'move').then(() => {
                    setDeleting(null)
                    notify()
                  })
                }}
              >
                {t('workspace.moveChats')}
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  void window.rosa.workspaces.remove(deleting.id, 'delete').then(() => {
                    setDeleting(null)
                    if (openSessionId) openSession(null)
                    notify()
                  })
                }}
              >
                {t('workspace.deleteChats')}
              </button>
              <button type="button" className="btn" onClick={() => setDeleting(null)}>
                {t('workspace.cancel')}
              </button>
            </div>
          </div>
        </div>
      )}
    </aside>
  )
}
