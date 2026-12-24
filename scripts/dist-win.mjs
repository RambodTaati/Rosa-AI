/**
 * Build the Windows app without code signing.
 * Run on Windows 11 from PowerShell or cmd. Node 22 or newer, including Node 24.
 *
 *   npm install
 *   npm run dist:win
 *
 * Outputs:
 *   dist/win-unpacked/rosa.exe
 *   dist/Rosa-<version>-windows-x64-setup.exe
 *   dist/Rosa-<version>-windows-x64-portable.exe
 *
 * signExecutable is false, so no certificate is required. The icon and version
 * strings are still written into rosa.exe.
 */
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'

if (process.platform !== 'win32') {
  console.error('npm run dist:win must be run on Windows. It writes dist\\win-unpacked\\rosa.exe.')
  process.exit(1)
}

process.env.CSC_IDENTITY_AUTO_DISCOVERY = 'false'
delete process.env.CSC_LINK
delete process.env.CSC_KEY_PASSWORD
delete process.env.WIN_CSC_LINK
delete process.env.WIN_CSC_KEY_PASSWORD

const require = createRequire(import.meta.url)
const builderCli = require.resolve('electron-builder/cli.js')

function run(command, args) {
  const result = spawnSync(command, args, { stdio: 'inherit', shell: command.endsWith('.cmd'), env: process.env })
  if (result.error) {
    console.error(result.error.message)
    process.exit(1)
  }
  if (result.status !== 0) process.exit(result.status ?? 1)
}

run('npm.cmd', ['run', 'build'])
run(process.execPath, [builderCli, '--win', '--x64', '--publish', 'never'])
