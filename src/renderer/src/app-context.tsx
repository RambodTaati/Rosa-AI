import { createContext, useContext } from 'react'
import type { AppSettings } from '@shared/types'
import type { Locale, Translate } from './i18n'

export type ScreenId = 'chat' | 'models' | 'monitor' | 'serve' | 'skills' | 'hub' | 'memory' | 'tools' | 'sync' | 'settings'

export type ToastKind = 'error' | 'info' | 'success'

export interface ToastItem {
  id: string
  kind: ToastKind
  text: string
}

export interface AppContextValue {
  settings: AppSettings
  refreshSettings: () => Promise<void>
  patchSettings: (patch: Partial<AppSettings>) => Promise<void>
  screen: ScreenId
  navigate: (screen: ScreenId) => void
  openSessionId: string | null
  openSession: (id: string | null) => void
  pendingWorkspaceId: string
  setPendingWorkspaceId: (id: string) => void
  toasts: ToastItem[]
  toast: (kind: ToastKind, text: string) => void
  t: Translate
  locale: Locale
  activeModelId: string
  setActiveModelId: (id: string) => void
}

export const AppContext = createContext<AppContextValue | null>(null)

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext)
  if (!ctx) throw new Error('useApp must be used inside <AppContext.Provider>')
  return ctx
}
