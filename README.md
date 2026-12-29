<p align="center">
  <img src="docs/assets/banner.png" alt="Rosa AI · رُزا — Local, private, open-source AI desktop assistant" width="100%" />
</p>

<p align="center">
  <a href="https://github.com/RambodTaati/Rosa-AI/releases/latest"><img src="https://img.shields.io/github/v/release/RambodTaati/Rosa-AI?style=flat-square&color=10b981" alt="Latest release" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-0c8a60?style=flat-square" alt="License: MIT" /></a>
  <img src="https://img.shields.io/badge/platform-Windows%20%7C%20Linux-2f384c?style=flat-square" alt="Platform: Windows | Linux" />
  <a href="https://github.com/RambodTaati/Rosa-AI/stargazers"><img src="https://img.shields.io/github/stars/RambodTaati/Rosa-AI?style=flat-square&color=10b981" alt="GitHub stars" /></a>
  <a href="https://github.com/RambodTaati/Rosa-AI/releases"><img src="https://img.shields.io/github/downloads/RambodTaati/Rosa-AI/total?style=flat-square&color=0c8a60" alt="Total downloads" /></a>
</p>

<p align="center">
  <a href="README.md">English</a> ·
  <a href="README.fa.md">فارسی</a> ·
  <a href="README.ar.md">العربية</a> ·
  <a href="README.tr.md">Türkçe</a> ·
  <a href="README.de.md">Deutsch</a> ·
  <a href="README.fr.md">Français</a> ·
  <a href="README.es.md">Español</a> ·
  <a href="README.ru.md">Русский</a> ·
  <a href="README.zh.md">中文</a>
</p>

Rosa AI is a desktop companion for local models. The look and the local-model flow follow Strata. Persian is the default language and the layout is right-to-left. The interface can also switch to English, Arabic, Turkish, German, French, Spanish, Russian, and Chinese. Arabic uses a right-to-left layout. Persian and Arabic use Vazirmatn.

Everything Rosa writes stays inside the install folder: `data`, `engine`, and `models`.

## Screenshots

<table>
  <tr>
    <td width="33%"><img src="docs/screenshots/chat-fa.png" alt="Persian chat in Rosa AI" /></td>
    <td width="33%"><img src="docs/screenshots/marketplace.png" alt="Skill marketplace in Rosa AI" /></td>
    <td width="33%"><img src="docs/screenshots/models.png" alt="Model catalog in Rosa AI" /></td>
  </tr>
  <tr>
    <td align="center">Persian chat</td>
    <td align="center">Skill marketplace</td>
    <td align="center">Models</td>
  </tr>
</table>

## Features

| Area | What Rosa does |
| --- | --- |
| Interface | Strata-style layout, language picker, and RTL for Persian and Arabic |
| Local models | Run models through Strata or the bundled llama.cpp engine |
| Catalog | Install models from the catalog, including Qwen4 |
| Agent | Agent loop with no step cap. A failed step is retried another way until the result is verified or you press Stop |
| Resume | Unfinished work can continue after a restart |
| Learning | Skills, tools, and memory that Rosa can learn from chats |
| Peer sync | Pair Rosas on a LAN and sync skills, tools, and memory. Chats are not exchanged |
| Workspaces | Group chats and optionally link a project folder |
| Queue | Queue the next message while a reply is running |
| Marketplace | Browse community skills and tools from the configured GitHub repository |
| Serving | Optional local OpenAI- and Anthropic-compatible API for other tools |

## Languages

Persian (`fa`) is the default. Settings and first run can switch to English (`en`), Arabic (`ar`), Turkish (`tr`), German (`de`), French (`fr`), Spanish (`es`), Russian (`ru`), or Chinese (`zh`). Agent replies follow the selected language.

## Quick start

<table width="100%">
  <tr>
    <th width="50%">Windows</th>
    <th width="50%">Linux</th>
  </tr>
  <tr>
    <td width="50%">
      <p>No administrator rights:</p>
      <pre style="white-space:pre-wrap;overflow-wrap:anywhere"><code>irm https://raw.githubusercontent.com/RambodTaati/Rosa-AI/main/install.ps1 | iex</code></pre>
      <p>Default folder: <code>%LOCALAPPDATA%\Rosa AI</code>, or a folder you choose.</p>
    </td>
    <td width="50%">
      <pre style="white-space:pre-wrap;overflow-wrap:anywhere"><code>curl -fsSL https://raw.githubusercontent.com/RambodTaati/Rosa-AI/main/install.sh | bash</code></pre>
      <p>Default folder: <code>~/.local/share/rosa-ai</code>. <code>~/rosa</code> works through <code>ROSA_INSTALL_ROOT</code>.</p>
    </td>
  </tr>
</table>

The installer downloads the latest GitHub Release, checks SHA-256, backs up data on upgrade, and creates shortcuts.

## Build from source

Node.js 22 or newer is required.

```bash
npm install
npm test
npm run dev
```

Windows:

```powershell
npm run dist:win
```

Outputs: `dist\win-unpacked\rosa.exe`, an NSIS setup, and a portable build.

Linux:

```bash
npm run dist:linux
```

Outputs: `dist/rosa.AppImage` and `dist/rosa.tar.gz`.

## Marketplace

`community/` holds community skills and tools. The format is in [`community/FORMAT.md`](community/FORMAT.md) and the schema is in [`community/schema.json`](community/schema.json). In the app, the skill marketplace reads the configured GitHub repository. The default is `RambodTaati/Rosa-AI`.

When Rosa learns a skill or creates a tool, it shows “Share on GitHub?”. Nothing is uploaded without the user’s click. Before sharing, Rosa shows the exact text and scrubs secrets, paths, IP addresses, emails, and phone numbers. A community tool does not run until the user reviews it and consents.

GitHub connection uses a fine-grained personal access token. The token stays in `data/` and is never written to logs.

## FAQ

**Does Rosa require a cloud account?**  
No. The default path is a local model through Strata or llama.cpp. Cloud providers are optional and stay off until you add a key.

**Where is my data stored?**  
Inside the install folder, under `data`, `engine`, and `models`. Rosa does not fall back to AppData.

**How do I verify a download?**  
The installers check SHA-256 against the release `SHA256SUMS` file. You can also compare hashes from the [latest release](https://github.com/RambodTaati/Rosa-AI/releases/latest).

**Can I use Rosa in a language other than Persian?**  
Yes. First run and Settings can switch the interface among the nine supported languages.

**Does peer sync send chats?**  
No. LAN peer sync shares skills, tools, and memory after pairing. Chats stay on the machine that created them.

**How do I contribute a skill or tool?**  
Add it under `community/` using [`community/FORMAT.md`](community/FORMAT.md), run `node scripts/validate-community.mjs`, and open a pull request. See [`CONTRIBUTING.md`](CONTRIBUTING.md).

## Roadmap

These items are planned. They are not shipped unless the current code already includes them.

- **RAG knowledge** — local document collections that Rosa can search while answering
- **Peer sync** — already available on the LAN; further pairing and reliability work remains
- **Readability** — clearer long answers, denser screens, and more consistent RTL layout

## Community

- [Contributing](CONTRIBUTING.md)
- [Code of Conduct](CODE_OF_CONDUCT.md)
- [Security](SECURITY.md)
- [Discussions](https://github.com/RambodTaati/Rosa-AI/discussions)
- [Issues](https://github.com/RambodTaati/Rosa-AI/issues)

## License

[MIT](LICENSE)
