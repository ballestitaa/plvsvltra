<div align="center">

# ✦ PlvsVltra ✦

**Orquestador local de `claude` y `agy` con router inteligente y memoria compartida por proyecto.**

![Node](https://img.shields.io/badge/Node-%E2%89%A5%2020.11-339933?logo=node.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React-Vite-61DAFB?logo=react&logoColor=black)
![Tauri](https://img.shields.io/badge/Tauri-2-24C8DB?logo=tauri&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-local-003B57?logo=sqlite&logoColor=white)
![Local](https://img.shields.io/badge/100%25-local-8b5cf6)
[![CI](https://github.com/ballestitaa/plvsvltra/actions/workflows/ci.yml/badge.svg)](https://github.com/ballestitaa/plvsvltra/actions/workflows/ci.yml)
![License](https://img.shields.io/badge/license-MIT-green)

</div>

---

## ✨ Qué hace

| | |
|---|---|
| 🧭 **Router** | Elige entre Claude y Gemini (vía `agy`) según el prompt. Usa Ollama en local; si no responde, cae a un agente de fallback. |
| 🪐 **Memoria compartida** | Cada proyecto guarda su estado en `.plvsvltra/SUMMARY.md` y `state.json`, para que los agentes retomen el hilo. |
| ⚡ **Streaming real** | La salida de los CLI llega a la interfaz por SSE, con el mismo parser para ambos motores. |
| 🔐 **Sin credenciales** | Nunca lee ni guarda tokens, cookies o sesiones de los CLI. |
| 🖥️ **Escritorio** | Empaquetado con Tauri 2: doble clic y ventana propia. |
| 🎨 **Interfaz** | React + Tailwind, fondos ASCII animados y temas. |

## 🏗️ Arquitectura

```mermaid
flowchart LR
    U([👤 Usuario]) --> UI[🎨 web/<br/>React + Vite]
    UI -- HTTP + SSE --> API[⚙️ server/<br/>Fastify · 127.0.0.1:4317]
    API --> R{🧭 RouterService}
    R -- consulta --> OL[(🦙 Ollama<br/>qwen3:4b)]
    R -- Claude --> CL[[claude CLI]]
    R -- Gemini / fallback --> AG[[agy CLI]]
    API --> CTX[🪐 ContextBridge]
    CTX --> MEM[(.plvsvltra/<br/>SUMMARY.md · state.json)]
    API --> DB[(🗄️ db/<br/>SQLite)]
    DESK[🖥️ Tauri] -. sidecar .-> API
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
├── server/        API Fastify: runners, router, contexto, SSE
├── web/           Interfaz React + Tailwind + fondos ASCII
├── src-tauri/     Shell de escritorio (Rust + Tauri 2)
├── desktop-stub/  Página de arranque para el empaquetado
└── scripts/       Preparación del sidecar para Tauri
```

## 🚀 Puesta en marcha

### Requisitos

- **Node.js** 20.11 o superior.
- **`claude`** y **`agy`** en el `PATH`, con la sesión iniciada en cada uno.
- *Opcional:* **Ollama** con `qwen3:4b` para el router. Sin Ollama, el modo Auto usa el agente de fallback (por defecto `agy`).
- *Opcional:* **git**, para el aislamiento por `git worktree`.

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

## 🛡️ Seguridad

- ✅ No lee ni guarda credenciales, tokens ni archivos de sesión de los CLI.
- ✅ Solo ejecuta los binarios del `PATH`, como subprocesos, y solo cuando pulsas enviar.
- ✅ Los argumentos van en array, nunca concatenados en una cadena de shell.
- ✅ Sin bypass de permisos: en modo no interactivo, las herramientas que piden permiso se deniegan.
- ✅ La API solo escucha en `127.0.0.1`.

## 🧪 Pruebas

```powershell
npm run test:db
npm run test -w @plvsvltra/server
npm run typecheck
```

## 📄 Documentación

- [`PROPUESTA.md`](PROPUESTA.md): propuesta original y decisiones de diseño.
- [`FRONTEND_HANDOFF.md`](FRONTEND_HANDOFF.md): contrato técnico entre `web/` y `server/`.
- [`DESKTOP.md`](DESKTOP.md): notas del empaquetado de escritorio.

## 🤝 Contribuir

Lee [`CONTRIBUTING.md`](CONTRIBUTING.md). Issues y PRs bienvenidos.

## 🙏 Créditos y licencia

- Código bajo licencia [MIT](LICENSE).
- Los fondos ASCII de `web/src/lib/ascii/` usan código de [bas3line](https://github.com/bas3line), también MIT (ver su [licencia](web/src/lib/ascii/LICENSE)).
