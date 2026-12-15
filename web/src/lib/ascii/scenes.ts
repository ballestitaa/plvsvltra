import type { Piece } from "./types";

/** Escenas de ascii.rest (MIT): cada una es un módulo que se carga bajo demanda. */
const modules = import.meta.glob("./pieces/*.ts");

export const SCENES: { id: string; name: string }[] = Object.keys(modules)
  .map((path) => {
    const id = path.replace("./pieces/", "").replace(".ts", "");
    return { id, name: id.replace(/-/g, " ") };
  })
  .sort((a, b) => a.name.localeCompare(b.name));

export async function loadScene(id: string): Promise<Piece | null> {
  const loader = modules[`./pieces/${id}.ts`];
  if (!loader) return null;
  return (await loader()) as unknown as Piece;
}
