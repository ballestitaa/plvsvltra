# FRONTEND_HANDOFF

Contrato técnico de `web/` (React 18 + Vite 6 + Tailwind 3). Rediseñar libremente la capa visual **sin romper** lo de este documento.

- UI en `http://127.0.0.1:5173`. Vite reenvía `/api/*` a `http://127.0.0.1:4317` (`web/vite.config.ts`).
- Todas las llamadas usan rutas relativas `/api/...`. Nunca URLs absolutas.
- Errores HTTP: cuerpo `{ "error": string }` con status 4xx/5xx. `web/src/api.ts` los convierte en `ApiError(status, message)`. Status `0` = servidor inaccesible.
- Timestamps: milisegundos Unix (`number`).

---

## 1. Endpoints que consume `web/` (`web/src/api.ts`)

Tipos citados (`Project`, `Thread`, `Message`, ...) están en `web/src/types.ts`.

| Método | Ruta | Body | Respuesta OK |
|---|---|---|---|
| GET | `/api/health[?refresh=1]` | – | `Health` `{claude: BinaryStatus, agy: BinaryStatus, ollama: OllamaStatus, checkedAt}` |
| GET | `/api/usage` | – | `UsageResponse` `{claude: ProviderQuota, agy: ProviderQuota, runs: Record<AgentId, AgentRunTotals>, checkedAt}` (lectura instantánea de caché SQLite + tokens acumulados en `runs`, **sin** lanzar subprocesos CLI) |
| POST | `/api/usage/refresh` | – | `UsageResponse` (ejecuta bajo demanda `/usage` en PTY contra `claude` + `agy usage --json`, persiste en SQLite y devuelve cuotas reales y tokens de `runs`) |
| GET | `/api/settings` | – | `Settings` |
| PUT | `/api/settings` | `Partial<Settings>` | `Settings` (completo). 400 si un valor no valida |
| GET | `/api/agy/models[?refresh=1]` | – | `ModelCatalog` `{ families: ModelFamily[], models: {id,name}[] }`. `ModelFamily` = `{ key, name, variants: {id, name, effort: string\|null}[] }`: las variantes de esfuerzo (low/medium/high/xhigh) de un mismo modelo vienen agrupadas, ordenadas de menor a mayor. 404 si `agy` no está en PATH, 502 si `agy models` falla |
| GET | `/api/claude/models` | – | Mismo `ModelCatalog` con los alias de Claude (`haiku`, `sonnet`, `opus`). El CLI no tiene listado, así que no es en vivo |
| GET | `/api/projects` | – | `Project[]` |
| POST | `/api/projects` | `{ path: string }` (ruta absoluta de carpeta existente) | `Project` (201 nuevo, 200 si ya existía). 400 si ruta no válida |
| DELETE | `/api/projects/:id` | – | 204 sin cuerpo. 409 si hay un turno en curso |
| GET | `/api/projects/:id/threads` | – | `Thread[]` (orden `updated_at` desc) |
| POST | `/api/projects/:id/threads` | `{ mode: "auto"\|"claude"\|"agy", isolation: "project"\|"worktree", title?: string }` | `Thread` (201). `worktree` exige repo git con ≥1 commit, si no 400 |
| DELETE | `/api/threads/:id[?removeWorktree=1[&force=1]]` | – | `{ deleted: true, keptWorktree: string\|null }`. 409 si el hilo corre, o si el worktree tiene cambios y falta `force=1` (mensaje contiene `sin confirmar`) |
| GET | `/api/threads/:id/messages` | – | `Message[]` (orden cronológico) |
| POST | `/api/threads/:id/turns` | `{ prompt: string, mode: ThreadMode, model?: string\|null }` (`model` = ID de variante elegido a mano; solo se aplica si `mode` es `claude`/`agy` y coincide con el agente; 400 si no cumple `^[A-Za-z0-9._:/-]{1,100}$`) | 202 `StartedTurn` `{ turnId, threadId, userMessage: Message, assistantMessage: Message }` |
| POST | `/api/turns/:id/cancel` | – | `{ cancelled: true }`. 404 si no hay turno activo con ese id |
| GET | `/api/turns/active` | – | `{ turnId, threadId }` o `null` |
| GET | `/api/turns/:id/events` | – | **SSE**, ver sección 2 |
| GET | `/api/projects/:id/context` | – | `{ summary: string, state: BridgeState }` (crea `.plvsvltra/` si falta) |
| PUT | `/api/projects/:id/summary` | `{ content: string }` (≤ 200 000 chars) | `{ ok: true }` |
| GET | `/api/threads/:id/git` | – | `GitSnapshot` `{ isRepo, branch, files: {status, path}[], diffStat }` |
| GET | `/api/projects/:id/git` | – | `GitSnapshot` |
| POST | `/api/system/install-ollama` (alias `/api/system/setup-ollama`) | `{ model?: string }` | **SSE** (`step`, `log`, `progress`, `done`): instala Ollama si falta, arranca servicio, descarga `model` (por defecto `qwen3:4b`) y actualiza `settings.ollamaModel`. Lo consume `OllamaInstaller` |

