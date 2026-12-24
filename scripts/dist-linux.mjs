/**
 * Build the Linux app: an AppImage named rosa and a tar.gz.
 * Data stays next to the AppImage or the unpacked rosa binary.
 */
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'

if (process.platform !== 'linux') {
  console.error('npm run dist:linux must be run on Linux.')
  process.exit(1)
}

const require = createRequire(import.meta.url)
const builderCli = require.resolve('electron-builder/cli.js')

function run(command, args) {
  const result = spawnSync(command, args, { stdio: 'inherit', env: process.env })
  if (result.error) {
    console.error(result.error.message)
    process.exit(1)
  }
  if (result.status !== 0) process.exit(result.status ?? 1)
}

run('npm', ['run', 'build'])
run(process.execPath, [builderCli, '--linux', 'AppImage', 'tar.gz', '--x64', '--publish', 'never'])
