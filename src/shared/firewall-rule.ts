/** Windows Firewall helpers for peer sync. The app never elevates itself. */

export const PEER_FIREWALL_TCP = 8758
export const PEER_FIREWALL_UDP = 8759

export function rosaFirewallExe(execPath: string, portableFile?: string): string {
  const portable = portableFile?.trim()
  return portable || execPath
}

function psQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`
}

/** Admin PowerShell that removes inbound Block rules for this exe and allows the peer ports on Private/LocalSubnet. */
export function firewallAllowCommand(exePath: string): string {
  const exe = psQuote(exePath)
  return [
    `$exe = ${exe}`,
    "Get-NetFirewallApplicationFilter -Program $exe -ErrorAction SilentlyContinue |",
    '  Get-NetFirewallRule |',
    "  Where-Object { $_.Direction -eq 'Inbound' -and $_.Action -eq 'Block' } |",
    '  Remove-NetFirewallRule',
    "Get-NetFirewallRule -DisplayName 'Rosa TCP 8758','Rosa UDP 8759' -ErrorAction SilentlyContinue | Remove-NetFirewallRule",
    "New-NetFirewallRule -DisplayName 'Rosa TCP 8758' -Direction Inbound -Action Allow -Protocol TCP -LocalPort 8758 -Program $exe -Profile Private -RemoteAddress LocalSubnet | Out-Null",
    "New-NetFirewallRule -DisplayName 'Rosa UDP 8759' -Direction Inbound -Action Allow -Protocol UDP -LocalPort 8759 -Program $exe -Profile Private -RemoteAddress LocalSubnet | Out-Null"
  ].join('\n')
}

export interface FirewallRuleView {
  direction: string
  action: string
  enabled: string
  program: string
}

/** True when an enabled inbound Block rule names this Rosa executable. */
export function inboundLooksBlocked(rules: FirewallRuleView[], exePath: string): boolean {
  const exe = exePath.replace(/\//g, '\\').toLowerCase()
  const base = exe.split('\\').pop() ?? exe
  return rules.some((rule) => {
    if (rule.direction.toLowerCase() !== 'inbound') return false
    if (rule.action.toLowerCase() !== 'block') return false
    if (rule.enabled && !/^(true|yes|1)$/i.test(rule.enabled)) return false
    const program = rule.program.replace(/\//g, '\\').toLowerCase()
    return program === exe || program.endsWith(`\\${base}`) || program.includes(base)
  })
}

export function peerErrorLooksBlocked(detail: string): boolean {
  return /timed out|timeout|econnrefused|ehostunreach|enetunreach|etimedout|firewall|blocked/i.test(detail)
}
