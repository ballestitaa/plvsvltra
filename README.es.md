<div align="center">

# plvsvltra

### deja de reexplicar. un orquestador local para claude code y gemini.

**sin api keys. ejecuta los clis oficiales `claude` y `agy` con las
suscripciones que ya pagas** — un router elige el motor por prompt y
ambos comparten la misma memoria por proyecto, así ninguno pierde el
hilo cuando cambias.

[⬇ descarga la última release](https://github.com/ballestitaa/plvsvltra/releases/latest)

https://github.com/user-attachments/assets/3f0b4ee8-6598-4957-a0f0-1f51b2fa6eb0

![Node](https://img.shields.io/badge/Node-%E2%89%A5%2020.11-339933?logo=node.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React-Vite-61DAFB?logo=react&logoColor=black)
![Tauri](https://img.shields.io/badge/Tauri-2-24C8DB?logo=tauri&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-local-003B57?logo=sqlite&logoColor=white)
![Local](https://img.shields.io/badge/100%25-local-8b5cf6)
[![CI](https://github.com/ballestitaa/plvsvltra/actions/workflows/ci.yml/badge.svg)](https://github.com/ballestitaa/plvsvltra/actions/workflows/ci.yml)
![License](https://img.shields.io/badge/license-MIT-green)

[Qué hace](#-qué-hace) · [Arquitectura](#%EF%B8%8F-arquitectura) · [Puesta en marcha](#-puesta-en-marcha) · [Seguridad](#%EF%B8%8F-seguridad) · [Docs](#-documentación)

🇬🇧 [English version](README.md)

</div>

---

## ✨ Qué hace

| | |
|---|---|
| 🧭 **Router** | Elige entre Claude y Gemini según el prompt. El clasificador puede ser **Haiku** (vía `claude`) o **Ollama** en local. Si falla, cae al agente de fallback. |
| 🪐 **Memoria compartida** | Cada proyecto guarda su estado en `.plvsvltra/SUMMARY.md` y `state.json`, y una memoria global para todos. Claude y Gemini la leen en cada turno. |
| ⚡ **Streaming real** | La salida de los CLI llega a la interfaz por SSE, con el mismo parser para ambos motores. |
| 📎 **Archivos en el chat** | Los enlaces a archivos del proyecto abren el archivo real con la app del sistema. Los ejecutables están bloqueados. |
| 📊 **Cuota en vivo** | Consulta `/usage` de cada CLI y muestra cuánto te queda, con el coste por turno si lo activas. |
| 🌐 **Idioma** | Inglés por defecto, con español a un clic en el asistente inicial o en Ajustes. |
| 🖥️ **Escritorio** | Empaquetado con Tauri 2: doble clic y ventana propia. |
| 🎨 **Interfaz** | React + Tailwind, zoom pensado para 1080p, temas y fondos ASCII animados. |

## 🏗️ Arquitectura

```mermaid
flowchart LR
    U([👤 Usuario]) --> UI[🎨 web/<br/>React + Vite]
    UI -- HTTP + SSE --> API[⚙️ server/<br/>Fastify · 127.0.0.1:4317]
    API --> R{🧭 RouterService}
    R -- clasifica --> HK[[🟣 Haiku<br/>claude CLI]]
    R -- clasifica --> OL[(🦙 Ollama<br/>qwen3:4b)]
    R -- Claude --> CL[[claude CLI]]
    R -- Gemini / fallback --> AG[[agy CLI]]
    API --> CTX[🪐 ContextBridge]
    CTX --> MEM[(.plvsvltra/<br/>SUMMARY.md · state.json)]
    API --> DB[(🗄️ db/<br/>SQLite)]
    DESK[🖥️ Tauri] -. in-process .-> API
```

## 🧭 Flujo de una petición

```mermaid
sequenceDiagram
    autonumber
    participant U as Usuario
    participant W as web/
    participant S as server/
    participant R as Router
    participant C as CLI (claude / agy)
    U->>W: Escribe prompt y pulsa enviar
    W->>S: POST /api/... (nuevo turno)
    S->>R: ¿Qué motor encaja?
    R-->>S: motor + modelo (o fallback)
    S->>C: Lanza proceso con argumentos en array
    C-->>S: stream-json
    S-->>W: SSE (eventos normalizados)
    W-->>U: Respuesta en streaming
```

## 📦 Estructura

```
plvsvltra/
├── db/            Esquema SQLite y tipos compartidos   (better-sqlite3)
├── server/        API Fastify: runners, router, contexto, memoria, SSE
├── web/           Interfaz React + Tailwind + fondos ASCII + i18n (es / en)
├── src-tauri/     Shell de escritorio (Rust + Tauri 2)
├── desktop-stub/  Página de arranque para el empaquetado
└── scripts/       Preparación de la web para Tauri
```

## 🚀 Puesta en marcha

### Requisitos

- 🟢 **Node.js** 20.11 o superior.
- 🟣 **`claude`** y 🔵 **`agy`** en el `PATH`, con la sesión iniciada en cada uno.
- ⚪ *Opcional:* **Ollama** con `qwen3:4b` para el router local. Sin Ollama, el modo Auto usa el agente de fallback (por defecto `agy`).
- ⚪ *Opcional:* **git**, para el aislamiento por `git worktree`.

### Desarrollo

```powershell
npm install
npm run dev
```

Abre <http://127.0.0.1:5173>. La API escucha solo en `127.0.0.1:4317`.

### Escritorio

```powershell
npm run desktop:exe
```

Genera el ejecutable con Tauri, sin instalador.

### Ajustes que conviene mirar

| Ajuste | Para qué |
|---|---|
| 🌐 **Idioma** | Inglés o español. Se aplica al guardar. |
| 🔍 **Zoom** | Escala de la interfaz. 133 % por defecto. |
| 🧭 **Router** | Clasificador: Haiku u Ollama, y agente de respaldo. |
| 💰 **Coste por turno** | Lo muestra en la traza. Desactivado por defecto. |
| 🔵 **Antigravity** | Modo (`--mode`) y modelo por defecto de Gemini. |

## 🛡️ Seguridad

- ✅ No lee ni guarda credenciales, tokens ni archivos de sesión de los CLI.
- ✅ Solo ejecuta los binarios del `PATH`, como subprocesos, y solo cuando pulsas enviar.
- ✅ Los argumentos van en array, nunca concatenados en una cadena de shell.
- ✅ Por defecto, las herramientas que piden permiso muestran una tarjeta para aprobar o denegar. La política opcional `auto` (Ajustes) se salta todos los avisos (`--dangerously-skip-permissions`): actívala solo en proyectos de confianza.
- ✅ La API solo escucha en `127.0.0.1`, rechaza hosts y orígenes ajenos y, en la app de escritorio, exige además un token por arranque que solo recibe la ventana de la app.
- ✅ Abrir archivos desde el chat solo sirve dentro de la carpeta del proyecto. Solo documentos y medios (md, pdf, imágenes, csv, docx…) se abren con su app; scripts, ejecutables, accesos directos y html/svg solo se muestran en la carpeta.

## 🧪 Pruebas

```powershell
npm run test:db
npm run test -w @plvsvltra/server
npm run test:web
npm run typecheck
```

## 📄 Documentación

- 📘 [`PROPUESTA.md`](PROPUESTA.md): propuesta original y decisiones de diseño.
- 🔌 [`FRONTEND_HANDOFF.md`](FRONTEND_HANDOFF.md): contrato técnico entre `web/` y `server/`.
- 🖥️ [`DESKTOP.md`](DESKTOP.md): notas del empaquetado de escritorio.
- 🤖 [`INSTALACION-AGENTE.md`](INSTALACION-AGENTE.md): guía de instalación pensada para agentes.

## 🤝 Contribuir

Lee [`CONTRIBUTING.md`](CONTRIBUTING.md). Issues y PRs bienvenidos. ✨

## 🙏 Créditos y licencia

- 📜 Código bajo licencia [MIT](LICENSE).
- 🎞️ Los fondos ASCII de `web/src/lib/ascii/` usan código de [bas3line](https://github.com/bas3line), también MIT (ver su [licencia](web/src/lib/ascii/LICENSE)).

