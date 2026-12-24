import { Check, Copy, WrapText } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter'
import { oneDark, oneLight } from 'react-syntax-highlighter/dist/esm/styles/prism'
import { codeLanguageLabel } from '@shared/answer-format'

export interface CodeBlockLabels {
  copy: string
  copied: string
  wrap: string
  scroll: string
}

function currentTheme(): 'light' | 'dark' {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'
}

export function CodeBlock({ code, language, labels }: { code: string; language: string; labels: CodeBlockLabels }): ReactNode {
  const [theme, setTheme] = useState<'light' | 'dark'>(currentTheme)
  const [copied, setCopied] = useState(false)
  const [wrap, setWrap] = useState(false)

  useEffect(() => {
    const root = document.documentElement
    const sync = (): void => setTheme(currentTheme())
    const observer = new MutationObserver(sync)
    observer.observe(root, { attributes: true, attributeFilter: ['data-theme'] })
    return () => observer.disconnect()
  }, [])

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      setCopied(false)
    }
  }

  return (
    <div className="code-block" dir="ltr" data-latin-digits="true" data-wrap={wrap ? 'true' : 'false'}>
      <div className="code-block-head">
        <span className="code-block-lang">{codeLanguageLabel(language)}</span>
        <span className="code-block-actions">
          <button type="button" className="code-block-btn" title={wrap ? labels.scroll : labels.wrap} aria-label={wrap ? labels.scroll : labels.wrap} onClick={() => setWrap((value) => !value)}>
            <WrapText size={14} />
          </button>
          <button type="button" className="code-block-btn" title={copied ? labels.copied : labels.copy} aria-label={copied ? labels.copied : labels.copy} onClick={() => void copy()}>
            {copied ? <Check size={14} /> : <Copy size={14} />}
            <span>{copied ? labels.copied : labels.copy}</span>
          </button>
        </span>
      </div>
      <SyntaxHighlighter
        language={language || 'text'}
        style={theme === 'dark' ? oneDark : oneLight}
        customStyle={{
          margin: 0,
          padding: '14px 16px',
          background: 'transparent',
          fontSize: '13px',
          lineHeight: 1.6,
          direction: 'ltr',
          textAlign: 'left',
          overflowX: wrap ? 'hidden' : 'auto',
          whiteSpace: wrap ? 'pre-wrap' : 'pre'
        }}
        codeTagProps={{
          style: {
            fontFamily: 'var(--st-font-mono)',
            direction: 'ltr',
            whiteSpace: wrap ? 'pre-wrap' : 'pre',
            background: 'transparent'
          }
        }}
      >
        {code.replace(/\n$/, '')}
      </SyntaxHighlighter>
    </div>
  )
}
