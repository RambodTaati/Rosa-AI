/** Browse, install, and share community skills and tools. Uploads happen only after an explicit share call. */
import { promises as fs } from 'node:fs'
import * as path from 'node:path'
import {
  communityToolNeedsConsent,
  DEFAULT_HUB_REPO,
  hubRepoReady,
  parseHubIndex,
  parseHubRepo,
  scrubShareContent,
  searchHubItems,
  type HubItem,
  type ScrubFinding
} from '../shared/community'
import { serializeSkillMarkdown } from '../shared/skill-md'
import { dataDir } from './paths'
import { loadCustomTools, loadSettings, saveCustomTools } from './store'
import { getSkill } from './skills'
import { installCommunitySkill, installCommunityTool } from './community-install'
import { readGithubToken } from './github-auth'
import { log } from './logger'

export interface HubListing {
  repo: string
  ready: boolean
  items: HubItem[]
}

export interface SharePreview {
  kind: 'skill' | 'tool'
  id: string
  title: string
  original: string
  content: string
  findings: ScrubFinding[]
  path: string
}

async function hubRepo(): Promise<string> {
  const settings = await loadSettings()
  return (settings.hubRepo || DEFAULT_HUB_REPO).trim()
}

async function fetchText(url: string): Promise<string> {
  const res = await fetch(url, { headers: { 'User-Agent': 'Rosa-AI', Accept: 'text/plain, application/json' } })
  if (!res.ok) throw new Error(`Hub download failed (${res.status})`)
  return res.text()
}

function rawUrl(repo: string, file: string): string {
  const parsed = parseHubRepo(repo)
  if (!parsed) throw new Error('Hub repository must look like owner/Rosa-AI')
  return `https://raw.githubusercontent.com/${parsed.owner}/${parsed.repo}/main/community/${file}`
}

export async function listHub(query = ''): Promise<HubListing> {
  const repo = await hubRepo()
  if (!hubRepoReady(repo)) return { repo, ready: false, items: [] }
  const index = parseHubIndex(await fetchText(rawUrl(repo, 'index.json')))
  return { repo, ready: true, items: searchHubItems(index.items, query) }
}

export async function previewHubItem(id: string, kind: HubItem['kind']): Promise<{ item: HubItem; content: string }> {
  const listing = await listHub()
  const item = listing.items.find((entry) => entry.id === id && entry.kind === kind)
  if (!item) throw new Error('That community item is not in the hub index')
  const content = await fetchText(rawUrl(listing.repo, item.path))
  return { item, content }
}

export async function installHubItem(id: string, kind: HubItem['kind']): Promise<{ id: string; kind: HubItem['kind'] }> {
  const preview = await previewHubItem(id, kind)
  const repo = await hubRepo()
  if (kind === 'skill') {
    const installed = await installCommunitySkill(dataDir(), preview.item, preview.content, repo)
    return { id: installed, kind }
  }
  const tool = await installCommunityTool(dataDir(), preview.item, preview.content, repo)
  return { id: tool.id, kind }
}

export async function previewShare(kind: 'skill' | 'tool', id: string): Promise<SharePreview> {
  if (kind === 'skill') {
    const skill = await getSkill(id)
    const original = serializeSkillMarkdown({
      name: skill.name,
      description: skill.description,
      version: skill.version || '1.0.0',
      author: skill.author,
      tags: skill.tags ?? [],
      body: skill.body ?? ''
    })
    const scrubbed = scrubShareContent(original)
    const slug = id.split('/').pop() || 'skill'
    return {
      kind,
      id,
      title: skill.name,
      original,
      content: scrubbed.text,
      findings: scrubbed.findings,
      path: `community/skills/${slug}/SKILL.md`
    }
  }
  const tool = (await loadCustomTools()).find((entry) => entry.id === id || entry.name === id)
  if (!tool) throw new Error('Tool not found')
  const original = JSON.stringify(
    {
      name: tool.name,
      description: tool.description,
      kind: tool.kind,
      template: tool.template,
      parameters: tool.parameters
    },
    null,
    2
  )
  const scrubbed = scrubShareContent(original)
  return {
    kind,
    id: tool.id,
    title: tool.name,
    original,
    content: scrubbed.text,
    findings: scrubbed.findings,
    path: `community/tools/${tool.name}/tool.json`
  }
}

async function github(pathname: string, token: string, init?: RequestInit): Promise<Response> {
  return fetch(`https://api.github.com${pathname}`, {
    ...init,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'User-Agent': 'Rosa-AI',
      ...(init?.headers ?? {})
    }
  })
}

