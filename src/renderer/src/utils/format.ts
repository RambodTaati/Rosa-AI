/** Small formatting / DOM helpers shared across screens. */

/** Join class names, skipping falsy values. */
export function cn(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ')
}

/** Extract a readable message from a rejected promise. */
export function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message
  if (typeof e === 'string') return e
  try {
    return JSON.stringify(e)
  } catch {
    return 'Unknown error'
  }
}

const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹'

export function faDigits(value: string | number): string {
  return String(value).replace(/\d/g, (digit) => FA_DIGITS[Number(digit)]!).replace(/\./g, '٫')
}

function uiDigits(value: string): string {
  if (typeof document !== 'undefined' && document.documentElement.lang === 'fa') return faDigits(value)
  return value
}

export function formatGb(gb: number): string {
  const raw = gb >= 1024 ? `${(gb / 1024).toFixed(1)} TB` : Number.isInteger(gb) ? `${gb} GB` : `${gb.toFixed(1)} GB`
  return uiDigits(raw)
}

export function formatMb(mb: number): string {
  const raw = mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`
  return uiDigits(raw)
}

export function formatUptime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  if (h > 0) return `${h}h ${m}m`
  if (m > 0) return `${m}m ${sec}s`
  return `${sec}s`
}

function uiLocale(): string | undefined {
  if (typeof document === 'undefined') return undefined
  const lang = document.documentElement.lang
  if (lang === 'fa') return 'fa-IR'
  if (lang === 'ar') return 'ar'
  if (lang === 'zh') return 'zh-CN'
  if (lang === 'tr') return 'tr-TR'
  if (lang === 'de') return 'de-DE'
  if (lang === 'fr') return 'fr-FR'
  if (lang === 'es') return 'es-ES'
  if (lang === 'ru') return 'ru-RU'
  if (lang === 'en') return 'en-US'
  return undefined
}

export function formatTime(ts: number): string {
  return uiDigits(new Date(ts).toLocaleTimeString(uiLocale() ?? [], { hour: '2-digit', minute: '2-digit' }))
}

export function formatDateTime(ts: number): string {
  return uiDigits(
    new Date(ts).toLocaleString(uiLocale() ?? [], {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    })
  )
}

export function formatNumber(n: number): string {
  return uiDigits(n.toLocaleString('en-US'))
}

/** Date bucket key for the Sessions screen grouping. */
export function dateBucket(ts: number): 'today' | 'yesterday' | 'week' | 'older' {
  const now = new Date()
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  if (ts >= startOfToday) return 'today'
  if (ts >= startOfToday - 86_400_000) return 'yesterday'
  // start of current week (Monday)
  const dow = (now.getDay() + 6) % 7
  const startOfWeek = startOfToday - dow * 86_400_000
  if (ts >= startOfWeek) return 'week'
  return 'older'
}

/** Mask a secret, keeping the last 4 chars visible. */
export function maskSecret(value: string): string {
  if (!value) return ''
  if (value.length <= 8) return '•'.repeat(value.length)
  return `${value.slice(0, 4)}${'•'.repeat(Math.min(12, value.length - 8))}${value.slice(-4)}`
}

/** Estimate cost in USD from token usage and per-1M rates. */
export function estimateCost(
  promptTokens: number,
  completionTokens: number,
  costIn?: number,
  costOut?: number
): number | null {
  if (costIn == null && costOut == null) return null
  const inp = (promptTokens / 1_000_000) * (costIn ?? 0)
  const out = (completionTokens / 1_000_000) * (costOut ?? 0)
  return inp + out
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

/** Trigger a client-side file download from a string blob. */
export function downloadText(fileName: string, text: string, mime = 'application/json'): void {
  const blob = new Blob([text], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}

export function uid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}