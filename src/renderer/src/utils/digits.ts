/** Show Persian digits in visible UI text. Paths, code, and URLs stay Latin. */

const FA = '۰۱۲۳۴۵۶۷۸۹'

function skip(el: Element | null): boolean {
  if (!el) return true
  if (el.closest('code, pre, .path, .log-view, .model-chip, .model-menu, [data-latin-digits="true"]')) return true
  const tag = el.tagName
  return tag === 'SCRIPT' || tag === 'STYLE' || tag === 'TEXTAREA'
}

function convertText(node: Text): void {
  const parent = node.parentElement
  if (skip(parent)) return
  const value = node.nodeValue
  if (!value || !/\d/.test(value)) return
  node.nodeValue = value.replace(/\d/g, (digit) => FA[Number(digit)]!)
}

function walk(node: Node): void {
  if (node.nodeType === Node.TEXT_NODE) {
    convertText(node as Text)
    return
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return
  const el = node as Element
  if (skip(el) && el.tagName !== 'BODY' && el.id !== 'root') return
  for (const child of Array.from(node.childNodes)) walk(child)
}

export function localizeDocumentDigits(): void {
  if (document.documentElement.lang !== 'fa') return
  walk(document.body)
}

export function watchDocumentDigits(): () => void {
  const run = (): void => localizeDocumentDigits()
  run()
  const observer = new MutationObserver(() => run())
  observer.observe(document.documentElement, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['lang']
  })
  return () => observer.disconnect()
}

export function parseUiNumber(raw: string): number {
  const latin = raw
    .replace(/[۰-۹]/g, (digit) => String(FA.indexOf(digit)))
    .replace(/٫/g, '.')
    .replace(/,/g, '')
    .trim()
  return Number(latin)
}
