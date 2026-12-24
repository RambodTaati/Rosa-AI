/** Map Rosa's chat messages onto OpenAI and Anthropic request bodies. */

export interface WireToolCall {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

export type WireContent =
  | string
  | ({ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } })[]

export interface WireMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: WireContent
  toolCalls?: WireToolCall[]
  toolCallId?: string
}

function textOf(content: WireContent): string {
  if (typeof content === 'string') return content
  return content.filter((part) => part.type === 'text').map((part) => part.text).join('\n')
}

export function toOpenAiMessages(messages: WireMessage[]): Record<string, unknown>[] {
  return messages.map((m) => {
    if (m.role === 'tool') {
      return { role: 'tool', tool_call_id: m.toolCallId ?? '', content: textOf(m.content) }
    }
    if (m.role === 'assistant' && m.toolCalls?.length) {
      return { role: 'assistant', content: textOf(m.content) || '', tool_calls: m.toolCalls }
    }
    return { role: m.role, content: m.content }
  })
}

export interface AnthropicBlock {
  type: string
  text?: string
  id?: string
  name?: string
  input?: unknown
  tool_use_id?: string
  content?: string
}

/** Anthropic messages: tool results are user blocks, tool calls sit on the assistant. */
export function toAnthropicMessages(messages: WireMessage[]): { system: string; messages: { role: string; content: unknown }[] } {
  const system = messages
    .filter((m) => m.role === 'system')
    .map((m) => textOf(m.content))
    .join('\n\n')
  const out: { role: string; content: unknown }[] = []
  for (const m of messages) {
    if (m.role === 'system') continue
    if (m.role === 'tool') {
      const block: AnthropicBlock = {
        type: 'tool_result',
        tool_use_id: m.toolCallId ?? '',
        content: textOf(m.content)
      }
      const prev = out[out.length - 1]
      if (prev && prev.role === 'user' && Array.isArray(prev.content)) {
        ;(prev.content as AnthropicBlock[]).push(block)
      } else {
        out.push({ role: 'user', content: [block] })
      }
      continue
    }
    if (m.role === 'assistant' && m.toolCalls?.length) {
      const blocks: AnthropicBlock[] = []
      if (textOf(m.content).trim()) blocks.push({ type: 'text', text: textOf(m.content) })
      for (const call of m.toolCalls) {
        let input: unknown = {}
        try {
          input = JSON.parse(call.function.arguments || '{}')
        } catch {
          input = {}
        }
        blocks.push({ type: 'tool_use', id: call.id, name: call.function.name, input })
      }
      out.push({ role: 'assistant', content: blocks })
      continue
    }
    out.push({ role: m.role === 'assistant' ? 'assistant' : 'user', content: textOf(m.content) })
  }
  return { system, messages: out }
}
