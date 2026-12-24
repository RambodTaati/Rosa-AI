/** When Rosa should pause and decide whether a task is worth saving. */

const CORRECTION =
  /(?:\b(?:no|wrong|incorrect|not that|instead)\b|اشتباه|غلط|نه،|این نیست|دوباره)/i

export function looksLikeCorrection(text: string): boolean {
  return CORRECTION.test(text)
}

export function shouldNudgeLearning(input: {
  enabled: boolean
  toolCalls: number
  userText: string
}): boolean {
  if (!input.enabled) return false
  if (input.toolCalls >= 2) return true
  if (input.toolCalls >= 1 && looksLikeCorrection(input.userText)) return true
  return false
}
