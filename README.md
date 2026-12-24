# Rosa AI

Rosa AI is a desktop companion for local models. The look and the local-model flow follow Strata. Persian is the default language and the layout is right-to-left. The interface can also switch to English, Arabic, Turkish, German, French, Spanish, Russian, and Chinese. Arabic uses a right-to-left layout. Persian and Arabic use Vazirmatn.

فارسی: [README.fa.md](README.fa.md)

Author: Rambod Taati (رامبد طاعتی)

WhatsApp: [+989113456578](https://wa.me/989113456578)

## Features

- Strata-style interface with a language picker and RTL for Persian and Arabic
- Local models through Strata or llama.cpp
- Qwen4 install from the model catalog
- Agent loop with no step cap. A failed step is retried another way until the result is verified or the user presses Stop
- Resume unfinished work after a restart
- Self-learning skills, tools, and memory
- Peer sync between Rosas on a LAN
- Workspaces
- Message queue while a reply is running
- Community skills and tools marketplace on GitHub

## Languages

Persian (`fa`) is the default. Settings and first run can switch to English (`en`), Arabic (`ar`), Turkish (`tr`), German (`de`), French (`fr`), Spanish (`es`), Russian (`ru`), or Chinese (`zh`). Agent replies follow the selected language.

## Screenshots

- [Persian chat](docs/screenshots/chat-fa.png)
- [Skill marketplace](docs/screenshots/marketplace.png)
- [Models](docs/screenshots/models.png)

These paths are placeholders until the GitHub repository has screenshots.

## One-line install

Windows, no administrator rights:

```powershell
irm https://raw.githubusercontent.com/RambodTaati/Rosa-AI/main/install.ps1 | iex
```

Linux:

```bash
curl -fsSL https://raw.githubusercontent.com/RambodTaati/Rosa-AI/main/install.sh | bash
```

The installer downloads the latest GitHub Release, checks SHA-256, backs up data on upgrade, and creates shortcuts. The Windows default is `%LOCALAPPDATA%\Rosa AI`, or a folder the user chooses. The Linux default is `~/.local/share/rosa-ai`, and `~/rosa` works through `ROSA_INSTALL_ROOT`.

Everything Rosa writes stays inside the install folder: `data`, `engine`, and `models`.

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

`community/` holds community skills and tools. The format is in `community/FORMAT.md` and the schema is in `community/schema.json`. In the app, the skill marketplace reads the configured GitHub repository. The default is `RambodTaati/Rosa-AI`.

When Rosa learns a skill or creates a tool, it shows “Share on GitHub?”. Nothing is uploaded without the user’s click. Before sharing, Rosa shows the exact text and scrubs secrets, paths, IP addresses, emails, and phone numbers. A community tool does not run until the user reviews it and consents.

GitHub connection uses a fine-grained personal access token. The token stays in `data/` and is never written to logs.
