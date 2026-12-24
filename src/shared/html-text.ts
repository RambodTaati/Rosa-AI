/** Turn an HTML page into readable text, and parse DuckDuckGo result links. */

export interface SearchHit {
  title: string
  url: string
  snippet: string
}

export function htmlToText(html: string, limit = 12000): string {
  const stripped = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/(p|div|h[1-6]|li|tr|br|section|article)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
  return stripped.length > limit ? `${stripped.slice(0, limit)}\n… [truncated]` : stripped
}

function decodeHref(href: string): string {
  try {
    const url = new URL(href, 'https://duckduckgo.com')
    const uddg = url.searchParams.get('uddg')
    if (uddg) return uddg
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.toString()
  } catch {
    /* ignore */
  }
  return ''
}

export function parseDuckDuckGo(html: string): SearchHit[] {
  const hits: SearchHit[] = []
  const blockRe = /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi
  let match: RegExpExecArray | null
  while ((match = blockRe.exec(html)) && hits.length < 8) {
    const url = decodeHref(match[1]!.replace(/&amp;/g, '&'))
    const title = htmlToText(match[2] ?? '', 200)
    if (!url || !title) continue
    hits.push({ title, url, snippet: '' })
  }
  if (!hits.length) {
    const loose = /<a[^>]*href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi
    while ((match = loose.exec(html)) && hits.length < 8) {
      const url = decodeHref(match[1]!.replace(/&amp;/g, '&'))
      if (!url || /duckduckgo\.com/i.test(url)) continue
      const title = htmlToText(match[2] ?? '', 200)
      if (title) hits.push({ title, url, snippet: '' })
    }
  }
  return hits
}

export function formatHits(hits: SearchHit[]): string {
  if (!hits.length) return 'No results.'
  return hits.map((hit, i) => `${i + 1}. ${hit.title}\n${hit.url}${hit.snippet ? `\n${hit.snippet}` : ''}`).join('\n\n')
}
