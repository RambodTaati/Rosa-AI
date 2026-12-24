/** Skills shipped with Rosa. Written once into the skills folder; edits stick. */
export interface SeedSkill {
  category: string
  slug: string
  name: string
  description: string
  tags: string[]
  body: string
}

export const SEED_SKILLS: SeedSkill[] = [
  {
    category: 'bundled',
    slug: 'summarize',
    name: 'Summarize',
    description: 'Summarize text, articles or meetings into a short brief',
    tags: ['writing'],
    body: `Lead with a 2–3 sentence summary, then bullet the points that matter, in order.
Keep numbers, names, dates and decisions exact.
Match the user's language. For Persian, write natural modern Persian.
If the source was long, say what you condensed.`
  },
  {
    category: 'bundled',
    slug: 'translate',
    name: 'Translate',
    description: 'Translate while keeping tone, markdown and code intact',
    tags: ['language', 'persian'],
    body: `Translate faithfully. Keep tone and register.
Leave code, identifiers, URLs and fenced blocks untranslated.
When the target language is unclear, ask. Otherwise infer it from the request.
For Persian, prefer natural modern Persian over word-for-word English structure.
Give the translation first. Note an ambiguous term only when it changes the meaning.`
  },
  {
    category: 'bundled',
    slug: 'code-review',
    name: 'Code review',
    description: 'Review a diff or file for bugs, security and clarity',
    tags: ['code'],
    body: `Order findings by severity: correctness, security, then design, then nits.
Quote the location and give a concrete fix for each issue.
If the code is fine, say so. Do not invent problems to fill the review.
Use read_file or search_files when the user points at a path in the workspace.`
  },
  {
    category: 'bundled',
    slug: 'web-research',
    name: 'Web research',
    description: 'Read pages and write a short sourced report',
    tags: ['research'],
    body: `Use fetch_url on specific http(s) pages. Cross-check a claim that matters before stating it as fact.
Structure: summary, findings with URLs, disagreements, then how sure you are.
Prefer primary sources. Stay under about 500 words unless asked for more.
If a page fails to load, say so instead of guessing its contents.`
  },
  {
    category: 'bundled',
    slug: 'skill-author',
    name: 'Skill author',
    description: 'Turn a repeated procedure into a skill the agent can reuse',
    tags: ['learning', 'skills'],
    body: `When the user finishes a multi-step task they are likely to repeat, offer to save a skill.
A good skill has a one-line description and numbered steps, including which tools to call.
Write it with write_skill. Category "created". Slug in kebab-case.
Do not save a skill for a one-off question, and do not duplicate an existing skill — read_skill first.
After saving, tell the user the skill id.`
  },
  {
    category: 'bundled',
    slug: 'remember-user',
    name: 'Remember the user',
    description: 'Capture stable preferences and facts into memory',
    tags: ['memory', 'learning'],
    body: `Save a memory when the user states something that should still be true next week:
a preference, a convention, a name, a project fact, a correction of an earlier assumption.
Use remember with a short key like "user/timezone" or "project/repo".
Do not save secrets, passwords, or ephemeral task state.
If they correct a stored fact, remember the new one under the same key style and mention the update.`
  },
  {
    category: 'bundled',
    slug: 'find-skills',
    name: 'Find skills',
    description: 'Search installed skills before improvising a procedure',
    tags: ['skills', 'agent'],
    body: `When a task clearly matches an installed skill, call read_skill for that skill before inventing a procedure.
Do not call read_skill for unrelated requests. Prefer a skill that already matches the job. If several match, read the closest one.
If nothing installed fits, do the task with the available tools. The user can install a community skill from the skills marketplace. Do not claim a skill was installed unless it is already on disk.`
  }
]
