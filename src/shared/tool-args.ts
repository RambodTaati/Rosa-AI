/** Tool-call JSON. A truncated call must not run with empty arguments. */

export function parseToolArgs(json: string): { ok: true; args: Record<string, unknown> } | { ok: false } {
  try {
    const parsed = JSON.parse(json || '{}') as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { ok: false }
    return { ok: true, args: parsed as Record<string, unknown> }
  } catch {
    return { ok: false }
  }
}

export function truncatedToolError(tool: string, locale: string = 'fa'): string {
  if (locale === 'fa' || !locale) {
    if (tool === 'write_file' || tool === 'patch') {
      return 'error: نوشتن فایل ناقص ماند چون آرگومان ابزار قطع شد. ادامه را با write_file و append=true بنویس.'
    }
    return 'error: آرگومان ابزار ناقص ماند و اجرا نشد. همان ابزار را دوباره با آرگومان کامل صدا بزن.'
  }
  if (tool === 'write_file' || tool === 'patch') {
    return 'error: The file write stopped because the tool arguments were cut off. Continue with write_file and append=true.'
  }
  return 'error: The tool arguments were incomplete, so the tool did not run. Call the same tool again with complete arguments.'
}

/** Windows command lines fail above a few thousand characters. File text belongs in write_file. */
export function shellCommandTooLong(command: string, platform = process.platform): boolean {
  if (platform !== 'win32') return command.length > 100_000
  return command.length > 7000
}

export function powershellEncodedTooLong(encoded: string): boolean {
  return encoded.length > 24000
}
