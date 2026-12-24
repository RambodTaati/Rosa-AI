/** Renderer i18n. Strings live in src/shared/locales. */
import { englishKeys, localeTables, translate, type I18nKey } from '@shared/i18n'
import type { Locale } from '@shared/locale'

export type { Locale, I18nKey }
export { LOCALES, LOCALE_NATIVE_NAME, isRtlLocale, localeTag } from '@shared/locale'

export type Translate = (key: I18nKey) => string

export function makeT(locale: Locale): Translate {
  return (key) => translate(locale, key)
}

export function dictionaries(): Record<Locale, Record<string, string>> {
  return localeTables()
}

const MODEL_KEYS = new Set(englishKeys().filter((key) => key.startsWith('model.')))

export function modelBlurb(locale: Locale, id: string, fallback: string): string {
  const key = `model.${id}`
  if (!MODEL_KEYS.has(key)) return fallback
  return translate(locale, key)
}

export function hardwareNote(locale: Locale, code: string): string {
  const key = `hw.${code}`
  if (!englishKeys().includes(key)) return code
  return translate(locale, key)
}

export function engineStateLabel(locale: Locale, state: string): string {
  const key = `engine.${state}`
  if (!englishKeys().includes(key)) return state
  return translate(locale, key)
}
