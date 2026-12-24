/**
 * Messages typed while a reply is still streaming.
 * Stop holds the queue; it does not delete it. A later release sends the next item.
 */

export interface QueuedMessage {
  id: string
  text: string
}

export interface OutboundQueue {
  items: QueuedMessage[]
  /** Set when the user stops the current reply. The items stay until released or cleared. */
  held: boolean
}

export function emptyQueue(): OutboundQueue {
  return { items: [], held: false }
}

export function enqueue(queue: OutboundQueue, message: QueuedMessage): OutboundQueue {
  const text = message.text
  if (!text.trim()) return queue
  return { ...queue, items: [...queue.items, { id: message.id, text }] }
}

export function removeQueued(queue: OutboundQueue, id: string): OutboundQueue {
  return { ...queue, items: queue.items.filter((item) => item.id !== id) }
}

export function updateQueued(queue: OutboundQueue, id: string, text: string): OutboundQueue {
  return {
    ...queue,
    items: queue.items.map((item) => (item.id === id ? { ...item, text } : item))
  }
}

/** Move an item earlier (`-1`) or later (`1`) in send order. */
export function moveQueued(queue: OutboundQueue, id: string, direction: -1 | 1): OutboundQueue {
  const index = queue.items.findIndex((item) => item.id === id)
  const next = index + direction
  if (index < 0 || next < 0 || next >= queue.items.length) return queue
  const items = [...queue.items]
  const [item] = items.splice(index, 1)
  if (!item) return queue
  items.splice(next, 0, item)
  return { ...queue, items }
}

export function holdQueue(queue: OutboundQueue): OutboundQueue {
  return { ...queue, held: true }
}

export function releaseQueue(queue: OutboundQueue): OutboundQueue {
  return { ...queue, held: false }
}

export function clearQueue(): OutboundQueue {
  return emptyQueue()
}

/** The next non-empty item, when the queue is not held. */
export function peekSend(queue: OutboundQueue): QueuedMessage | null {
  if (queue.held) return null
  return queue.items.find((item) => item.text.trim()) ?? null
}

export function dropSent(queue: OutboundQueue, id: string): OutboundQueue {
  return removeQueued(queue, id)
}
