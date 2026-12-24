import type { ReactNode } from 'react'
import { LOCALES, LOCALE_NATIVE_NAME, type Locale } from '@shared/locale'

export function LanguagePicker({
  locale,
  label,
  onChange
}: {
  locale: Locale
  label: string
  onChange: (locale: Locale) => void
}): ReactNode {
  return (
    <select className="select" value={locale} onChange={(event) => onChange(event.target.value as Locale)} aria-label={label}>
      {LOCALES.map((code) => (
        <option key={code} value={code}>
          {LOCALE_NATIVE_NAME[code]}
        </option>
      ))}
    </select>
  )
}