Reglas del servidor que la UI debe respetar:
- Ajustes del router (`PUT /api/settings`): `routerTiersClaude` / `routerTiersAgy` (claves separadas por comas, de fácil a difícil, `*` = por defecto), `routerEffort` (`low|medium|high|xhigh`), `routerNotesClaude` / `routerNotesAgy` (texto que lee el clasificador). Sustituyen a los antiguos `agyModelFlash`/`agyModelPro`. Los modelos del router no están en el código: se editan aquí y el prompt de Ollama se genera con ellos en cada consulta.
- `POST .../turns`: prompt no vacío y ≤ 20 000 chars (400). **Un solo turno activo global**: otro `POST` devuelve 409 (`Ya hay una ejecución en curso...`). Mostrar el `error` al usuario.
- `mode` enviado se guarda como modo del hilo. Un hilo nuevo sin título se renombra solo con el primer prompt.
- La UI nunca inicia ejecuciones sin acción del usuario (sin reintentos ni polling de agentes).

Existen pero **`web/` no los usa**: `GET /api/metrics`, `PATCH /api/threads/:id` (`{title?, mode?}`), `PATCH /api/projects/:id/state` (`{goal?, decisions?}`).

Campos clave de `Settings`: `onboardingCompleted` (`boolean`), `userProfile` (`fullstack|frontend|scripting|custom`), `userPriority` (`quality|speed`), `userMemory` (`string`, memoria global inyectada por `ContextBridge` junto a `SUMMARY.md`), `forceAnimations` (`boolean`, por defecto `true`; `false` activa `MotionConfig reducedMotion="user"`), `claudeDefaultModel` (`string`), `claudeIncludePartialMessages` (`boolean`), `fallbackAgent`, `ollamaUrl`, `ollamaModel`, `ollamaTimeoutMs`, `runTimeoutSec`, `claudePermissionMode`, `agyMode`, `agyModelFlash`, `agyModelPro`.

Campos clave de `Message`: `role` (`user|assistant|system`), `content`, `agent` (`claude|agy|null`), `model`, `route_source` (`router|forced|manual|fallback|null`), `route_reason`, `status` (`running|done|error|cancelled|timeout`), `error`, `created_at`, `finished_at`. Las herramientas (`tool`) **no se persisten**: solo existen en el estado en vivo.

Persistencia **solo en cliente** (`localStorage`, no hay endpoint): `plvsvltra.sidebarCollapsed` (`"1"|"0"`) y la apariencia (`lib/themes.ts`: `loadAppearance`/`saveAppearance`).

---

## 2. SSE: `GET /api/turns/:id/events`

Cada frame: `id: <n>\nevent: <type>\ndata: <JSON>\n\n`. Ids incrementales desde 1 dentro del turno. Hay `retry: 2000` y un comentario `: ping` cada 15 s. 404 si el turno no existe o caducó (10 min tras terminar).

Payloads (`data` = JSON, el campo `type` coincide con `event:`):

