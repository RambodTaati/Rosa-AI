/** UI languages. Persian stays the default for an existing install. */

export const LOCALES = ['fa', 'en', 'ar', 'tr', 'de', 'fr', 'es', 'ru', 'zh'] as const

export type Locale = (typeof LOCALES)[number]

export const LOCALE_NATIVE_NAME: Record<Locale, string> = {
  fa: 'فارسی',
  en: 'English',
  ar: 'العربية',
  tr: 'Türkçe',
  de: 'Deutsch',
  fr: 'Français',
  es: 'Español',
  ru: 'Русский',
  zh: '中文'
}

export const LOCALE_ENGLISH_NAME: Record<Locale, string> = {
  fa: 'Persian',
  en: 'English',
  ar: 'Arabic',
  tr: 'Turkish',
  de: 'German',
  fr: 'French',
  es: 'Spanish',
  ru: 'Russian',
  zh: 'Chinese'
}

const TAG: Record<Locale, string> = {
  fa: 'fa-IR',
  en: 'en-US',
  ar: 'ar',
  tr: 'tr-TR',
  de: 'de-DE',
  fr: 'fr-FR',
  es: 'es-ES',
  ru: 'ru-RU',
  zh: 'zh-CN'
}

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value)
}

/** Unknown or missing values stay Persian, matching the previous default. */
export function normalizeLocale(value: unknown): Locale {
  return isLocale(value) ? value : 'fa'
}

export function isRtlLocale(locale: Locale): boolean {
  return locale === 'fa' || locale === 'ar'
}

export function localeTag(locale: Locale): string {
  return TAG[locale]
}

export function replyLanguageInstruction(locale: Locale): string {
  const name = LOCALE_ENGLISH_NAME[locale]
  return `Always reply to the user in ${name}. Even if a tool result is in another language, write the answer in ${name}. Also describe the status and the next step in ${name}.`
}
