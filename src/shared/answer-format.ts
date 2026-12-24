/** Prepare a streamed assistant answer for Markdown rendering. */

const THINK_OPEN = /<(think|thinking|reasoning)>/i
const THINK_CLOSE = /<\/(think|thinking|reasoning)>/i

export interface SplitAnswer {
  thinking: string
  answer: string
  thinkingOpen: boolean
}

/** Pull Qwen-style think blocks out of the visible answer. An unclosed tag stays open while tokens arrive. */
export function splitThinking(text: string): SplitAnswer {
  let rest = text
  const thoughts: string[] = []
  let thinkingOpen = false

  while (rest.length > 0) {
    const open = THINK_OPEN.exec(rest)
    if (!open || open.index === undefined) break
    const before = rest.slice(0, open.index)
    const afterOpen = rest.slice(open.index + open[0].length)
    const close = THINK_CLOSE.exec(afterOpen)
    if (!close || close.index === undefined) {
      thoughts.push(afterOpen)
      rest = before
      thinkingOpen = true
      break
    }
    thoughts.push(afterOpen.slice(0, close.index))
    rest = before + afterOpen.slice(close.index + close[0].length)
  }

  return {
    thinking: thoughts.map((part) => part.trim()).filter(Boolean).join('\n\n'),
    answer: rest.replace(/^\s+/, ''),
    thinkingOpen
  }
}

/** Close an unfinished fence or math block so a partial stream does not swallow the rest of the answer. */
export function closeOpenMarkdown(text: string): string {
  let next = text
  const fences = next.match(/^[ \t]*```/gm) ?? []
  if (fences.length % 2 === 1) next += '\n```'
  const dollars = next.match(/\$\$/g) ?? []
  if (dollars.length % 2 === 1) next += '$$'
  return next
}

export function prepareAnswer(text: string, streaming: boolean): SplitAnswer {
  const split = splitThinking(text)
  if (!streaming) return split
  return {
    ...split,
    thinking: split.thinkingOpen ? split.thinking : split.thinking,
    answer: split.thinkingOpen ? split.answer : closeOpenMarkdown(split.answer)
  }
}

const LANGUAGE_LABELS: Record<string, string> = {
  js: 'JavaScript',
  javascript: 'JavaScript',
  ts: 'TypeScript',
  typescript: 'TypeScript',
  tsx: 'TSX',
  jsx: 'JSX',
  py: 'Python',
  python: 'Python',
  json: 'JSON',
  sh: 'Shell',
  bash: 'Bash',
  shell: 'Shell',
  css: 'CSS',
  html: 'HTML',
  md: 'Markdown',
  markdown: 'Markdown',
  sql: 'SQL',
  yaml: 'YAML',
  yml: 'YAML',
  rust: 'Rust',
  go: 'Go',
  java: 'Java',
  c: 'C',
  cpp: 'C++',
  text: 'Text',
  plaintext: 'Text'
}

export function codeLanguageLabel(language: string): string {
  const key = language.trim().toLowerCase()
  if (!key) return 'Text'
  return LANGUAGE_LABELS[key] ?? language
}

/** Keep a Latin phrase, including its final punctuation, in left-to-right order inside Persian text. */
export function isolateLatinRuns(text: string): string {
  return text.replace(/[A-Za-z][A-Za-z0-9 ,.'’"():;!?/+_-]*[A-Za-z0-9.!?]|[A-Za-z]/g, (run) => `\u2066${run}\u2069`)
}

/** True when the first strong character is Arabic or Persian, so a list should put its markers on the right. */
export function prefersRtl(text: string): boolean {
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0
    if (code >= 0x0590 && code <= 0x08ff) return true
    if ((code >= 0x0041 && code <= 0x005a) || (code >= 0x0061 && code <= 0x007a)) return false
  }
  return false
}
