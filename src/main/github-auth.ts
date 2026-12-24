/** GitHub token lives in data/github.json and is never written to logs. */
import { promises as fs } from 'node:fs'
import * as path from 'node:path'
import { dataDir } from './paths'

export interface GithubStatus {
  connected: boolean
  login: string
}

interface GithubFile {
  token: string
  login: string
}

function tokenFile(): string {
  return path.join(dataDir(), 'github.json')
}

async function readTokenFile(): Promise<GithubFile | null> {
  try {
    const raw = JSON.parse(await fs.readFile(tokenFile(), 'utf8')) as Partial<GithubFile>
    if (typeof raw.token !== 'string' || !raw.token.trim()) return null
    return { token: raw.token.trim(), login: typeof raw.login === 'string' ? raw.login : '' }
  } catch {
    return null
  }
}

export async function githubStatus(): Promise<GithubStatus> {
  const saved = await readTokenFile()
  return { connected: Boolean(saved), login: saved?.login ?? '' }
}

export async function readGithubToken(): Promise<string> {
  return (await readTokenFile())?.token ?? ''
}

export async function saveGithubToken(token: string): Promise<GithubStatus> {
  const trimmed = token.trim()
  if (!trimmed) throw new Error('GitHub token is empty')
  const login = await lookupLogin(trimmed)
  await fs.mkdir(dataDir(), { recursive: true })
  await fs.writeFile(tokenFile(), JSON.stringify({ token: trimmed, login }, null, 2), { encoding: 'utf8', mode: 0o600 })
  return { connected: true, login }
}

export async function clearGithubToken(): Promise<GithubStatus> {
  await fs.rm(tokenFile(), { force: true })
  return { connected: false, login: '' }
}

async function lookupLogin(token: string): Promise<string> {
  const res = await fetch('https://api.github.com/user', {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'User-Agent': 'Rosa-AI'
    }
  })
  if (!res.ok) throw new Error('GitHub rejected this token')
  const body = (await res.json()) as { login?: string }
  return body.login ?? ''
}
