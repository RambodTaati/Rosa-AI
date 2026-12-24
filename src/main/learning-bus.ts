/** Notices the chat shows after the agent saves a skill, tool, or memory. */
export interface LearningNotice {
  kind: 'skill' | 'tool' | 'memory'
  id: string
  title: string
}

const pending: LearningNotice[] = []

export function noteLearning(notice: LearningNotice): void {
  pending.push(notice)
}

export function takeLearningNotices(): LearningNotice[] {
  return pending.splice(0, pending.length)
}
