/** Keyless DuckDuckGo HTML search, or Brave when a key is saved. */
import { formatHits, htmlToText, parseDuckDuckGo, type SearchHit } from '../shared/html-text'
import { loadSettings } from './store'

const UA = 'Mozilla/5.0 (compatible; Rosa/0.1; +https://localhost)'

async function fetchHtml(url: string): Promise<string> {
  const res = await fetch(url, {
    redirect: 'follow',
    headers: { 'user-agent': UA, accept: 'text/html,application/json' },
    signal: AbortSignal.timeout(20000)
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.text()
}

async function braveSearch(query: string, key: string): Promise<SearchHit[]> {
  const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=8`
  const res = await fetch(url, {
    headers: { accept: 'application/json', 'x-subscription-token': key },
    signal: AbortSignal.timeout(20000)
  })
  if (!res.ok) throw new Error(`Brave search HTTP ${res.status}`)
  const json = (await res.json()) as { web?: { results?: { title?: string; url?: string; description?: string }[] } }
  return (json.web?.results ?? [])
    .filter((row) => row.url && row.title)
    .slice(0, 8)
    .map((row) => ({ title: String(row.title), url: String(row.url), snippet: String(row.description ?? '') }))
}

async function duckSearch(query: string): Promise<SearchHit[]> {
  const html = await fetchHtml(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`)
  return parseDuckDuckGo(html)
}

async function pageText(url: string): Promise<string> {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return ''
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return ''
  try {
    const html = await fetchHtml(parsed.toString())
    return htmlToText(html, 2500)
  } catch {
    return ''
  }
}

export async function webSearch(query: string, readPages: boolean): Promise<string> {
  const q = query.trim()
  if (!q) throw new Error('query is empty')
  const settings = await loadSettings()
  const key = (settings.searchApiKey ?? '').trim()
  const hits = key ? await braveSearch(q, key) : await duckSearch(q)
  let report = formatHits(hits)
  if (readPages) {
    for (const hit of hits.slice(0, 3)) {
      const text = await pageText(hit.url)
      if (text) report += `\n\n## ${hit.title}\n${hit.url}\n${text}`
    }
  }
  return report.length > 16000 ? `${report.slice(0, 16000)}\n… [truncated]` : report
}
