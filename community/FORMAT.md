# Community format

The hub lives in `community/`.

- `index.json` lists every published skill and tool. Version must be `1`.
- A skill is `skills/<id>/SKILL.md` with YAML frontmatter: `name`, `description`, `version`, `author`, and optional `tags`.
- A tool is `tools/<id>/tool.json` with `name`, `description`, `kind` (`shell` or `fetch`), `template`, and `parameters`.
- `id` is lowercase kebab-case.
- `path` is relative to `community/` and must stay inside `skills/` or `tools/`.

Validate locally:

```bash
node scripts/validate-community.mjs
```

Do not publish secrets, personal paths, IP addresses, emails, or phone numbers. Rosa scrubs those before a share, and the author still has to confirm the exact text.
