import { isValidElement, memo, useState, type ReactNode } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import 'katex/dist/katex.min.css'
import { isolateLatinRuns, prefersRtl, prepareAnswer } from '@shared/answer-format'
import { CodeBlock, type CodeBlockLabels } from '../components/CodeBlock'

export interface MarkdownLabels extends CodeBlockLabels {
  think: string
  thinking: string
}

interface CodeProps {
  className?: string
  children?: ReactNode
}

function textOf(node: ReactNode): string {
  if (node == null || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children)
  return ''
}

function ThinkBlock({ text, open, labels }: { text: string; open: boolean; labels: MarkdownLabels }): ReactNode {
  const [expanded, setExpanded] = useState(true)
  return (
    <details
      className="think-block"
      open={expanded}
      onToggle={(event) => setExpanded(event.currentTarget.open)}
    >
      <summary>{open ? labels.thinking : labels.think}</summary>
      <div className="think-body">
        {text.split(/\n+/).map((line, index) => (
          <p key={index} dir="auto">
            {isolateLatinRuns(line)}
          </p>
        ))}
      </div>
    </details>
  )
}

function listDir(children: ReactNode, dir: 'auto' | 'rtl' | 'ltr'): 'rtl' | 'ltr' | 'auto' {
  if (dir === 'rtl' || dir === 'ltr') return dir
  return prefersRtl(textOf(children)) ? 'rtl' : 'auto'
}

function MarkdownBody({ text, dir, labels }: { text: string; dir: 'auto' | 'rtl' | 'ltr'; labels: MarkdownLabels }): ReactNode {
  return (
    <Markdown
      remarkPlugins={[remarkGfm, remarkMath]}
      rehypePlugins={[[rehypeKatex, { throwOnError: false, strict: 'ignore' }]]}
      components={{
        p({ children }) {
          return <p dir="auto">{children}</p>
        },
        h1({ children }) {
          return <h1 dir="auto">{children}</h1>
        },
        h2({ children }) {
          return <h2 dir="auto">{children}</h2>
        },
        h3({ children }) {
          return <h3 dir="auto">{children}</h3>
        },
        h4({ children }) {
          return <h4 dir="auto">{children}</h4>
        },
        li({ children }) {
          return <li dir="auto">{children}</li>
        },
        ul({ children }) {
          return <ul dir={listDir(children, dir)}>{children}</ul>
        },
        ol({ children }) {
          return <ol dir={listDir(children, dir)}>{children}</ol>
        },
        blockquote({ children }) {
          return <blockquote dir="auto">{children}</blockquote>
        },
        hr() {
          return <hr />
        },
        table({ children }) {
          return (
            <div className="md-table-wrap">
              <table>{children}</table>
            </div>
          )
        },
        th({ children }) {
          return <th dir="auto">{children}</th>
        },
        td({ children }) {
          return <td dir="auto">{children}</td>
        },
        code({ className, children }: CodeProps) {
          const match = /language-([\w-]+)/.exec(className ?? '')
          const raw = String(children ?? '')
          if (match || raw.includes('\n')) {
            return <CodeBlock code={raw.replace(/\n$/, '')} language={match?.[1] ?? 'text'} labels={labels} />
          }
          return (
            <code dir="ltr" data-latin-digits="true">
              {children}
            </code>
          )
        },
        pre({ children }: CodeProps) {
          return <>{children}</>
        },
        a({ href, children }) {
          return (
            <a href={href} target="_blank" rel="noreferrer">
              {children}
            </a>
          )
        }
      }}
    >
      {text}
    </Markdown>
  )
}

/** Markdown with per-block direction, LTR code, math, and a collapsible thinking section. */
export const MarkdownView = memo(function MarkdownView({
  text,
  reasoning = '',
  dir = 'auto',
  streaming = false,
  labels
}: {
  text: string
  reasoning?: string
  dir?: 'auto' | 'rtl' | 'ltr'
  streaming?: boolean
  labels: MarkdownLabels
}): ReactNode {
  const prepared = prepareAnswer(text, streaming)
  const thoughts = [reasoning.trim(), prepared.thinking].filter(Boolean).join('\n\n')
  const thinkingOpen = prepared.thinkingOpen || (streaming && Boolean(reasoning.trim()) && !prepared.answer)
  return (
    <div className="rosa-markdown">
      {thoughts ? <ThinkBlock text={thoughts} open={thinkingOpen} labels={labels} /> : null}
      {prepared.answer ? <MarkdownBody text={prepared.answer} dir={dir} labels={labels} /> : null}
      {streaming ? <span className="stream-caret" aria-hidden="true" /> : null}
    </div>
  )
})

export function markdownLabels(
  t: (key: 'chat.copy' | 'chat.copied' | 'chat.wrap' | 'chat.scroll' | 'chat.thoughts' | 'chat.thinkingNow') => string
): MarkdownLabels {
  return {
    copy: t('chat.copy'),
    copied: t('chat.copied'),
    wrap: t('chat.wrap'),
    scroll: t('chat.scroll'),
    think: t('chat.thoughts'),
    thinking: t('chat.thinkingNow')
  }
}
