/** Per-session task list the model updates and the chat screen shows. */
import * as path from 'node:path'
import type { TodoItem, TodoStatus } from '../shared/types'
import { todoStatus } from '../shared/persist-loop'
import { pushEvent } from './events'
import { readJson, rosaRoot, writeJson } from './store'

const file = (sessionId: string): string => path.join(rosaRoot(), 'todos', `${sessionId}.json`)

function normalize(item: TodoItem, fallbackId: string): TodoItem {
  const done = item.done === true || item.status === 'done'
  const status: TodoStatus = done ? 'done' : item.status === 'waiting' ? 'waiting' : 'active'
  return { id: String(item.id || fallbackId), text: String(item.text ?? '').trim(), done, status }
}

function render(items: TodoItem[]): string {
  if (!items.length) return 'No tasks.'
  return items
    .map((item) => {
      const status = todoStatus(item)
      const mark = status === 'done' ? '[x]' : status === 'waiting' ? '[منتظر شما]' : '[در حال انجام]'
      return `${mark} ${item.id} ${item.text}`
    })
    .join('\n')
}

export async function loadTodos(sessionId: string): Promise<TodoItem[]> {
  if (!sessionId) return []
  const items = await readJson<TodoItem[]>(file(sessionId), [])
  return items.map((item, index) => normalize(item, `t${index + 1}`))
}

async function saveTodos(sessionId: string, items: TodoItem[]): Promise<TodoItem[]> {
  await writeJson(file(sessionId), items)
  pushEvent('todo', { sessionId, items })
  return items
}

/** Open tasks wait for the user. Done tasks stay done. */
export async function markTodosWaiting(sessionId: string): Promise<void> {
  if (!sessionId) return
  const items = await loadTodos(sessionId)
  if (!items.some((item) => todoStatus(item) === 'active')) return
  await saveTodos(
    sessionId,
    items.map((item) => (todoStatus(item) === 'active' ? { ...item, status: 'waiting' as const, done: false } : item))
  )
}

export async function clearTodosWaiting(sessionId: string): Promise<void> {
  if (!sessionId) return
  const items = await loadTodos(sessionId)
  if (!items.some((item) => todoStatus(item) === 'waiting')) return
  await saveTodos(
    sessionId,
    items.map((item) => (todoStatus(item) === 'waiting' ? { ...item, status: 'active' as const, done: false } : item))
  )
}

export async function applyTodo(
  sessionId: string,
  action: string,
  input: { id?: string; text?: string; done?: boolean; status?: TodoStatus; items?: TodoItem[] }
): Promise<string> {
  if (!sessionId) throw new Error('todo needs an active chat session')
  let items = await loadTodos(sessionId)
  if (action === 'list') return render(items)
  if (action === 'replace') {
    const next = Array.isArray(input.items) ? input.items : []
    items = next
      .filter((item) => item && String(item.text ?? '').trim())
      .slice(0, 40)
      .map((item, i) => normalize(item, `t${i + 1}`))
  } else if (action === 'add') {
    const text = String(input.text ?? '').trim()
    if (!text) throw new Error('text is required')
    items = [...items, normalize({ id: `t${Date.now().toString(36)}`, text, done: false, status: input.status === 'waiting' ? 'waiting' : 'active' }, 't')]
  } else if (action === 'update' || action === 'complete' || action === 'remove') {
    const id = String(input.id ?? '')
    const idx = items.findIndex((item) => item.id === id)
    if (idx < 0) throw new Error(`No task "${id}"`)
    if (action === 'remove') items = items.filter((item) => item.id !== id)
    else {
      const current = items[idx]!
      const done = action === 'complete' ? true : input.done ?? current.done
      const status: TodoStatus = done ? 'done' : input.status === 'waiting' ? 'waiting' : input.status === 'active' ? 'active' : current.status === 'waiting' ? 'waiting' : 'active'
      items[idx] = {
        ...current,
        text: input.text != null ? String(input.text).trim() || current.text : current.text,
        done,
        status
      }
    }
  } else {
    throw new Error('action must be list, add, update, complete, remove or replace')
  }
  return render(await saveTodos(sessionId, items))
}
