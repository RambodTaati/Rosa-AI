/** Text extraction for PDF, DOCX, XLSX and PPTX. No native addons. */
import { inflateSync } from 'node:zlib'
import { readZip, zipText, type ZipEntry } from './zip'

const MAX_OUT = 48 * 1024

function clip(text: string): string {
  const clean = text.replace(/\u0000/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
  return clean.length > MAX_OUT ? `${clean.slice(0, MAX_OUT)}\n… [truncated]` : clean
}

function decodeXml(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, n: string) => String.fromCharCode(parseInt(n, 16)))
}

function xmlTexts(xml: string, tag: string): string[] {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'g')
  const out: string[] = []
  let match: RegExpExecArray | null
  while ((match = re.exec(xml))) out.push(decodeXml(match[1]!.replace(/<[^>]+>/g, '')))
  return out
}

export function extractDocx(buf: Buffer): string {
  const entries = readZip(buf)
  const xml = zipText(entries, 'word/document.xml')
  if (!xml) throw new Error('DOCX has no word/document.xml')
  const paragraphs = xml.split(/<\/w:p>/).map((part) => xmlTexts(part, 'w:t').join(''))
  return clip(paragraphs.filter((line) => line.trim()).join('\n'))
}

function sharedStrings(entries: ZipEntry[]): string[] {
  const xml = zipText(entries, 'xl/sharedStrings.xml')
  if (!xml) return []
  return xml.split(/<\/si>/).map((part) => xmlTexts(part, 't').join('')).filter((s, i, all) => i < all.length - 1 || s)
}

export function extractXlsx(buf: Buffer): string {
  const entries = readZip(buf)
  const strings = sharedStrings(entries)
  const sheets = entries
    .filter((entry) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(entry.name))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
  if (!sheets.length) throw new Error('XLSX has no worksheets')
  const blocks: string[] = []
  for (const sheet of sheets) {
    const xml = sheet.data.toString('utf8')
    const rows: string[] = []
    const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g
    let row: RegExpExecArray | null
    while ((row = rowRe.exec(xml))) {
      const cells: string[] = []
      const cellRe = /<c\b([^>]*)>([\s\S]*?)<\/c>/g
      let cell: RegExpExecArray | null
      while ((cell = cellRe.exec(row[1]!))) {
        const attrs = cell[1] ?? ''
        const body = cell[2] ?? ''
        const inline = xmlTexts(body, 't').join('')
        const value = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1] ?? ''
        if (/\bt="s"/.test(attrs)) cells.push(strings[Number(value)] ?? '')
        else cells.push(inline || decodeXml(value))
      }
      if (cells.some((c) => c.trim())) rows.push(cells.join('\t'))
    }
    blocks.push(`# ${sheet.name}\n${rows.join('\n')}`)
  }
  return clip(blocks.join('\n\n'))
}

export function extractPptx(buf: Buffer): string {
  const entries = readZip(buf)
  const slides = entries
    .filter((entry) => /^ppt\/slides\/slide\d+\.xml$/i.test(entry.name))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
  if (!slides.length) throw new Error('PPTX has no slides')
  const blocks = slides.map((slide, i) => {
    const text = xmlTexts(slide.data.toString('utf8'), 'a:t').join(' ').replace(/\s+/g, ' ').trim()
    return `# Slide ${i + 1}\n${text}`
  })
  return clip(blocks.join('\n\n'))
}

function pdfLiteral(raw: string): string {
  return raw
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r')
    .replace(/\\t/g, '\t')
    .replace(/\\\(/g, '(')
    .replace(/\\\)/g, ')')
    .replace(/\\\\/g, '\\')
}

function pdfStrings(content: string): string[] {
  const out: string[] = []
  const tj = /\((?:\\.|[^\\)])*\)\s*Tj/g
  let match: RegExpExecArray | null
  while ((match = tj.exec(content))) {
    const inner = match[0].slice(1, match[0].lastIndexOf(')'))
    out.push(pdfLiteral(inner))
  }
  const arrays = /\[(.*?)\]\s*TJ/gs
  while ((match = arrays.exec(content))) {
    const parts = [...match[1]!.matchAll(/\((?:\\.|[^\\)])*\)/g)].map((part) => pdfLiteral(part[0].slice(1, -1)))
    if (parts.length) out.push(parts.join(''))
  }
  return out
}

function inflatePdfStream(dict: string, data: Buffer): Buffer {
  if (/\/Filter\s*\/FlateDecode/.test(dict) || /\/Filter\s*\[\s*\/FlateDecode/.test(dict)) {
    try {
      return inflateSync(data)
    } catch {
      return data
    }
  }
  return data
}

export function extractPdf(buf: Buffer): string {
  if (buf.subarray(0, 5).toString('latin1') !== '%PDF-') throw new Error('File is not a PDF')
  const latin = buf.toString('latin1')
  const chunks: string[] = []
  const streamRe = /stream\r?\n([\s\S]*?)endstream/g
  let match: RegExpExecArray | null
  while ((match = streamRe.exec(latin))) {
    const dictStart = Math.max(0, match.index - 400)
    const dict = latin.slice(dictStart, match.index)
    const raw = Buffer.from(match[1]!.replace(/^\r?\n/, '').replace(/\r?\n$/, ''), 'latin1')
    const decoded = inflatePdfStream(dict, raw).toString('latin1')
    chunks.push(...pdfStrings(decoded))
  }
  if (!chunks.length) chunks.push(...pdfStrings(latin))
  const text = chunks.join(' ').replace(/[ \t]+/g, ' ').trim()
  if (!text) throw new Error('No extractable text in this PDF')
  return clip(text)
}

export function extractByName(fileName: string, buf: Buffer): string {
  const lower = fileName.toLowerCase()
  if (lower.endsWith('.pdf')) return extractPdf(buf)
  if (lower.endsWith('.docx')) return extractDocx(buf)
  if (lower.endsWith('.xlsx')) return extractXlsx(buf)
  if (lower.endsWith('.pptx')) return extractPptx(buf)
  throw new Error('read_extract supports PDF, DOCX, XLSX and PPTX')
}