async function githubJson<T>(pathname: string, token: string, init?: RequestInit): Promise<T> {
  const res = await github(pathname, token, init)
  const body = (await res.json().catch(() => ({}))) as T & { message?: string }
  if (!res.ok) throw new Error(body.message || `GitHub request failed (${res.status})`)
  return body
}

export async function shareToHub(kind: 'skill' | 'tool', id: string): Promise<{ url: string }> {
  const token = await readGithubToken()
  if (!token) throw new Error('Connect GitHub in Settings before sharing')
  const repo = await hubRepo()
  if (!hubRepoReady(repo)) throw new Error('Set the GitHub owner in the hub repository setting')
  const preview = await previewShare(kind, id)
  const parsed = parseHubRepo(repo)!
  const me = await githubJson<{ login: string }>('/user', token)
  const upstream = await githubJson<{ permissions?: { push?: boolean }; default_branch?: string }>(`/repos/${parsed.owner}/${parsed.repo}`, token)
  let headOwner = parsed.owner
  let headRepo = parsed.repo
  if (!upstream.permissions?.push) {
    const fork = await githubJson<{ full_name: string }>(`/repos/${parsed.owner}/${parsed.repo}/forks`, token, { method: 'POST' })
    const [owner, name] = fork.full_name.split('/')
    headOwner = owner || me.login
    headRepo = name || parsed.repo
    await new Promise((resolve) => setTimeout(resolve, 1500))
  }
  const base = upstream.default_branch || 'main'
  const baseRef = await githubJson<{ object: { sha: string } }>(`/repos/${headOwner}/${headRepo}/git/ref/heads/${base}`, token)
  const branch = `rosa-share-${kind}-${Date.now()}`
  await githubJson(`/repos/${headOwner}/${headRepo}/git/refs`, token, {
    method: 'POST',
    body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: baseRef.object.sha })
  })
  await githubJson(`/repos/${headOwner}/${headRepo}/contents/${preview.path}`, token, {
    method: 'PUT',
    body: JSON.stringify({
      message: `Add community ${kind} ${preview.title}`,
      content: Buffer.from(preview.content, 'utf8').toString('base64'),
      branch
    })
  })
  const indexPath = 'community/index.json'
  let indexSha: string | undefined
  let indexText = JSON.stringify({ version: 1, items: [] }, null, 2)
  const existing = await github(`/repos/${headOwner}/${headRepo}/contents/${indexPath}?ref=${branch}`, token)
  if (existing.ok) {
    const file = (await existing.json()) as { sha: string; content: string }
    indexSha = file.sha
    indexText = Buffer.from(file.content, 'base64').toString('utf8')
  }
  const index = parseHubIndex(indexText)
  const slug = preview.path.split('/')[2] || preview.id
  if (!index.items.some((item) => item.id === slug && item.kind === kind)) {
    index.items.push({
      id: slug,
      kind,
      name: preview.title,
      description: preview.title,
      path: preview.path.replace(/^community\//, ''),
      author: me.login,
      version: '1.0.0',
      tags: ['shared']
    })
  }
  await githubJson(`/repos/${headOwner}/${headRepo}/contents/${indexPath}`, token, {
    method: 'PUT',
    body: JSON.stringify({
      message: `Index community ${kind} ${preview.title}`,
      content: Buffer.from(`${JSON.stringify(index, null, 2)}\n`, 'utf8').toString('base64'),
      branch,
      sha: indexSha
    })
  })
  const pull = await githubJson<{ html_url: string }>(`/repos/${parsed.owner}/${parsed.repo}/pulls`, token, {
    method: 'POST',
    body: JSON.stringify({
      title: `Community ${kind}: ${preview.title}`,
      head: headOwner === parsed.owner ? branch : `${headOwner}:${branch}`,
      base,
      body: 'Shared from Rosa AI after the author reviewed the scrubbed content.'
    })
  })
  log('main', 'info', `Opened a community pull request for a ${kind}`)
  return { url: pull.html_url }
}

export async function consentCommunityTool(id: string): Promise<void> {
  const list = await loadCustomTools()
  const tool = list.find((entry) => entry.id === id || entry.name === id)
  if (!tool) throw new Error('Tool not found')
  if (!communityToolNeedsConsent(tool) && tool.consented) return
  tool.consented = true
  tool.updatedAt = Date.now()
  await saveCustomTools(list)
}

export async function communityToolSource(id: string): Promise<string> {
  const tool = (await loadCustomTools()).find((entry) => entry.id === id || entry.name === id)
  return tool?.source ?? ''
}

export async function readInstalledSource(skillId: string): Promise<string> {
  const parts = skillId.split('/').filter(Boolean)
  try {
    return (await fs.readFile(path.join(dataDir(), 'skills', ...parts, 'SOURCE.txt'), 'utf8')).trim()
  } catch {
    return ''
  }
}
