import { useEffect, useRef, useState } from "react";
import CodeBlock from "@tiptap/extension-code-block";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import { Check, ChevronDown, Copy, Terminal } from "lucide-react";

export interface CodeLanguageOption {
  value: string;
  label: string;
  aliases?: string[];
}

export const CODE_LANGUAGE_OPTIONS: readonly CodeLanguageOption[] = [
  { value: "", label: "Plain", aliases: ["plain", "text", "txt", "plaintext"] },
  { value: "markdown", label: "Markdown", aliases: ["md"] },
  { value: "rust", label: "Rust", aliases: ["rs"] },
  { value: "typescript", label: "TypeScript", aliases: ["ts", "tsx"] },
  { value: "javascript", label: "JavaScript", aliases: ["js", "jsx", "mjs"] },
  { value: "python", label: "Python", aliases: ["py"] },
  { value: "json", label: "JSON", aliases: ["jsonc"] },
  { value: "sql", label: "SQL", aliases: ["sqlite", "postgres"] },
  { value: "bash", label: "Bash", aliases: ["sh", "shell", "zsh", "powershell", "ps1"] },
  { value: "html", label: "HTML", aliases: ["xml", "svg"] },
  { value: "css", label: "CSS", aliases: ["scss", "less"] },
] as const;

function resolveCanonicalLanguage(raw: string | null | undefined): string {
  const cleaned = (raw || "").trim().toLowerCase();
  if (!cleaned) return "";
  for (const opt of CODE_LANGUAGE_OPTIONS) {
    if (opt.value === cleaned || opt.aliases?.includes(cleaned)) {
      return opt.value;
    }
  }
  return cleaned;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy textarea copy
    }
  }
  if (typeof document !== "undefined") {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    ta.style.pointerEvents = "none";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  }
  return false;
}

function CodeBlockStyledView({ node, updateAttributes }: NodeViewProps) {
  const rawLang = (node.attrs.language as string | null) ?? "";
  const canonicalLang = resolveCanonicalLanguage(rawLang);
  const isCustomLang =
    canonicalLang !== "" &&
    !CODE_LANGUAGE_OPTIONS.some((opt) => opt.value === canonicalLang);

  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleCopy = async () => {
    const codeText = node.textContent || "";
    await copyTextToClipboard(codeText);
    setCopied(true);
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => {
      setCopied(false);
    }, 1800);
  };

  return (
    <NodeViewWrapper
      className="folio-code-block"
      data-language={canonicalLang || "plain"}
      data-testid="styled-code-block"
    >
      <div
        className="folio-code-header"
        contentEditable={false}
        onMouseDown={(e) => {
          e.stopPropagation();
        }}
      >
        <div className="folio-code-lang-wrap">
          <Terminal
            size={12}
            strokeWidth={1.85}
            className="folio-code-terminal-icon"
            aria-hidden="true"
          />
          <div className="folio-code-select-shell">
            <select
              className="folio-code-lang-select"
              value={canonicalLang}
              aria-label="Code block language"
              onMouseDown={(e) => {
                e.stopPropagation();
              }}
              onClick={(e) => {
                e.stopPropagation();
              }}
              onChange={(e) => {
                const next = e.target.value;
                updateAttributes({ language: next || null });
              }}
              data-testid="code-block-language-select"
            >
              {CODE_LANGUAGE_OPTIONS.map((opt) => (
                <option key={opt.value || "plain"} value={opt.value}>
                  {opt.label}
                </option>
              ))}
              {isCustomLang ? (
                <option value={canonicalLang}>{canonicalLang}</option>
              ) : null}
            </select>
            <ChevronDown
              size={12}
              strokeWidth={1.85}
              className="folio-code-select-chevron"
              aria-hidden="true"
            />
          </div>
        </div>

        <button
          type="button"
          className={`folio-code-copy-btn${copied ? " is-copied" : ""}`}
          onMouseDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            void handleCopy();
          }}
          title="Copy code to clipboard"
          aria-label={copied ? "Copied code" : "Copy code"}
          data-testid="code-block-copy-btn"
        >
          {copied ? (
            <>
              <Check size={12} strokeWidth={2.2} />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy size={12} strokeWidth={1.85} />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>

      <pre className="folio-code-pre" spellCheck={false}>
        <NodeViewContent
          as="code"
          className={canonicalLang ? `language-${canonicalLang}` : undefined}
        />
      </pre>
    </NodeViewWrapper>
  );
}

export const CodeBlockStyled = CodeBlock.extend({
  addKeyboardShortcuts() {
    return {
      ...this.parent?.(),
      Tab: ({ editor }) => {
        if (!editor.isActive(this.name)) {
          return false;
        }
        return editor.commands.insertContent("  ");
      },
    };
  },

  addNodeView() {
    return ReactNodeViewRenderer(CodeBlockStyledView, {
      stopEvent: ({ event }) => {
        const raw = event.target as globalThis.Node | null;
        const el =
          raw instanceof HTMLElement ? raw : raw?.parentElement ?? null;
        return Boolean(
          el?.closest(
            ".folio-code-header, .code-block-header, select, option, button"
          )
        );
      },
    });
  },
});
