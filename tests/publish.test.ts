import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { preferredLinuxInstallRoot, preferredWindowsInstallRoot } from '../src/shared/install-layout'

describe('public install defaults', () => {
  it('uses the user folder on Windows and Linux', () => {
    expect(preferredWindowsInstallRoot({ localAppData: 'C:\\Users\\me\\AppData\\Local', home: 'C:\\Users\\me' })).toBe(
      'C:\\Users\\me\\AppData\\Local\\Rosa AI'
    )
    expect(preferredLinuxInstallRoot('/home/me')).toBe('/home/me/.local/share/rosa-ai')
  })

  it('points install URLs and the hub default at RambodTaati/Rosa-AI', () => {
    const files = ['README.md', 'README.fa.md', 'install.ps1', 'install.sh', 'src/shared/community.ts']
    expect(readFileSync('src/main/store.ts', 'utf8')).toContain('DEFAULT_HUB_REPO')
    for (const file of files) {
      const text = readFileSync(file, 'utf8')
      expect(text).toContain('RambodTaati')
      expect(text).not.toContain('<OWNER>')
    }
    expect(readFileSync('install.ps1', 'utf8')).toContain('https://raw.githubusercontent.com/RambodTaati/Rosa-AI/main/install.ps1')
    expect(readFileSync('install.sh', 'utf8')).toContain('https://raw.githubusercontent.com/RambodTaati/Rosa-AI/main/install.sh')
    expect(readFileSync('src/shared/community.ts', 'utf8')).toContain("DEFAULT_HUB_REPO = 'RambodTaati/Rosa-AI'")
    expect(readFileSync('install.ps1', 'utf8')).toContain('SHA256')
    expect(readFileSync('install.sh', 'utf8')).toContain('sha256sum')
    expect(readFileSync('install.sh', 'utf8')).toContain('wget')
    expect(readFileSync('LICENSE', 'utf8')).toContain('Rambod Taati')
  })
})
