import { EN } from "./i18nEn";

/**
 * Idioma de la interfaz. La clave de cada texto es el propio texto en español;
 * con inglés se busca en `EN`. Sin entrada, se muestra el español tal cual.
 * El idioma vive en el módulo: App lo fija desde los ajustes y se remonta al cambiarlo.
 */
export type Lang = "en" | "es";

let current: Lang = "en";

export function setLang(lang: Lang): void {
  current = lang;
}

export function currentLang(): Lang {
  return current;
}

export function t(es: string, vars?: Record<string, string | number>): string {
  let text = current === "en" ? (EN[es] ?? es) : es;
  if (vars) {
    for (const [key, value] of Object.entries(vars)) text = text.split(`{${key}}`).join(String(value));
  }
  return text;
}
