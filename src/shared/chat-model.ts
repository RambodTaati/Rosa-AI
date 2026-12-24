/**
 * Which model a chat should use, and how to describe a failed connection.
 * Pure helpers so the new-chat rules can be tested without Electron.
 */
import type { SavedModel } from './types'
import { translate } from './i18n'
import { normalizeLocale } from './locale'

/** Only Rosa's own engine listens on 8757. A remote provider keeps its own base URL. */
export function isEngineProvider(providerId?: string | null): boolean {
  return providerId === 'rosa-engine' || providerId === 'rosa-local'
}

export function isLocalEngineModel(modelId: string, model?: Pick<SavedModel, 'id' | 'local' | 'providerId'> | null): boolean {
  if (!modelId) return false
  // The provider decides. A Strata or remote model stays on that server even if an old record says local: true.
  if (model?.providerId && !isEngineProvider(model.providerId)) return false
  if (isEngineProvider(model?.providerId)) return true
  if (modelId === 'rosa-local' || modelId.startsWith('rosa-local')) return true
  return false
}

/** Drop local:true when the model belongs to Strata or any other non-engine provider. */
export function withoutForeignLocalFlag<T extends Pick<SavedModel, 'local' | 'providerId'>>(model: T): T {
  if (!model.local || isEngineProvider(model.providerId)) return model
  const next = { ...model }
  delete next.local
  return next
}

/** New chats use the last picked model, then the saved default. Never invent rosa-local. */
export function pickNewChatModel(input: {
  lastModelId?: string
  defaultModelId?: string
  availableIds?: string[]
}): string {
  const available = input.availableIds
  const usable = (id?: string): string => {
    const value = id?.trim() ?? ''
    if (!value) return ''
    if (available && available.length > 0 && !available.includes(value)) return ''
    return value
  }
  return usable(input.lastModelId) || usable(input.defaultModelId) || input.lastModelId?.trim() || input.defaultModelId?.trim() || ''
}

/** A saved rosa-local chat should move to the default model when the local engine has nothing loaded. */
export function shouldRetargetLocalSession(input: {
  sessionModelId: string
  defaultModelId?: string
  engineRunning: boolean
  engineModelLoaded: boolean
}): boolean {
  if (input.sessionModelId !== 'rosa-local' && !input.sessionModelId.startsWith('rosa-local')) return false
  if (input.engineRunning && input.engineModelLoaded) return false
  const fallback = input.defaultModelId?.trim() ?? ''
  return fallback.length > 0 && fallback !== input.sessionModelId
}

export function unreachableMessage(url: string, locale: string, detail?: string): string {
  const code = normalizeLocale(locale)
  const target = url.trim() || translate(code, 'chat.unknownAddress')
  return detail
    ? translate(code, 'chat.unreachableDetail', { target, detail })
    : translate(code, 'chat.unreachable', { target })
}

export function isUnreachableError(message: string): boolean {
  const text = message.toLowerCase()
  return text.includes('fetch failed') || text.includes('econnrefused') || text.includes('enotfound') || text.includes('network')
}

export function modelRouteLabel(input: { name: string; providerName: string; url: string }): string {
  const bits = [input.name, input.providerName, input.url].map((part) => part.trim()).filter(Boolean)
  return bits.join(' · ')
}