```ts
{ type: "routing" }                                   // clasificando
{ type: "route", agent: "claude"|"agy", modelHint: string /* clave del escalón del router, p. ej. "sonnet" o "gemini-4-neon" */,
  model: string|null, source: "router"|"forced"|"manual"|"fallback",
  reason: string, routerMs: number|null }
{ type: "start", agent, model: string|null, pid: number|null }   // subproceso lanzado
{ type: "meta", model: string }                       // modelo real que reporta el CLI
{ type: "text", text: string }                        // delta; concatenar en orden
{ type: "tool", id: string, name: string, summary: string }
{ type: "tool_result", id: string, ok: boolean, summary: string }   // id = el de "tool"
{ type: "stderr", text: string }
{ type: "usage", durationMs: number|null, costUsd: number|null }
{ type: "done", status: "done"|"error"|"cancelled"|"timeout", content: string,
  error: string|null, exitCode: number|null, signal: string|null, totalMs: number }
```

- **No existe un evento `error` aparte.** Todo fallo (binario ausente, exit ≠ 0, timeout, formato desconocido) llega como `done` con `status: "error"|"timeout"` y `error` con el motivo. `cancelled` llega como `done` con `status: "cancelled"`.
- `done` es **siempre el último** evento y se emite una sola vez, **después** de guardar en SQLite y actualizar `.plvsvltra/`. Al recibirlo, la UI recarga mensajes, hilos, contexto y git.
- `done.content` es el texto completo final (la UI lo prefiere sobre el acumulado de `text`).
- Orden típico: `routing` → `route` → `start` → (`meta`, `text`*, `tool`, `tool_result`, `stderr`)* → `usage` → `done`. Si falla antes de lanzar el agente: `routing` → [`route`] → `done`.
- Claude emite `text` en fragmentos; agy puede emitir bloques completos. Mismo formato, distinta granularidad.
- Entre mensajes separados por herramientas el servidor ya inserta `\n\n` dentro de `text`.

**Last-Event-ID / reconexión**
- El servidor reproduce los eventos con `id > Last-Event-ID` (cabecera `Last-Event-ID` o query `?lastEventId=`; por defecto 0 = todo) y sigue en vivo.
- `web/src/lib/stream.ts` usa `EventSource` nativo: ante un corte de red el navegador reconecta solo con `Last-Event-ID`. **Debe llamarse `source.close()` al recibir `done`**, o el navegador reconectaría en bucle.
- Al abrir un stream nuevo sobre un turno en curso (p. ej. tras recargar), se reproduce todo desde el id 1: el estado en vivo se reconstruye **solo con los eventos** (`applyEvent`). Por eso `GET /api/turns/active` + `GET /api/threads/:id/messages` (mensaje `assistant` con `status: "running"`) bastan para reengancharse.
- `EventSource.readyState === CLOSED` sin `done` ⇒ se marca `live.lost = true`.

**Cancelación**
- Botón Detener → `POST /api/turns/:turnId/cancel`. No se cierra el SSE a mano: se espera el `done {status:"cancelled"}`.
- El servidor mata el árbol de procesos (`taskkill /T` en Windows) y cancela también durante el routing.
- `Esc` cancela el turno activo si no hay modal abierto (atajo global en `App.tsx`).

---

## 3. Estructura de `web/src/`

