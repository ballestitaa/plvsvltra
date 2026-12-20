<div align="center">

# plvsvltra

### no more reexplaining. one local orchestrator for claude code and gemini.

**no api keys. it runs the official `claude` and `agy` clis with the
subscriptions you already pay for** — a router picks the engine per prompt,
and both share the same per-project memory, so neither loses the thread
when you switch.

[⬇ download the latest release](https://github.com/ballestitaa/plvsvltra/releases/latest) ·
[getting started](#-getting-started) · [security](#️-security)   

https://github.com/user-attachments/assets/3f0b4ee8-6598-4957-a0f0-1f51b2fa6eb0

![Node](https://img.shields.io/badge/Node-%E2%89%A5%2020.11-339933?logo=node.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React-Vite-61DAFB?logo=react&logoColor=black)
![Tauri](https://img.shields.io/badge/Tauri-2-24C8DB?logo=tauri&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-local-003B57?logo=sqlite&logoColor=white)
![Local](https://img.shields.io/badge/100%25-local-8b5cf6)
[![CI](https://github.com/ballestitaa/plvsvltra/actions/workflows/ci.yml/badge.svg)](https://github.com/ballestitaa/plvsvltra/actions/workflows/ci.yml)
![License](https://img.shields.io/badge/license-MIT-green)

[What it does](#-what-it-does) · [Architecture](#%EF%B8%8F-architecture) · [Getting started](#-getting-started) · [Security](#%EF%B8%8F-security) · [Docs](#-documentation)

🇪🇸 [Versión en español](README.es.md)

</div>

---

## ✨ What it does

| | |
|---|---|
| 🧭 **Router** | Picks Claude or Gemini per prompt. The classifier can be **Haiku** (via `claude`) or **Ollama** locally. If it fails, it falls back to a backup agent. |
| 🪐 **Shared memory** | Each project keeps its state in `.plvsvltra/SUMMARY.md` and `state.json`, plus a global memory for all projects. Claude and Gemini read it on every turn. |
| ⚡ **Real streaming** | CLI output reaches the UI over SSE, with the same parser for both engines. |
| 📎 **Files in chat** | Links to project files open the real file in your system app. Executables are blocked. |
| 📊 **Live quota** | Queries each CLI's `/usage` and shows what you have left, plus per-turn cost if you enable it. |
| 🌐 **Language** | English by default, Spanish one click away in the first-run wizard or Settings. |
| 🖥️ **Desktop** | Packaged with Tauri 2: double-click and get its own window. |
| 🎨 **Interface** | React + Tailwind, zoom tuned for 1080p, themes and animated ASCII backgrounds. |

## 🏗️ Architecture

```mermaid
flowchart LR
    U([👤 User]) --> UI[🎨 web/<br/>React + Vite]
    UI -- HTTP + SSE --> API[⚙️ server/<br/>Fastify · 127.0.0.1:4317]
    API --> R{🧭 RouterService}
    R -- classifies --> HK[[🟣 Haiku<br/>claude CLI]]
    R -- classifies --> OL[(🦙 Ollama<br/>qwen3:4b)]
    R -- Claude --> CL[[claude CLI]]
    R -- Gemini / fallback --> AG[[agy CLI]]
    API --> CTX[🪐 ContextBridge]
    CTX --> MEM[(.plvsvltra/<br/>SUMMARY.md · state.json)]
    API --> DB[(🗄️ db/<br/>SQLite)]
    DESK[🖥️ Tauri] -. in-process .-> API
```

## 🧭 Request flow

```mermaid
sequenceDiagram
    autonumber
    participant U as User
    participant W as web/
    participant S as server/
    participant R as Router
    participant C as CLI (claude / agy)
    U->>W: Types a prompt and hits send
    W->>S: POST /api/... (new turn)
    S->>R: Which engine fits?
    R-->>S: engine + model (or fallback)
    S->>C: Spawns process with array arguments
    C-->>S: stream-json
    S-->>W: SSE (normalized events)
    W-->>U: Streamed response
```

## 📦 Structure

```
plvsvltra/
├── db/            SQLite schema and shared types       (better-sqlite3)
├── server/        Fastify API: runners, router, context, memory, SSE
├── web/           React + Tailwind UI + ASCII backgrounds + i18n (en / es)
├── src-tauri/     Desktop shell (Rust + Tauri 2)
├── desktop-stub/  Boot page for packaging
└── scripts/       Web preparation for Tauri
```

## 🚀 Getting started

### Requirements

- 🟢 **Node.js** 20.11 or newer.
- 🟣 **`claude`** and 🔵 **`agy`** on your `PATH`, signed in to each.
- ⚪ *Optional:* **Ollama** with `qwen3:4b` for the local router. Without Ollama, Auto mode uses the fallback agent (default `agy`).
- ⚪ *Optional:* **git**, for `git worktree` isolation.

### Development

```powershell
npm install
npm run dev
```

Open <http://127.0.0.1:5173>. The API listens only on `127.0.0.1:4317`.

### Desktop

```powershell
npm run desktop:exe
```

Builds the executable with Tauri, no installer.

### Settings worth a look

| Setting | What it does |
|---|---|
| 🌐 **Language** | English or Spanish. Applied on save. |
| 🔍 **Zoom** | Interface scale. 133 % by default. |
| 🧭 **Router** | Classifier: Haiku or Ollama, and the backup agent. |
| 💰 **Cost per turn** | Shows it in the trace. Off by default. |
| 🔵 **Antigravity** | Mode (`--mode`) and default Gemini model. |

## 🛡️ Security

- ✅ Never reads or stores the CLIs' credentials, tokens or session files.
- ✅ Only runs binaries from your `PATH`, as subprocesses, and only when you press send.
- ✅ Arguments go in arrays, never concatenated into a shell string.
- ✅ By default tools that ask for permission show an approve/deny card. The opt-in `auto` policy (Settings) skips every prompt (`--dangerously-skip-permissions`), so only enable it on projects you trust.
- ✅ The API only listens on `127.0.0.1`, rejects foreign hosts and origins, and in the desktop app also requires a per-launch token that only the app window receives.
- ✅ Opening files from chat only works inside the project folder. Only documents and media (md, pdf, images, csv, docx…) open in their app; scripts, executables, shortcuts and html/svg are just revealed in the folder.

## 🧪 Tests

```powershell
npm run test:db
npm run test -w @plvsvltra/server
npm run test:web
npm run typecheck
```

## 📄 Documentation

- 📘 [`PROPUESTA.md`](PROPUESTA.md): original proposal and design decisions (Spanish).
- 🔌 [`FRONTEND_HANDOFF.md`](FRONTEND_HANDOFF.md): technical contract between `web/` and `server/`.
- 🖥️ [`DESKTOP.md`](DESKTOP.md): desktop packaging notes.
- 🤖 [`INSTALACION-AGENTE.md`](INSTALACION-AGENTE.md): install guide written for agents (Spanish).

## 🤝 Contributing

Read [`CONTRIBUTING.md`](CONTRIBUTING.md). Issues and PRs welcome. ✨

## 🙏 Credits and license

- 📜 Code under the [MIT](LICENSE) license.
- 🎞️ The ASCII backgrounds in `web/src/lib/ascii/` use code from [bas3line](https://github.com/bas3line), also MIT (see its [license](web/src/lib/ascii/LICENSE)).
