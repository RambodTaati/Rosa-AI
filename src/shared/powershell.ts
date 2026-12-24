/** Windows PowerShell launch that keeps quoting and $ variables intact. */

export function encodePowerShellCommand(script: string): string {
  const wrapped = [
    '[Console]::InputEncoding = [System.Text.Encoding]::UTF8',
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    '$OutputEncoding = [System.Text.Encoding]::UTF8',
    script
  ].join('\n')
  return Buffer.from(wrapped, 'utf16le').toString('base64')
}

export function decodePowerShellCommand(encoded: string): string {
  return Buffer.from(encoded, 'base64').toString('utf16le')
}

/** True when the shell printed the command back instead of running it. */
export function looksLikeEchoedCommand(command: string, output: string): boolean {
  const cmd = command.trim()
  const body = output.replace(/\[exit -?\d+\]\s*$/, '').trim()
  if (!cmd || !body) return false
  if (body === cmd) return true
  const lines = body
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  if (lines.length > 0 && lines.length <= 3 && lines.every((line) => line === cmd || cmd.includes(line) || line.includes(cmd))) {
    return true
  }
  return body.includes(cmd) && body.length <= cmd.length + 48
}

export function flagEchoedCommand(command: string, output: string): string {
  if (!looksLikeEchoedCommand(command, output)) return output
  return `${output}\n\nرزا: پوسته فرمان را به‌جای اجرا دوباره چاپ کرد. احتمالاً نقل‌قول یا متغیر $ خورده شده. همان اسکریپت را با run_powershell اجرا کن.`
}
