import { FileCode2, Terminal } from "lucide-react";
import { memo, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { CopyButton } from "./CopyButton";

function textOf(node: ReactNode): string {
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map(textOf).join("");
  return "";
}

const KEYWORDS = new Set([
  "import", "export", "from", "default", "const", "let", "var", "function", "return",
  "async", "await", "if", "else", "for", "while", "switch", "case", "break", "continue",
  "try", "catch", "finally", "throw", "new", "class", "extends", "implements", "interface",
  "type", "enum", "true", "false", "null", "undefined", "void", "typeof", "keyof", "as",
  "def", "class", "None", "True", "False", "self", "in", "not", "and", "or", "with", "yield",
  "pub", "fn", "struct", "impl", "match", "mut", "use", "mod", "crate", "SELECT", "FROM", "WHERE",
]);

const TOKEN_RE =
  /(\/\/[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g;

function highlightLine(line: string, lineIdx: number): ReactNode[] {
  const nodes: ReactNode[] = [];
  let last = 0;
  TOKEN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;

  while ((m = TOKEN_RE.exec(line)) !== null) {
    if (m.index > last) {
      nodes.push(line.slice(last, m.index));
    }
    const tok = m[0];
    const key = `${lineIdx}-${m.index}`;

    if (tok.startsWith("//") || tok.startsWith("/*") || tok.startsWith("#")) {
      nodes.push(
        <span key={key} className="text-zinc-500 italic">
          {tok}
        </span>,
      );
    } else if (tok.startsWith('"') || tok.startsWith("'") || tok.startsWith("`")) {
      nodes.push(
        <span key={key} className="text-emerald-300/90">
          {tok}
        </span>,
      );
    } else if (/^\d/.test(tok)) {
      nodes.push(
        <span key={key} className="text-amber-300/90">
          {tok}
        </span>,
      );
    } else if (KEYWORDS.has(tok)) {
      nodes.push(
        <span key={key} className="text-sky-300/95">
          {tok}
        </span>,
      );
    } else {
      nodes.push(tok);
    }
    last = m.index + tok.length;
  }

  if (last < line.length) {
    nodes.push(line.slice(last));
  }
  return nodes.length > 0 ? nodes : [line];
}

function CodeContent({ code, lang }: { code: string; lang?: string }) {
  const lines = code.split("\n");
  const isDiff =
    lang === "diff" ||
    lang === "patch" ||
    (lines.length > 1 && lines.some((l) => l.startsWith("@@ ")) && lines.some((l) => l.startsWith("+") || l.startsWith("-")));

  if (isDiff) {
    return (
      <div className="min-w-max py-2">
        {lines.map((line, i) => {
          let cls = "text-zinc-300";
          if (line.startsWith("+") && !line.startsWith("+++")) {
            cls = "bg-emerald-500/[0.1] text-emerald-300";
          } else if (line.startsWith("-") && !line.startsWith("---")) {
            cls = "bg-red-500/[0.1] text-red-300";
          } else if (line.startsWith("@@")) {
            cls = "bg-sky-500/[0.08] text-sky-300/90";
          } else if (line.startsWith("diff ") || line.startsWith("index ") || line.startsWith("+++") || line.startsWith("---")) {
            cls = "text-zinc-500";
          }
          return (
            <div key={i} className={`px-4 leading-[1.65] ${cls}`}>
              {line || " "}
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div className="px-4 py-3.5 leading-[1.65]">
      {lines.map((line, i) => (
        <div key={i}>{line ? highlightLine(line, i) : "\n"}</div>
      ))}
    </div>
  );
}

const components: Components = {
  pre: ({ children }) => <>{children}</>,
  code({ className, children }) {
    const text = textOf(children);
    const lang = /language-([\w.+/-]+)/.exec(className ?? "")?.[1];
    const isBlock = lang !== undefined || text.includes("\n");
    if (!isBlock) return <code>{children}</code>;

    const code = text.replace(/\n$/, "");
    const looksLikePath = Boolean(lang && (lang.includes("/") || lang.includes(".")));

    return (
      <div className="group/code my-4 overflow-hidden rounded-xl border border-line bg-panel">
        <div className="flex h-8 items-center justify-between border-b border-line bg-white/[0.015] px-3.5">
          <span className="flex items-center gap-1.5 font-mono text-[11px] text-zinc-400">
            {looksLikePath ? (
              <FileCode2 size={11.5} className="text-zinc-500" />
            ) : (
              <Terminal size={11} className="text-zinc-500" />
            )}
            <span>{lang ?? "text"}</span>
          </span>
          <CopyButton
            text={code}
            label="Copiar"
            className="opacity-75 transition-opacity focus-visible:opacity-100 group-hover/code:opacity-100"
          />
        </div>
        <pre className="overflow-x-auto font-mono text-[12.5px] text-zinc-200">
          <code>
            <CodeContent code={code} lang={lang} />
          </code>
        </pre>
      </div>
    );
  },
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noreferrer noopener">
      {children}
    </a>
  ),
};

export const Markdown = memo(function Markdown({ content }: { content: string }) {
  return (
    <div className="md">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {content}
      </ReactMarkdown>
    </div>
  );
});
