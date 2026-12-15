# Propuesta: app de escritorio para lanzar Claude Code y Antigravity (`agy`)

Estado: propuesta pendiente de confirmación. No hay código escrito.

## Objetivo

Una app de escritorio local, que se abre con doble clic, con una interfaz simple para lanzar los CLI oficiales `claude -p` y `agy -p` con un prompt, ver la salida en streaming y guardar un historial local.

## Reglas no negociables

- Cada ejecución se lanza solo cuando el usuario pulsa un botón. No hay bucles, colas, reintentos ni llamadas en paralelo.
- Solo se usan los binarios oficiales ya instalados. La app no lee, copia, guarda ni reenvía tokens, cookies ni archivos de credenciales (`~/.claude`, `~/.config/agy`, etc.). No implementa OAuth.
- Los binarios no se modifican ni se envuelven: solo se ejecutan como procesos hijo.
- El inicio de sesión lo hace siempre el propio CLI. La app no tiene sesión propia.

## Cómo funciona

Al pulsar Ejecutar, la app hace el equivalente a escribir `claude -p "prompt"` (o `agy -p "prompt"`) en una terminal y captura la salida. Se lanza el programa directamente, sin shell visible, con el prompt como argumento separado (nunca concatenado en una cadena de comandos). Si `claude` resulta ser un shim `.cmd` de npm, se lanza a través de `cmd.exe` con los argumentos en array.

Cada ejecución es un proceso nuevo. No hay memoria de conversación entre ejecuciones; el historial es solo un registro para el usuario.

## Funcionalidad mínima

1. Caja de texto para el prompt.
2. Selector de motor: "Claude" o "Gemini/agy". Botón opcional "Sugerir motor" con reglas simples por palabras clave (no un modelo).
3. Botón "Ejecutar" que lanza el CLI elegido con el prompt exacto y muestra la salida en streaming.
4. Historial de ejecuciones en SQLite local, sin credenciales.
5. Timeout configurable por ejecución y botón para cancelar (mata el proceso hijo).

## Opciones de tecnología

| Opción | Qué es | Pros | Contras |
|---|---|---|---|
| A. Tauri (preferida por el usuario) | Ventana nativa, backend en Rust, frontend en HTML/CSS/TS | `.exe` de pocos MB, doble clic, sin puerto abierto | Requiere instalar Rust y Visual Studio Build Tools; primera compilación lenta |
| B. Web local (Node + TS) | Un comando abre una página en el navegador | Sin instalar nada nuevo, cero dependencias de runtime (`node:http`, `node:sqlite`) | No es doble clic ni ventana propia; hay que proteger `localhost` |
| C. Electron | Ventana nativa con Node dentro | Todo en TypeScript | Pesado (unos 150 MB) |

Recomendación del usuario: **A (Tauri)**. Es viable.

## Estructura de carpetas (opción A, Tauri)

```
plvsvltra/
├─ package.json
├─ src/                    # frontend, HTML/CSS/TS plano, sin framework
│  ├─ index.html
│  ├─ app.css
│  └─ app.ts
└─ src-tauri/
   ├─ Cargo.toml
   ├─ tauri.conf.json
   └─ src/
      ├─ main.rs           # arranque y registro de comandos
      ├─ runner.rs         # spawn, timeout, cancelación, una ejecución activa
      ├─ engines.rs        # argumentos de cada motor
      ├─ suggest.rs        # reglas de "Sugerir motor"
      └─ db.rs             # SQLite, historial
```

## Dependencias

- Frontend: ninguna en runtime. Dev: `typescript` y la CLI de Tauri (`@tauri-apps/cli`).
- Backend Rust: `tauri`, `serde`, `rusqlite` (con la opción `bundled`).
- Sin framework de UI, sin CDN. Tipografía del sistema más una monoespaciada para la salida.

## Requisitos en el PC

- Rust (`rustup`, unos 300 MB). Actualmente **no instalado**.
- Microsoft C++ Build Tools (carga "Desarrollo para el escritorio con C++"). El instalador de Visual Studio existe, pero no se ha comprobado que incluya esa carga.
- WebView2: ya viene con Windows 11.
- Node 24 ya está instalado. `claude` y `agy` están en el PATH.

## Diseño de ejecución

- Una sola ejecución activa a la vez. Un segundo Ejecutar mientras hay otra activa se rechaza.
- La salida llega al frontend por eventos de Tauri, línea a línea.
- Timeout configurable por ejecución. Al vencer, se mata el proceso y se marca como "timeout".
- Cancelar mata el proceso hijo y todo su árbol.
- SQLite guarda: id, fecha, motor, prompt, salida, código de salida, duración y estado (ok, error, timeout, cancelado). No guarda entorno, cabeceras ni rutas de credenciales.

## Diseño de la interfaz

Una columna, minimalista. Tipografía clara, espaciado consistente de 8 px, un solo color de acento, sin gradientes. La skill `frontend-design` no está disponible en este entorno, así que se aplicarán estas pautas a mano.

## Riesgos

1. **Argumentos en Windows.** Si `claude` es un shim `.cmd` o `.ps1`, lanzarlo sin shell puede fallar y con shell hay riesgo de inyección a través del prompt. Mitigación: argumentos siempre en array, nunca en cadena, y probarlo con prompts con comillas y caracteres especiales.
2. **Matar el árbol de procesos.** Terminar solo el proceso hijo en Windows deja a los nietos vivos. Mitigación: `taskkill /T /F /PID`, binario del sistema que no toca los CLI.
3. **Flags de `agy -p`.** No se ha verificado su sintaxis exacta. Se confirmará con `agy --help` (solo lectura) antes de escribir código.
4. **Permisos de los CLI.** En modo `-p` pueden pedir confirmación de herramientas (editar archivos, ejecutar comandos) y quedarse colgados. Hay que fijar el directorio de trabajo y no pasar flags que salten los permisos.
5. **El historial guarda prompts y salidas en claro.** Pueden contener datos sensibles que el usuario pegue. Es solo local, pero se incluirá un botón de borrar historial.
6. **Salida sin límite.** Se pondrá un tope de tamaño en lo que se muestra y se guarda.
7. **"Sugerir motor"** son reglas por palabras clave. Es orientativo, no fiable.
8. **Coste de entrada de Tauri.** Instalar Rust y Build Tools, y compilaciones iniciales lentas.

## Decisiones pendientes

1. ¿Se aprueba Tauri (opción A) y se instala Rust y Build Tools? Alternativa más ligera: opción B.
2. Directorio de trabajo de los CLI: la carpeta del proyecto, una carpeta elegida por ejecución o una carpeta vacía fija.
3. Valor por defecto del timeout.
4. ¿Es aceptable diseñar la interfaz a mano con las pautas indicadas, al no estar disponible `frontend-design`?

## Siguientes pasos tras la aprobación

1. Instalar y verificar la toolchain (Rust, Build Tools).
2. Confirmar la sintaxis de `agy -p` con `agy --help`.
3. Crear el esqueleto de Tauri.
4. Implementar `runner`, `db`, `suggest` y la interfaz.
5. Probar a mano cada ejecución, cancelación y timeout.
6. Generar el `.exe` con `npm run tauri build`.