```
main.tsx                    Monta <App/> en StrictMode, importa fuentes (@fontsource-variable) e index.css
index.css                   @tailwind + .btn .btn-outline .btn-primary .btn-danger .field .label, .md (Markdown), .border-beam-*, .metal-spin, .skeleton-shimmer
types.ts                    Tipos del contrato HTTP/SSE + STREAM_EVENT_TYPES
api.ts                      Cliente fetch (objeto `api`, clase ApiError). Único sitio con rutas /api
lib/stream.ts               LiveTurn, newLiveTurn, applyEvent (reducer), openTurnStream (EventSource)
lib/agents.ts               AGENT_LABEL, SOURCE_LABEL, routerStatus(health, settings), formatDuration, timeAgo
lib/themes.ts               THEME_PRESETS, PROMPT_PACKS, AppearanceState, load/save/applyAppearance, getActiveSlashCommands, parseImportedThemeJson
lib/smoothWheel.ts          useSmoothWheel: scroll suave del chat
lib/ascii/                  Motor de fondos ASCII (MIT, ascii.rest). scenes.ts carga piezas con import.meta.glob (bajo demanda). mount.ts, width.ts, types.ts, pieces/*.ts
App.tsx                     Estado global y orquestación (único componente con estado de negocio). SettingsModal y OnboardingWizard con React.lazy
components/Sidebar.tsx      Barra lateral (expandida 250px / contraída 60px). Exporta GithubMark
components/Chat.tsx         Exporta ChatView. Fondo ASCII, mensajes, LiveTurn. Markdown con React.lazy
components/PromptBar.tsx    Caja de prompt flotante, selector Auto/Claude/Gemini, selector de modelo agrupado, slash commands
components/ModelPicker.tsx  Selector propio agrupado por familia (chips de esfuerzo); sin <select> nativo
components/ContextPanel.tsx Panel derecho Contexto & Git (colapsado por defecto)
components/SettingsModal.tsx  Ajustes (lazy). Pestañas, incluye ThemesModsTab
components/ThemesModsTab.tsx Temas y packs de prompts (pestaña de SettingsModal)
components/OnboardingWizard.tsx Asistente de primer uso (lazy)
components/OllamaInstaller.tsx Instalador SSE de Ollama (usado desde Ajustes y onboarding)
components/UsagePopover.tsx Píldora en topbar + popover con cuotas CLI bajo demanda
components/QuickSwitcher.tsx Ctrl/Cmd+K: saltar a proyecto o hilo
components/ConfirmDialog.tsx Diálogo de confirmación; App lo abre con `ask(req) → Promise<boolean>`
components/AppSkeleton.tsx  Pantalla de carga inicial
components/AsciiCanvas.tsx  Canvas de escena ASCII (fondo cover animado a 10 fps; miniaturas still)
components/AsciiScenePicker.tsx Selector de escena de fondo (usa miniaturas still)
components/OrchestratorBeam.tsx Indicador animado del router durante routing
components/Markdown.tsx     react-markdown + remark-gfm (lazy desde Chat)
components/CopyButton.tsx   Copiar al portapapeles
components/AgentIcons.tsx, BrandLogos.tsx  Iconos de claude/gemini/router
components/MetalButton.tsx  Botón de enviar con aro cónico
components/Logo.tsx        Monograma PV
```

### `App.tsx` (estado y flujo; no cambiar la lógica)
Estado: `projects, projectId, threads, threadId, messages, loadingMessages, health, healthLoading, usage, usageLoading, usageOpen, settings, settingsOpen, settingsInitialTab, appearance, summary, bridgeState, git, sideLoading, panelOpen (false por defecto), sidebarCollapsed (localStorage), mode: ThreadMode, live: LiveTurn|null, toast, promptSeed, quickOpen, forceOnboarding, booted, confirmReq`.

Flujo:
1. Mount: `projects + settings + health + usage (caché)` en paralelo; selecciona el primer proyecto. `booted` tras 600 ms (muestra `AppSkeleton`).
2. Cambia `projectId` → carga hilos (selecciona el primero) + `refreshSide()` (context + git).
3. Cambia `threadId` → `messages` + `activeTurn` en paralelo; si el turno activo es de ese hilo y existe un mensaje `running`, `attach(...)`. Además `refreshSide()`.
4. `send(prompt)`: si no hay hilo lo crea (`isolation: "project"`) → `startTurn` → recarga `messages` → `attach(turnId, threadId, assistantMessage.id)`.
5. `attach`: cierra stream previo, `setLive(newLiveTurn(...))`, `openTurnStream`; cada evento → `applyEvent`; en `done` recarga mensajes, hilos, `refreshSide()` y usage.
6. `cancel()` → `api.cancelTurn(live.turnId)`.
7. `running = live && live.phase !== "finished" && !live.lost`.
8. La salud (`/api/health`) solo se pide al montar, al pulsar el indicador y tras guardar ajustes (no hay polling: lanza `--version` de los CLI).
9. Atajos globales: `Ctrl/Cmd+B` (sidebar), `Ctrl/Cmd+K` (QuickSwitcher), `Esc` (cancelar turno).

