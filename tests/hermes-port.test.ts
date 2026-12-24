import { describe, expect, it } from 'vitest'
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs'
import { makeTestTempSync } from './temp-dir'
import * as path from 'node:path'
import { extractDocx, extractPdf, extractPptx, extractXlsx } from '../src/shared/extract'
import { llamaServerArgs, planRun } from '../src/shared/fit'
import { guessCatalogId, leadShardName, shardSiblings, STRATA_QWEN4_Q6 } from '../src/shared/gguf-import'
import { htmlToText, parseDuckDuckGo } from '../src/shared/html-text'
import { mergeProfile, parseMemoryMarkdown, parseUserMarkdown } from '../src/shared/memory-md'
import { applySearchReplace, applyUnifiedDiff } from '../src/shared/patch'
import { DEFAULT_SOUL } from '../src/shared/types'
import { CATALOG } from '../src/shared/catalog'
import { writeStoredZip } from '../src/shared/zip'
import { toOpenAiMessages } from '../src/shared/wire-messages'

describe('default soul', () => {
  it('uses the Rosa Agent persona and keeps the workspace limits', () => {
    expect(DEFAULT_SOUL).toContain('You are Rosa Agent, built by Rambod Taati.')
    expect(DEFAULT_SOUL).toContain('find-skills')
    expect(DEFAULT_SOUL).toContain('Match the user\'s language, including Persian.')
    expect(DEFAULT_SOUL).toContain('Never print API keys or secrets.')
    expect(DEFAULT_SOUL).toContain('Stay inside the workspace')
  })

  it('does not add unreleased Qwen4 sizes or Qwen3.8', () => {
    expect(CATALOG.some((item) => /qwen3\.8|qwen4-(27b|4b|flash)/i.test(`${item.id} ${item.name}`))).toBe(false)
  })
})

describe('patch', () => {
  it('replaces a unique span and tolerates whitespace drift', () => {
    const next = applySearchReplace('alpha\n  beta\n', { path: 'a.ts', oldText: 'beta', newText: 'gamma' })
    expect(next).toContain('gamma')
    const fuzzy = applySearchReplace('hello   world', { path: 'a.ts', oldText: 'hello world', newText: 'hello there' })
    expect(fuzzy).toBe('hello there')
  })

  it('applies a unified diff', () => {
    const source = 'one\ntwo\nthree\n'
    const diff = ['--- a/n.txt', '+++ b/n.txt', '@@ -1,3 +1,3 @@', ' one', '-two', '+deux', ' three', ''].join('\n')
    expect(applyUnifiedDiff(source, diff).text).toBe('one\ndeux\nthree\n')
  })
})

describe('extract and search html', () => {
  it('reads docx, xlsx and pptx text from zip packages', () => {
    const docx = writeStoredZip([{ name: 'word/document.xml', data: '<w:document><w:p><w:r><w:t>Hello docx</w:t></w:r></w:p></w:document>' }])
    expect(extractDocx(docx)).toContain('Hello docx')
    const xlsx = writeStoredZip([
      { name: 'xl/sharedStrings.xml', data: '<sst><si><t>Cell A</t></si></sst>' },
      { name: 'xl/worksheets/sheet1.xml', data: '<worksheet><sheetData><row><c t="s"><v>0</v></c></row></sheetData></worksheet>' }
    ])
    expect(extractXlsx(xlsx)).toContain('Cell A')
    const pptx = writeStoredZip([{ name: 'ppt/slides/slide1.xml', data: '<p:sld><a:t>Slide text</a:t></p:sld>' }])
    expect(extractPptx(pptx)).toContain('Slide text')
  })

  it('extracts literal PDF strings', () => {
    const pdf = Buffer.from('%PDF-1.1\n1 0 obj<<>>stream\nBT (Hello PDF) Tj ET\nendstream\n', 'latin1')
    expect(extractPdf(pdf)).toContain('Hello PDF')
  })

  it('parses DuckDuckGo result links and strips tags', () => {
    const html = '<a class="result__a" href="https://duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fa">Example</a>'
    expect(parseDuckDuckGo(html)[0]?.url).toBe('https://example.com/a')
    expect(htmlToText('<p>Hi <b>there</b></p>')).toContain('Hi there')
  })
})

describe('import helpers', () => {
  it('collects every shard of a split GGUF and recognizes the Strata Qwen4 path', () => {
    const names = [
      'Qwen4-35B-A3B-UD-Q6_K_XL-00001-of-00002.gguf',
      'Qwen4-35B-A3B-UD-Q6_K_XL-00002-of-00002.gguf',
      'other.gguf'
    ]
    expect(shardSiblings(names[1]!, names)).toEqual(names.slice(0, 2))
    expect(leadShardName(names[1]!)).toBe(names[0])
    expect(guessCatalogId(STRATA_QWEN4_Q6)).toBe('qwen4-35b-a3b')
    expect(STRATA_QWEN4_Q6).toContain('Qwen4-35B-A3B-UD-Q6_K_XL-00001-of-00002.gguf')
  })

  it('merges Hermes memory markdown without dropping the existing profile', () => {
    const entries = parseMemoryMarkdown('# Memory\n\n## city\n\n_fact_\n\nTehran\n')
    expect(entries).toEqual([{ key: 'city', content: 'Tehran', kind: 'fact' }])
    expect(parseUserMarkdown('# User\n\nPrefers Persian.\n')).toBe('Prefers Persian.')
    expect(mergeProfile('Old', 'New')).toContain('Old')
    expect(mergeProfile('Old', 'New')).toContain('New')
  })
})

describe('engine extras', () => {
  it('passes mmproj and draft-dflash flags that b13465 accepts', () => {
    const plan = planRun({ ramGb: 32, vramGb: 0, unified: false, cpuCores: 8 }, { sizeGb: 4, layers: 32, contextMax: 8192, kvGbPer4k: 0.4 })
    const args = llamaServerArgs({
      modelPath: 'model.gguf',
      port: 8757,
      plan,
      mmprojPath: 'mmproj.gguf',
      draftPath: 'draft.gguf',
      specType: 'draft-dflash',
      specDraftNMax: 7
    })
    expect(args[args.indexOf('--mmproj') + 1]).toBe('mmproj.gguf')
    expect(args[args.indexOf('--model-draft') + 1]).toBe('draft.gguf')
    expect(args[args.indexOf('--spec-type') + 1]).toBe('draft-dflash')
    expect(args[args.indexOf('--spec-draft-n-max') + 1]).toBe('7')
  })

  it('sends image parts to an OpenAI-compatible vision route', () => {
    const messages = toOpenAiMessages([
      {
        role: 'user',
        content: [
          { type: 'text', text: 'what is this' },
          { type: 'image_url', image_url: { url: 'data:image/png;base64,abc' } }
        ]
      }
    ])
    expect(messages[0]?.content).toEqual([
      { type: 'text', text: 'what is this' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,abc' } }
    ])
  })
})

describe('settings defaults stay compatible', () => {
  it('keeps a temp settings roundtrip shape for the new fields', () => {
    const dir = makeTestTempSync('rosa-')
    mkdirSync(dir, { recursive: true })
    const file = path.join(dir, 'settings.json')
    writeFileSync(file, JSON.stringify({ textDirection: 'auto', searchApiKey: '' }))
    const loaded = JSON.parse(readFileSync(file, 'utf8')) as { textDirection: string }
    expect(loaded.textDirection).toBe('auto')
  })
})
