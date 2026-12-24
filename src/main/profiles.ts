/** Profiles + persona (soul.md) management. */
import { randomUUID } from 'node:crypto'
import type { Profile } from '../shared/types'
import { DEFAULT_SOUL } from '../shared/types'
import {
  deleteProfileFiles,
  listProfileIds,
  loadActiveProfileId,
  loadProfile,
  loadSoulFile,
  saveActiveProfileId,
  saveProfile
} from './store'

async function loadAll(): Promise<Profile[]> {
  const ids = await listProfileIds()
  const out: Profile[] = []
  for (const id of ids) {
    const p = await loadProfile(id)
    if (p) out.push(p)
  }
  return out.sort((a, b) => a.createdAt - b.createdAt)
}

export async function listProfiles(): Promise<Profile[]> {
  return loadAll()
}

export async function createProfile(name: string): Promise<Profile> {
  const profile: Profile = { id: randomUUID(), name, createdAt: Date.now(), soul: DEFAULT_SOUL }
  await saveProfile(profile)
  return profile
}

export async function renameProfile(id: string, name: string): Promise<Profile> {
  const p = await loadProfile(id)
  if (!p) throw new Error(`Profile "${id}" not found`)
  const trimmed = name.trim()
  if (!trimmed) throw new Error('Profile name cannot be empty')
  p.name = trimmed
  await saveProfile(p)
  return p
}

export async function removeProfile(id: string): Promise<void> {
  const ids = await listProfileIds()
  if (ids.length <= 1) throw new Error('Cannot remove the last profile')
  await deleteProfileFiles(id)
  const active = await loadActiveProfileId()
  if (active === id) {
    const remaining = await listProfileIds()
    if (remaining.length > 0) await saveActiveProfileId(remaining[0])
  }
}

export async function setActiveProfile(id: string): Promise<Profile> {
  const p = await loadProfile(id)
  if (!p) throw new Error(`Profile "${id}" not found`)
  await saveActiveProfileId(id)
  return p
}

export async function getActiveProfile(): Promise<Profile> {
  const ids = await listProfileIds()
  if (ids.length === 0) {
    // Should not happen (initStore seeds one), but stay safe.
    return createProfile('Default')
  }
  const activeId = await loadActiveProfileId()
  const p = activeId ? await loadProfile(activeId) : null
  if (p) return p
  const first = await loadProfile(ids[0])
  if (first) return first
  return createProfile('Default')
}

export async function getSoul(id: string): Promise<string> {
  const md = await loadSoulFile(id)
  if (md !== null) return md
  const p = await loadProfile(id)
  return p?.soul ?? DEFAULT_SOUL
}

export async function saveSoul(id: string, soul: string): Promise<void> {
  const p = await loadProfile(id)
  if (!p) throw new Error(`Profile "${id}" not found`)
  p.soul = soul
  await saveProfile(p)
}

export async function resetSoul(id: string): Promise<void> {
  await saveSoul(id, DEFAULT_SOUL)
}