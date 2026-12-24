/** Locale tables. Every language file must contain every English key. */
import ar from './locales/ar.json'
import de from './locales/de.json'
import en from './locales/en.json'
import es from './locales/es.json'
import fa from './locales/fa.json'
import fr from './locales/fr.json'
import ru from './locales/ru.json'
import tr from './locales/tr.json'
import zh from './locales/zh.json'
import { normalizeLocale, type Locale } from './locale'

export type I18nKey = keyof typeof en

const TABLES: Record<Locale, Record<string, string>> = { fa, en, ar, tr, de, fr, es, ru, zh }

export function translate(locale: Locale | string, key: string, vars?: Record<string, string | number>): string {
  const code = normalizeLocale(locale)
  const table = TABLES[code]
  let text = table[key] ?? en[key as I18nKey] ?? key
  if (vars) {
    for (const [name, value] of Object.entries(vars)) {
      text = text.split(`{${name}}`).join(String(value))
    }
  }
  return text
}

export function localeTables(): Record<Locale, Record<string, string>> {
  return TABLES
}

export function englishKeys(): string[] {
  return Object.keys(en)
}
