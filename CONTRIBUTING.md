# Contribuir a PlvsVltra

Gracias por querer ayudar.

## Preparar el entorno

```powershell
npm install
npm run dev
```

Requisitos: Node 20.11 o superior. `claude`, `agy` y Ollama son opcionales para desarrollar la interfaz.

## Antes de abrir un PR

```powershell
npm run typecheck
npm run test:db
npm run test -w @plvsvltra/server
```

## Convenciones

- Una rama por tarea: `feat/...`, `fix/...`, `docs/...`.
- Commits en formato Conventional Commits (`feat(web): ...`, `fix(server): ...`).
- No subas credenciales, `data/` ni binarios generados.
- La API solo debe escuchar en `127.0.0.1`.
