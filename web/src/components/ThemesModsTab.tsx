import { Check, Code2, Download, Palette, RotateCcw, Sparkles, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { AsciiScenePicker } from "./AsciiScenePicker";
import {
  DEFAULT_APPEARANCE,
  PROMPT_PACKS,
  THEME_PRESETS,
  parseImportedThemeJson,
  type AppearanceState,
  type ThemePresetId,
} from "../lib/themes";

export function ThemesModsTab({
  appearance,
  onChange,
  onUseCommand,
}: {
  appearance: AppearanceState;
  onChange: (next: AppearanceState) => void;
  onUseCommand?: (prompt: string) => void;
}) {
  const [importError, setImportError] = useState<string | null>(null);
  const [importSuccess, setImportSuccess] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  function selectPreset(presetId: ThemePresetId) {
    onChange({ ...appearance, presetId });
  }

  function togglePack(packId: string) {
    const exists = appearance.enabledPacks.includes(packId);
    const enabledPacks = exists
      ? appearance.enabledPacks.filter((id) => id !== packId)
      : [...appearance.enabledPacks, packId];
    onChange({ ...appearance, enabledPacks });
  }

  function exportJson() {
    const blob = new Blob([JSON.stringify(appearance, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `plvsvltra-${appearance.presetId}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function onFileSelected(file: File | undefined) {
    if (!file) return;
    setImportError(null);
    setImportSuccess(null);
    try {
      const text = await file.text();
      const next = parseImportedThemeJson(text);
      onChange(next);
      setImportSuccess(`Tema "${next.presetId}" importado correctamente.`);
      window.setTimeout(() => setImportSuccess(null), 3000);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : "Archivo JSON no válido.");
    }
  }

  return (
    <div className="space-y-6">
      {/* 0. Fondo ASCII de la pantalla de inicio */}
      <section>
        <div className="mb-3 flex items-center gap-2">
          <Sparkles size={14} className="text-zinc-400" />
          <h3 className="text-[13px] font-semibold text-zinc-100">Fondo ASCII</h3>
        </div>
        <AsciiScenePicker
          scene={appearance.asciiScene}
          opacity={appearance.asciiOpacity}
          onSceneChange={(asciiScene) => onChange({ ...appearance, asciiScene })}
          onOpacityChange={(asciiOpacity) => onChange({ ...appearance, asciiOpacity })}
        />
      </section>

      {/* 1. Presets instalables en 1 clic */}
      <section>
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Palette size={14} className="text-zinc-400" />
            <h3 className="text-[13px] font-semibold text-zinc-100">Temas predefinidos</h3>
          </div>
          <span className="font-mono text-[11px] text-zinc-500">Aplicar en 1 clic</span>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {THEME_PRESETS.map((preset) => {
            const active = appearance.presetId === preset.id;
            const [bg, sidebar, primary, accent] = preset.swatches;

            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => selectPreset(preset.id)}
                className={`group relative flex flex-col justify-between rounded-card border p-3.5 text-left transition-all ${
                  active
                    ? "border-line-strong bg-raised"
                    : "border-line bg-bg/60 hover:border-line-strong hover:bg-bg"
                }`}
              >
                {/* Mini previsualización visual de paleta */}
                <div className="mb-3 flex items-center justify-between gap-3">
                  <div
                    className="flex h-9 w-24 overflow-hidden rounded-lg border"
                    style={{ backgroundColor: bg, borderColor: "rgba(128,128,128,0.22)" }}
                  >
                    <div className="h-full w-7 border-r" style={{ backgroundColor: sidebar, borderColor: "rgba(128,128,128,0.18)" }} />
                    <div className="flex flex-1 flex-col justify-between p-1.5">
                      <div className="h-1.5 w-9 rounded-full" style={{ backgroundColor: primary }} />
                      <div className="flex gap-1">
                        <span className="h-2 w-2 rounded-full" style={{ backgroundColor: accent }} />
                        <span
                          className="h-2 w-5 rounded-full opacity-50"
                          style={{ backgroundColor: primary }}
                        />
                      </div>
                    </div>
                  </div>

                  {active ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-medium text-emerald-400">
                      <Check size={10.5} /> Activo
                    </span>
                  ) : (
                    <span className="font-mono text-[10.5px] text-zinc-500 opacity-0 transition-opacity group-hover:opacity-100">
                      Activar
                    </span>
                  )}
                </div>

                <div>
                  <div className="text-[13px] font-medium text-zinc-100">{preset.name}</div>
                  <p className="mt-0.5 text-[11.5px] leading-relaxed text-zinc-500">{preset.tagline}</p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* 2. Galería de Prompt Packs / Slash Commands */}
      <section className="border-t border-line pt-5">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles size={14} className="text-zinc-400" />
            <h3 className="text-[13px] font-semibold text-zinc-100">Prompt Packs &amp; Slash Commands</h3>
          </div>
          <span className="font-mono text-[11px] text-zinc-500">
            Escribe <code className="text-zinc-300">/</code> en el chat
          </span>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {PROMPT_PACKS.map((pack) => {
            const enabled = appearance.enabledPacks.includes(pack.id);
            return (
              <div
                key={pack.id}
                className={`flex flex-col justify-between rounded-card border p-3.5 transition-colors ${
                  enabled ? "border-line-strong bg-bg" : "border-line bg-bg/40 opacity-80"
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="text-[12.5px] font-medium text-zinc-100">{pack.name}</div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={enabled}
                      onClick={() => togglePack(pack.id)}
                      className={`shrink-0 rounded-full border px-2 py-0.5 font-mono text-[10px] transition-colors ${
                        enabled
                          ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-400"
                          : "border-line bg-panel text-zinc-500 hover:text-zinc-200"
                      }`}
                    >
                      {enabled ? "Instalado" : "Activar"}
                    </button>
                  </div>
                  <p className="mt-1 text-[11.5px] leading-relaxed text-zinc-500">{pack.description}</p>
                </div>

                <div className="mt-3 flex flex-wrap gap-1.5">
                  {pack.commands.map((cmd) => (
                    <button
                      key={cmd.command}
                      type="button"
                      onClick={() => onUseCommand?.(cmd.prompt)}
                      title={`Usar en el chat: ${cmd.label}`}
                      className="rounded-md border border-line bg-panel px-2 py-0.5 font-mono text-[10.5px] text-zinc-300 transition-colors hover:border-line-strong hover:text-zinc-100"
                    >
                      {cmd.command}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* 3. Editor de Mods CSS personalizados e Importar/Exportar JSON */}
      <section className="border-t border-line pt-5">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Code2 size={14} className="text-zinc-400" />
            <h3 className="text-[13px] font-semibold text-zinc-100">Mod CSS personalizado</h3>
          </div>

          <div className="flex items-center gap-1.5">
            <input
              ref={fileInput}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => {
                void onFileSelected(e.target.files?.[0]);
                e.currentTarget.value = "";
              }}
            />
            <button
              type="button"
              onClick={() => fileInput.current?.click()}
              className="btn btn-outline !px-2.5 !py-1 text-[11px]"
            >
              <Upload size={11.5} />
              <span>Importar JSON</span>
            </button>
            <button
              type="button"
              onClick={exportJson}
              className="btn btn-outline !px-2.5 !py-1 text-[11px]"
            >
              <Download size={11.5} />
              <span>Exportar JSON</span>
            </button>
            <button
              type="button"
              onClick={() => onChange(DEFAULT_APPEARANCE)}
              className="btn !px-2 !py-1 text-[11px]"
              title="Restablecer tema Noir y limpiar CSS custom"
            >
              <RotateCcw size={11.5} />
            </button>
          </div>
        </div>

        <textarea
          value={appearance.customCss}
          onChange={(e) => onChange({ ...appearance, customCss: e.target.value })}
          spellCheck={false}
          rows={5}
          placeholder={`/* Sobrescribe variables o clases en vivo */\n:root {\n  --radius-card: 1.1rem;\n  --accent-claude: #e07a5f;\n}`}
          className="field min-h-[115px] resize-y font-mono !text-[11.5px] leading-relaxed"
        />
        <p className="mt-1.5 text-[11px] text-zinc-500">
          Se guarda localmente en <code className="font-mono">localStorage</code> y se inyecta al instante sin recargar.
        </p>

        {importError && (
          <p className="mt-2 rounded-lg border border-red-500/25 bg-red-500/10 px-3 py-1.5 text-[11.5px] text-red-300">
            {importError}
          </p>
        )}
        {importSuccess && (
          <p className="mt-2 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-3 py-1.5 text-[11.5px] text-emerald-300">
            {importSuccess}
          </p>
        )}
      </section>
    </div>
  );
}
