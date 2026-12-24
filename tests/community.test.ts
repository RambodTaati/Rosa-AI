import { readFile, rm } from 'node:fs/promises'
import * as path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  communityToolNeedsConsent,
  parseHubIndex,
  scrubShareContent,
  searchHubItems
} from '../src/shared/community'
import { installCommunitySkill, installCommunityTool } from '../src/main/community-install'
import { makeTestTemp } from './temp-dir'

const index = {
  version: 1,
  items: [
    {
      id: 'summarize-notes',
      kind: 'skill',
      name: 'Summarize notes',
      description: 'Turn notes into a short summary.',
      path: 'skills/summarize-notes/SKILL.md',
      author: 'Rosa AI community',
      version: '1.0.0',
      tags: ['notes']
    },
    {
      id: 'count-lines',
      kind: 'tool',
      name: 'count_lines',
      description: 'Count lines in a file.',
      path: 'tools/count-lines/tool.json',
      author: 'Rosa AI community',
      version: '1.0.0',
      tags: ['files']
    }
  ]
}

describe('community hub', () => {
  it('parses the hub index and searches it', () => {
    const parsed = parseHubIndex(index)
    expect(parsed.items).toHaveLength(2)
    expect(searchHubItems(parsed.items, 'count').map((item) => item.id)).toEqual(['count-lines'])
    expect(() => parseHubIndex({ version: 2, items: [] })).toThrow(/version/)
    expect(() =>
      parseHubIndex({
        version: 1,
        items: [{ ...index.items[0], path: '../secret.md' }]
      })
    ).toThrow(/unsafe/)
  })

  it('scrubs secrets, paths, addresses, emails, and phone numbers', () => {
    const scrubbed = scrubShareContent(
      'token ghp_abcdefghijklmnopqrstuvwxyz1234 path C:\\Users\\me\\notes.txt host 10.1.2.3 mail a@example.com phone +1 555 010 1234'
    )
    expect(scrubbed.text).toContain('[redacted-secret]')
    expect(scrubbed.text).toContain('[redacted-path]')
    expect(scrubbed.text).toContain('[redacted-ip]')
    expect(scrubbed.text).toContain('[redacted-email]')
    expect(scrubbed.text).toContain('[redacted-phone]')
    expect(scrubbed.findings.map((item) => item.kind)).toEqual(expect.arrayContaining(['secret', 'path', 'ip', 'email', 'phone']))
    expect(scrubbed.text).not.toContain('ghp_')
    expect(scrubbed.text).not.toContain('10.1.2.3')
  })

  it('installs a community skill and a community tool that still needs consent', async () => {
    const root = await makeTestTemp('rosa-hub-')
    const skill = parseHubIndex(index).items[0]!
    const tool = parseHubIndex(index).items[1]!
    const skillId = await installCommunitySkill(
      root,
      skill,
      '---\nname: Summarize notes\ndescription: Turn notes into a short summary.\n---\nWrite a short summary.\n',
      'example/Rosa-AI'
    )
    expect(skillId).toBe('community/summarize-notes')
    expect(await readFile(path.join(root, 'skills', 'community', 'summarize-notes', 'SKILL.md'), 'utf8')).toContain('short summary')
    const installed = await installCommunityTool(
      root,
      tool,
      JSON.stringify({
        name: 'count_lines',
        description: 'Count lines in a file.',
        kind: 'shell',
        template: 'wc -l {{path}}',
        parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] }
      }),
      'example/Rosa-AI'
    )
    expect(installed.source).toBe('community:example/Rosa-AI:count-lines')
    expect(installed.consented).toBe(false)
    expect(communityToolNeedsConsent(installed)).toBe(true)
    expect(communityToolNeedsConsent({ ...installed, consented: true })).toBe(false)
    expect(communityToolNeedsConsent({ source: undefined, consented: false })).toBe(false)
    const saved = JSON.parse(await readFile(path.join(root, 'tools', 'count_lines.json'), 'utf8')) as { source: string; consented: boolean }
    expect(saved.source).toContain('community:')
    expect(saved.consented).toBe(false)
    await rm(root, { recursive: true, force: true })
  })
})