### Componentes (props)
- **`Sidebar`**: `projects, selectedProjectId, onSelectProject, onAddProject(path)→Promise<boolean>, onDeleteProject, threads, selectedThreadId, onSelectThread, onNewThread(isolation), onDeleteThread, busyThreadId, health, router: RouterStatus, onRefreshHealth, healthLoading, onOpenSettings, onOpenThemes, onOpenQuickSwitcher, activeThemeName, collapsed, onToggleCollapsed`. Estado local: `adding, path, worktree, hoveredRow`.
- **`ChatView`**: `messages, live, loading, hasProject, projectName, health, userProfile, hideStarters, asciiScene, asciiOpacity, onToggleStarters, onQuickPrompt(text)`. Estado: scroll pegado al fondo. Renderiza mensajes `user`/`assistant`; para un assistant usa `live` solo si `live.messageId === message.id`. Estado local del mensaje: `open` (detalles: ruta del router, tools, stderr).
- **`PromptBar`**: `mode, onModeChange, modelFamilies: ModelFamily[], model: string, onModelChange(id), onSend(prompt)→Promise<boolean>, onCancel, running, activeAgent, disabled, disabledReason, router, settings, isolation, worktreeBranch, seed: {id,text}|null, slashCommands`. Estado: `text, sending`. Enter envía, Shift+Enter nueva línea (ignora `isComposing`). Muestra aviso si `mode==="auto" && router.kind==="fallback"`. Capa `z-prompt`.
- **`ContextPanel`**: `summary, state: BridgeState|null, git, loading, onRefresh, onSaveSummary(content)→Promise<boolean>, onClose, disabled, worktreeBranch`. Estado: pestaña `context|git`, `draft`, `synced` (ref), `conflict`, `saving`. Si el usuario edita y el archivo cambia en disco, avisa en vez de pisar el borrador.
- **`SettingsModal`** (lazy): `settings, health, router, appearance, onAppearanceChange, onUseCommand(text), initialTab: "general"|"themes", onClose, onSaved(settings), onRefreshHealth, onReopenOnboarding`. Estado: `draft, agyFamilies, loadingModels, modelsError, saving, error`. Al abrir llama `GET /api/agy/models` si `health.agy.found`; envía solo los campos cambiados en `PUT /api/settings`. Cierra con Escape.
- **`OnboardingWizard`** (lazy): `settings, health, onCompleted(settings), onRefreshHealth`.
- **`UsagePopover`**: `usage, loading, open, onOpenChange, onRefresh`.
- **`QuickSwitcher`**: `projects, threads, selectedProjectId, selectedThreadId, onSelectProject, onSelectThread, onClose`.
- **`ConfirmDialog`**: `req: ConfirmRequest|null, onAnswer(boolean)`.
- **`AsciiCanvas`**: `scene, still?, cover?, className?`. `cover` llena el contenedor (fondo); `still` dibuja una miniatura estática.
- **`Markdown`**: `{ content }`. `react-markdown` + `remark-gfm`; bloques de código con `CopyButton`; enlaces `target=_blank`.
- **`CopyButton`**: `{ text, label?, className? }`.
- **`Logo`**: `{ size?, className? }`.

### `lib/stream.ts`
`LiveTurn = { turnId, threadId, messageId, phase: "connecting"|"routing"|"running"|"finished", route: RouteEvent|null, agent, model, text, tools: {id,name,summary,status:"running"|"ok"|"error",result}[], stderr (máx 4000), costUsd, done: DoneEvent|null, lost }`. Funciones puras salvo `openTurnStream(turnId, {onEvent, onLost}) → () => void`.

`routerStatus` devuelve `{ kind: "router"|"fallback"|"unknown", title, detail }`.

---

## 4. Reglas intocables

