# PlvsVltra de escritorio (Tauri + servidor Node)

La app de escritorio es una ventana de Tauri (Rust) que arranca el servidor Node de siempre como proceso auxiliar (sidecar) y muestra la web que ese mismo servidor sirve. No hay reescritura en Rust: `server/`, `db/` y `web/` se siguen editando igual que antes.

## Cómo funciona

1. La app elige un puerto libre y lanza `node.exe dist/index.js` (el Node empaquetado) con tres variables de entorno: `PLVSVLTRA_PORT`, `PLVSVLTRA_DATA_DIR` (carpeta de datos de la app) y `PLVSVLTRA_WEB_DIST` (la web compilada).
2. Espera a que el servidor responda y abre la ventana en `http://127.0.0.1:<puerto>/`. UI y API comparten origen, igual que con el proxy de Vite en desarrollo.
3. Al cerrar la ventana, la app termina el servidor y todo lo que haya lanzado (`claude`, `agy`).
4. El registro del servidor queda en `server.log` dentro de la carpeta de datos de la app.

Las reglas de seguridad no cambian: el servidor solo escucha en `127.0.0.1`, solo ejecuta los binarios oficiales `claude` y `agy` del PATH y no lee credenciales.

## Comandos

```powershell
npm run desktop:exe     # compila todo y genera el .exe sin instalador
npm run desktop:setup   # igual, y además el instalador propio (installer/)
npm run desktop:prepare # solo prepara el servidor y node.exe para empaquetar
```

`desktop:prepare` compila `db`, `server` y `web`, instala las dependencias de producción en `src-tauri/resources/server` y copia el `node.exe` actual a `src-tauri/binaries`. Debe usarse el mismo Node que compiló `better-sqlite3`, por eso lo copia del que ejecuta el script.

## Dónde queda cada cosa

- Ejecutable sin instalar: `src-tauri/target/release/plvsvltra.exe` (necesita `node.exe` y la carpeta `server` que quedan a su lado en esa misma carpeta).
- Instalador: `installer/target/release/plvsvltra-setup.exe` (ventana propia con la UI de la app, sin NSIS; también hace de desinstalador al copiarse como `uninstall.exe`).
- Datos de la app instalada (base de datos, `server.log`): `%APPDATA%\dev.plvsvltra.desktop`. Es una base nueva, independiente de `data/` del modo desarrollo.

## Requisitos

- Rust (`winget install Rustlang.Rustup`) y las herramientas de compilación de Visual Studio (C++).
- WebView2 (viene con Windows 11).

## Seguir desarrollando

Para el día a día se sigue usando `npm run dev` (servidor + Vite). La app de escritorio solo hace falta para empaquetar. Un cambio en `server/` o `web/` llega a la app tras volver a ejecutar `npm run desktop:exe`.

## Más adelante: servidor en Rust

Si algún día se reescribe el servidor en Rust, el contrato que debe respetar está en `FRONTEND_HANDOFF.md` (API REST y eventos SSE). La ventana de Tauri no cambiaría.
