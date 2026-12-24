#!/usr/bin/env node
/** Validate community/index.json and the files it points at. */
import { readFileSync, existsSync } from 'node:fs'
import * as path from 'node:path'

const root = path.join(process.cwd(), 'community')
const index = JSON.parse(readFileSync(path.join(root, 'index.json'), 'utf8'))
if (index.version !== 1 || !Array.isArray(index.items)) {
  console.error('community/index.json must have version 1 and an items array')
  process.exit(1)
}

const id = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const seen = new Set()
const banned = [
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{20,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
  /\b[A-Za-z]:\\Users\\/i,
  /\/home\/[^/\s]+/,
  /\b(?:\d{1,3}\.){3}\d{1,3}\b/,
  /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i
]

for (const item of index.items) {
  if (!id.test(item.id)) fail(`bad id ${item.id}`)
  if (item.kind !== 'skill' && item.kind !== 'tool') fail(`bad kind for ${item.id}`)
  if (!item.name || !item.description || !item.path || !item.author || !item.version) fail(`missing fields for ${item.id}`)
  if (item.path.includes('..') || item.path.includes('\\')) fail(`unsafe path for ${item.id}`)
  const key = `${item.kind}:${item.id}`
  if (seen.has(key)) fail(`duplicate ${key}`)
  seen.add(key)
  const file = path.join(root, item.path)
  if (!existsSync(file)) fail(`missing ${item.path}`)
  const text = readFileSync(file, 'utf8')
  for (const pattern of banned) {
    if (pattern.test(text)) fail(`${item.path} contains private or secret-looking text`)
  }
  if (item.kind === 'skill' && !text.includes('---')) fail(`${item.path} needs SKILL.md frontmatter`)
  if (item.kind === 'tool') {
    const tool = JSON.parse(text)
    if (!tool.name || !tool.template || (tool.kind !== 'shell' && tool.kind !== 'fetch')) fail(`${item.path} is not a valid tool`)
  }
}

console.log(`community hub ok: ${index.items.length} items`)

function fail(message) {
  console.error(message)
  process.exit(1)
}
