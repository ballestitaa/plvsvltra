# PlvsVltra

App web local que orquesta tus CLI oficiales `claude` y `agy` con un router local (Ollama) y memoria compartida por proyecto (`.plvsvltra/SUMMARY.md` + `state.json`).

## Requisitos

- Node.js 20.11 o superior.
- `claude` y `agy` en el PATH, con la sesión ya iniciada en cada uno.
- Opcional: Ollama con `qwen3:4b` (`ollama pull qwen3:4b`). Sin Ollama, el modo Auto usa el agente de fallback (por defecto `agy`).
- `git` para el aislamiento por `git worktree`.

## Uso

```powershell
npm install
npm run dev
```

Abre <http://127.0.0.1:5173>. La API escucha solo en `127.0.0.1:4317`.

## Estructura

- `db/` esquema SQLite y migraciones (`better-sqlite3`).
- `server/` Fastify: `CliRunner`, `RouterService`, `ContextBridge`, SSE.
- `web/` React + Vite + Tailwind.

## Seguridad

- PlvsVltra no lee ni guarda credenciales, tokens ni archivos de sesión de los CLI.
- Solo ejecuta los binarios del PATH, como subprocesos, y solo cuando pulsas enviar.
- No hay bypass de permisos: en modo no interactivo, las herramientas que piden permiso se deniegan.

## Pruebas

```powershell
npm run test:db
npm run test -w @plvsvltra/server
```