**No modificar**
- `server/**`, `db/**` (backend validado con 30 tests).
- `web/src/api.ts` (rutas, métodos y bodies) y `web/src/types.ts` (contrato; solo añadir tipos si el backend cambia).
- `web/src/lib/stream.ts` (`applyEvent`, `openTurnStream`, cierre en `done`) y la lógica de `App.tsx` descrita arriba (efectos, `attach`, `send`, `refreshSide`).
- `web/vite.config.ts`: proxy `/api` → `127.0.0.1:4317`, `host: 127.0.0.1`, `port: 5173`, `strictPort: true`. El backend solo acepta `Host`/`Origin` `127.0.0.1|localhost` en `:4317` y `:5173`; otro puerto o host da 403.
- Nombres de paquetes (`@plvsvltra/web`, `@plvsvltra/server`, `@plvsvltra/db`) y scripts de `package.json`.
- `web/tsconfig.json` (strict, `noUncheckedIndexedAccess`).

**Reglas de diseño que se deben conservar**
- Mantener los 3 modos del selector (`auto`, `claude`, `agy`) y el botón Detener mientras `running`.
- Mantener visible: estado de `claude`/`agy`/`ollama`, aviso de fallback del router en modo Auto, badge de agente + modelo por respuesta, motivo del router, y el SUMMARY.md editable.
- No añadir llamadas a `/api` fuera de `api.ts`. No hacer polling de `/api/health` ni reintentos automáticos de turnos.
- Las fuentes se importan en `main.tsx` desde `@fontsource-variable/*` (sin CDN).
- **Z-index solo con la escala de `tailwind.config.js`**: `z-base` (0) < `z-raised` (10) < `z-beam` (20) < `z-prompt` (30) < `z-popover` (40) < `z-modal` (50) < `z-confirm` (60) < `z-toast` (70). Los `z-*` dentro de un componente (p. ej. `relative z-10` en un icono) son locales y no cuentan.
- Componentes pesados se cargan con `React.lazy` (SettingsModal, OnboardingWizard, Markdown). No importarlos estáticamente desde `App.tsx` ni `Chat.tsx`.

**Validar (desde la raíz `C:\Users\santi\Documents\plvsvltra`)**
```powershell
npm run typecheck -w @plvsvltra/web
npm run build -w @plvsvltra/web
npm run typecheck        # tsc -b (db, server) + web
npm run build            # db + server + web
npm run test -w @plvsvltra/server
npm run dev              # server :4317 + web :5173
```
Criterio de aceptación: `typecheck` y `build` sin errores y la UI sigue completando un turno (`routing` → `done`) en `npm run dev`.

## Permisos (tarjeta de aprobación) y esfuerzo del router

- Ajustes nuevos: `permissionPolicy: "ask" | "auto"` (por defecto `ask`) y `routerBackend: "haiku" | "ollama"`.
  - `ask`: cuando un agente pide permiso, el SSE emite un evento y la UI muestra una tarjeta Aprobar/Denegar.
  - `auto`: ambos CLI se lanzan con `--dangerously-skip-permissions`; nunca se pregunta. Solo se activa a propósito desde Ajustes → General.
- Eventos SSE nuevos (mismo formato para Claude y agy):
  - `permission` `{ id, tool, summary, kind }`: hay una petición pendiente.
  - `permission_resolved` `{ id, decision: "allow" | "deny" | "timeout" | "cancelled" }`: ya se resolvió (sin respuesta en 10 min se deniega sola; al cancelar o terminar el turno, lo pendiente se deniega).
- Endpoint: `POST /api/turns/:turnId/permissions/:permissionId` con `{ "decision": "allow" | "deny" }`. 404 si la petición ya no está pendiente.
- El evento `route` incluye `effort: string | null`: el esfuerzo que eligió el router (en Gemini es la variante del modelo elegido).
- Transporte: Claude usa `--input-format stream-json --permission-prompt-tool stdio`; agy usa `agy acp` (Agent Client Protocol). Ya no se usa `agy -p` salvo en tests.
- Componente: `web/src/components/PermissionCards.tsx`; el estado vive en `LiveTurn.permissions` (`web/src/lib/stream.ts`).
