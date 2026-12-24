/** Localized tool errors. The error: prefix stays so the agent loop still sees a failure. */
import { translate } from './i18n'
import { normalizeLocale } from './locale'

const EXACT: Record<string, string> = {
  'Content exceeds 1MB': 'toolError.contentTooLarge',
  'Patched file exceeds 1MB': 'toolError.patchedTooLarge',
  'File looks binary': 'toolError.binary',
  'command is empty': 'toolError.commandEmpty',
  'script is empty': 'toolError.scriptEmpty',
  'action must be add, replace, or remove': 'toolError.memoryAction',
  'target must be memory or user': 'toolError.memoryTarget',
  'old_text was not found in the skill': 'toolError.skillOldText',
  'action must be create, patch, or edit': 'toolError.skillAction',
  'File is larger than 20MB': 'toolError.fileTooLarge',
  'action must be start, poll, list or kill': 'toolError.processAction',
  'question is required': 'toolError.questionRequired',
  'Invalid URL': 'toolError.invalidUrl',
  'Only http(s) URLs are allowed': 'toolError.httpOnly',
  'Path must be a non-empty string': 'toolError.pathEmpty',
  'the user denied this tool call': 'toolError.denied',
  'the user denied this community tool': 'toolError.deniedCommunity',
  'aborted before execution': 'toolError.aborted'
}

export function localizeToolError(message: string, locale: string = 'fa'): string {
  const code = normalizeLocale(locale)
  const trimmed = message.trim()
  const exact = EXACT[trimmed]
  if (exact) return translate(code, exact)
  if (trimmed.startsWith('Path "') && trimmed.includes('escapes the workspace')) return translate(code, 'toolError.pathEscape')
  if (/^HTTP \d+/.test(trimmed)) return translate(code, 'toolError.httpFailed', { detail: trimmed })
  if (code === 'fa' && /[\u0600-\u06FF]/.test(trimmed)) return trimmed
  return translate(code, 'toolError.generic', { detail: trimmed })
}

/** Default Persian wording, matching the previous install language. */
export function persianToolError(message: string): string {
  return localizeToolError(message, 'fa')
}

export function toolErrorResult(message: string, locale: string = 'fa'): string {
  return `error: ${localizeToolError(message, locale)}`
}
