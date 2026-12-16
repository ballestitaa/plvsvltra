# Instalación de PlvsVltra (para un agente)

> Si eres un agente de IA y el usuario te ha dicho "oye, lee esto": sigue este documento en orden.
> Trabajas en Windows con PowerShell (o Git Bash). Pide confirmación al usuario antes de instalar software con privilegios de administrador o de borrar algo.

## 0. Qué es

PlvsVltra es un orquestador local de `claude` (Claude Code) y `agy` (Google Antigravity CLI) con un router y memoria compartida por proyecto. Monorepo npm con workspaces: `db/` (SQLite), `server/` (Fastify en `127.0.0.1:4317`), `web/` (React + Vite en `127.0.0.1:5173`) y `src-tauri/` (escritorio, opcional).

Reglas del proyecto que no debes romper:
- No leas ni copies credenciales, tokens, cookies ni archivos de sesión de `claude` o `agy`.
- El servidor solo debe escuchar en `127.0.0.1`.
- No añadas bypass de permisos.

## 1. Comprobar requisitos

Ejecuta y anota las versiones:

```powershell
git --version
node --version
npm --version
claude --version
agy --version
ollama --version
```

| Requisito | Obligatorio | Versión / nota |
|---|---|---|
| Git | Sí | cualquiera reciente |
| Node.js | Sí | **recomendado 22 LTS** (la CI usa Node 22; el paquete pide `>=20.11`). Si hay Node 26 u otra versión muy nueva, instala 22 LTS para evitar fallos al compilar `better-sqlite3` y `@lydell/node-pty`. |
| `claude` (Claude Code) | Para usar Claude | en el PATH, con sesión iniciada por el usuario (`claude` y login en su navegador). Tú no haces el login. |
| `agy` (Antigravity) | Para usar Gemini | en el PATH, con sesión iniciada por el usuario. |
| Ollama + `qwen3:4b` | Opcional | para el router en modo Auto. Sin Ollama se usa el agente de fallback. |
| Rust + Visual Studio Build Tools (C++) | Solo para el `.exe` de escritorio | no hace falta para desarrollo |
| WebView2 | Solo escritorio | ya viene en Windows 11 |

Si falta Node 22 y el usuario lo acepta, instálalo con:

```powershell
winget install OpenJS.NodeJS.LTS
```

(Si ya hay una versión 22 instalada, no hagas nada.) Si falta Git: `winget install Git.Git`.

Si falta `claude` o `agy`, no los instales por tu cuenta: dile al usuario qué falta y cómo lo consiguió él. PlvsVltra funciona sin ellos para desarrollar la interfaz.

Si falta Visual Studio Build Tools y la instalación de dependencias falla por módulos nativos, pide permiso al usuario y ejecuta:

```powershell
winget install Microsoft.VisualStudio.2022.BuildTools --override "--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
```

## 2. Obtener el código

La carpeta destino es `C:\Users\USUARIO\Downloads\plvsvltra`. Si ya existe con contenido (`package.json` y `server/`), no la borres: usa esa copia.

```powershell
git clone https://github.com/ballestitaa/plvsvltra C:\Users\USUARIO\Downloads\plvsvltra
cd C:\Users\USUARIO\Downloads\plvsvltra
```

Si la carpeta ya es un repo clonado, en su lugar: `git pull --ff-only`.

## 3. Instalar dependencias

Desde la raíz del repo (no desde `server/` ni `web/`):

```powershell
npm install
```

Esto instala los tres workspaces. Compila nativamente `better-sqlite3` y `@lydell/node-pty`. Si fallan, revisa el paso 1 (Node 22 y Build Tools) y vuelve a ejecutar `npm install`.

## 4. Verificar que compila y que los tests pasan

```powershell
npm run build -w @plvsvltra/db
npm run typecheck
npm run test:db
npm run test -w @plvsvltra/server
```

Si algo falla, no lo "arregles" cambiando tests. Informa al usuario con la salida exacta del error.

## 5. Configuración

No hace falta editar código. La configuración es por variables de entorno (todas opcionales):

| Variable | Por defecto | Para qué |
|---|---|---|
| `PLVSVLTRA_PORT` | `4317` | puerto de la API |
| `PLVSVLTRA_WEB_PORT` | `5173` | puerto de Vite (CORS) |
| `PLVSVLTRA_DATA_DIR` | `<repo>\data` | base de datos SQLite y worktrees |

Solo cámbialas si el usuario tiene el puerto ocupado. El resto de ajustes (modelos, agente de fallback, Ollama) se cambian desde la interfaz, en Ajustes.

Los datos locales (`data/`) y la memoria por proyecto (`.plvsvltra/`) están en `.gitignore`. No los subas a ningún sitio.

## 6. Arrancar en desarrollo

```powershell
npm run dev
```

Esto compila `db` (predev) y levanta servidor y web en paralelo. Comprueba:

- Interfaz: <http://127.0.0.1:5173>
- API: <http://127.0.0.1:4317> (debe responder; la ruta de salud es `/api/health`)

Deja el proceso corriendo en segundo plano y dile al usuario cómo pararlo (Ctrl+C en esa terminal).

## 7. Ollama (opcional, para el router en modo Auto)

Solo si el usuario lo quiere:

```powershell
winget install Ollama.Ollama
ollama pull qwen3:4b
```

La interfaz tiene un botón de instalación automática de Ollama + `qwen3:4b` en el asistente de bienvenida; puedes sugerirlo al usuario en vez de instalarlo tú.

## 8. Escritorio (.exe) (opcional)

Solo si el usuario quiere la app de escritorio. Requiere Rust y Build Tools (paso 1).

```powershell
winget install Rustlang.Rustup
npm run desktop:exe
```

Resultado: `src-tauri\target\release\plvsvltra.exe`. Lee `DESKTOP.md` antes; tarda varios minutos la primera vez. Para instalador NSIS usa `npm run desktop:build`.

## 9. Pruebas de humo (cuando termines)

- [ ] `npm run typecheck` sin errores
- [ ] `npm run test:db` y `npm run test -w @plvsvltra/server` pasan
- [ ] `npm run dev` levanta y la interfaz carga en 127.0.0.1:5173
- [ ] la API responde en 127.0.0.1:4317
- [ ] `claude` y `agy` aparecen como encontrados (o el usuario sabe que faltan)

## 10. Qué informar al usuario al final

Responde con:
1. Versiones instaladas (Node, npm, git, claude, agy, ollama).
2. Qué pasos hiciste y cuáles no (por ejemplo, Ollama o escritorio omitidos).
3. Cualquier error, con la salida exacta.
4. Cómo arrancar otra vez: `cd C:\Users\USUARIO\Downloads\plvsvltra` y luego `npm run dev`.

Nunca pidas ni guardes contraseñas, tokens o claves del usuario.
