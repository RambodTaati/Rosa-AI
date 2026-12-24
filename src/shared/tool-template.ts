const UNSAFE = /[\r\n;&|`$<>]/

/**
 * Fill `{{name}}` placeholders. Values that contain shell metacharacters are
 * rejected so a model cannot break out of a command template.
 */
export function renderToolTemplate(template: string, args: Record<string, unknown>): string {
  if (!template.trim()) throw new Error('Tool template is empty')
  return template.replace(/\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g, (_m, key: string) => {
    const value = args[key]
    const text = value == null ? '' : String(value)
    if (UNSAFE.test(text)) {
      throw new Error(`Argument "${key}" contains characters that are not allowed in a tool template`)
    }
    return text
  })
}

export function assertTemplateSafe(template: string): void {
  if (template.length > 4000) throw new Error('Tool template is too long')
  if (!template.trim()) throw new Error('Tool template is empty')
}
