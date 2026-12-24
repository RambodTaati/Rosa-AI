/** Read Windows Firewall rules for rosa.exe. Never requests elevation. */
import { spawnSync } from 'node:child_process'
import {
  firewallAllowCommand,
  inboundLooksBlocked,
  peerErrorLooksBlocked,
  rosaFirewallExe,
  type FirewallRuleView
} from '../shared/firewall-rule'
import { encodePowerShellCommand } from '../shared/powershell'

let cached: { at: number; blocked: boolean } | null = null

function currentExe(): string {
  return rosaFirewallExe(process.execPath, process.env.PORTABLE_EXECUTABLE_FILE)
}

function parseRules(raw: string): FirewallRuleView[] {
  const text = raw.trim()
  if (!text) return []
  try {
    const parsed = JSON.parse(text) as FirewallRuleView | FirewallRuleView[]
    return Array.isArray(parsed) ? parsed : [parsed]
  } catch {
    return []
  }
}

function queryWindowsRules(exePath: string): FirewallRuleView[] {
  const script = [
    `$exe = '${exePath.replace(/'/g, "''")}'`,
    '$rows = @()',
    'Get-NetFirewallApplicationFilter -ErrorAction SilentlyContinue | Where-Object { $_.Program -and ($_.Program -ieq $exe -or $_.Program -like ("*\\" + [IO.Path]::GetFileName($exe))) } | ForEach-Object {',
    '  $rule = $_ | Get-NetFirewallRule -ErrorAction SilentlyContinue',
    '  if ($rule) {',
    '    $rows += [pscustomobject]@{ direction = [string]$rule.Direction; action = [string]$rule.Action; enabled = [string]$rule.Enabled; program = [string]$_.Program }',
    '  }',
    '}',
    '$rows | ConvertTo-Json -Compress'
  ].join('\n')
  const encoded = encodePowerShellCommand(script)
  const result = spawnSync('powershell.exe', ['-NoProfile', '-EncodedCommand', encoded], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 8000
  })
  if (result.status !== 0) return []
  return parseRules(result.stdout || '')
}

export function firewallCommandForThisApp(): string {
  return firewallAllowCommand(currentExe())
}

export function windowsInboundBlocked(peerDetails: string[] = []): boolean {
  if (process.platform !== 'win32') return false
  const now = Date.now()
  if (!cached || now - cached.at > 30000) {
    const exe = currentExe()
    cached = { at: now, blocked: inboundLooksBlocked(queryWindowsRules(exe), exe) }
  }
  if (cached.blocked) return true
  return peerDetails.some((detail) => peerErrorLooksBlocked(detail))
}
