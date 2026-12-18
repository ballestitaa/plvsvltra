/** Mensaje traducible: `key` es el texto en español con huecos `{nombre}`; el cliente lo traduce y rellena. */
export interface Msg {
  key: string;
  params?: Record<string, string | number | Msg>;
}

export function render(msg: Msg): string {
  let text = msg.key;
  for (const [name, value] of Object.entries(msg.params ?? {})) {
    text = text.split(`{${name}}`).join(typeof value === "object" ? render(value) : String(value));
  }
  return text;
}

export class HttpError extends Error {
  readonly msg: Msg;
  constructor(
    public readonly status: number,
    key: string,
    params?: Msg["params"],
  ) {
    const msg = { key, params };
    super(render(msg));
    this.msg = msg;
    this.name = "HttpError";
  }
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
