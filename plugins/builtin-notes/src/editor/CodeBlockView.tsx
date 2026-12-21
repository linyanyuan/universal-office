import React, { useCallback, useEffect, useRef, useState } from "react";
import CodeBlock from "@tiptap/extension-code-block";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type ReactNodeViewProps,
} from "@tiptap/react";
import { Check, Copy } from "lucide-react";
import { nt, useNotesI18n, type LocaleCode } from "../i18n";

export interface CodeBlockLanguageOption {
  value: string;
  label: string;
}

export const CODE_BLOCK_LANGUAGES: CodeBlockLanguageOption[] = [
  { value: "", label: "纯文本" },
  { value: "typescript", label: "TypeScript" },
  { value: "javascript", label: "JavaScript" },
  { value: "python", label: "Python" },
  { value: "rust", label: "Rust" },
  { value: "sql", label: "SQL" },
  { value: "json", label: "JSON" },
  { value: "bash", label: "Bash" },
  { value: "html", label: "HTML" },
  { value: "css", label: "CSS" },
  { value: "markdown", label: "Markdown" },
];

const LANGUAGE_ALIASES: Record<string, string> = {
  ts: "typescript",
  tsx: "typescript",
  js: "javascript",
  jsx: "javascript",
  py: "python",
  rs: "rust",
  sh: "bash",
  shell: "bash",
  zsh: "bash",
  md: "markdown",
  plaintext: "",
  text: "",
  txt: "",
};

function normalizeLanguageValue(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return "";
  if (Object.prototype.hasOwnProperty.call(LANGUAGE_ALIASES, trimmed)) {
    return LANGUAGE_ALIASES[trimmed];
  }
  return trimmed;
}

function getLanguageLabel(value: string, locale?: LocaleCode): string {
  if (!value) return nt("code.plainText", undefined, locale);
  const matched = CODE_BLOCK_LANGUAGES.find((item) => item.value === value);
  if (matched) return matched.label;
  return value;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below for webviews with restricted Clipboard API
  }

  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.top = "-9999px";
    textarea.style.left = "-9999px";
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

const CodeBlockNodeView: React.FC<ReactNodeViewProps> = ({
  node,
  editor,
  updateAttributes,
}) => {
  const { locale, t } = useNotesI18n();
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  const rawLanguage = (node.attrs.language as string | null | undefined) ?? "";
  const normalizedLanguage = normalizeLanguageValue(rawLanguage);
  const hasCustomLanguage =
    Boolean(normalizedLanguage) &&
    !CODE_BLOCK_LANGUAGES.some((item) => item.value === normalizedLanguage);
  const isEditable = editor.isEditable;

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleLanguageChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      const next = e.target.value;
      updateAttributes({ language: next || null });
    },
    [updateAttributes]
  );

  const handleCopy = useCallback(async () => {
    const ok = await copyTextToClipboard(node.textContent);
    if (!ok) return;
    setCopied(true);
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => {
      setCopied(false);
      timerRef.current = null;
    }, 1600);
  }, [node.textContent]);

  return (
    <NodeViewWrapper className="uo-codeblock-wrapper">
      <div className="uo-codeblock-header" contentEditable={false}>
        {isEditable ? (
          <select
            className="uo-codeblock-lang-select"
            aria-label={t("code.langAria")}
            value={normalizedLanguage}
            onChange={handleLanguageChange}
          >
            {CODE_BLOCK_LANGUAGES.map((opt) => (
              <option key={opt.value || "plain"} value={opt.value}>
                {opt.value === "" ? t("code.plainText") : opt.label}
              </option>
            ))}
            {hasCustomLanguage && (
              <option value={normalizedLanguage}>{normalizedLanguage}</option>
            )}
          </select>
        ) : (
          <span className="uo-codeblock-lang-label">
            {getLanguageLabel(normalizedLanguage, locale)}
          </span>
        )}

        <button
          type="button"
          className={`uo-codeblock-copy-btn ${copied ? "is-copied" : ""}`}
          title={copied ? t("code.copiedTooltip") : t("code.copyTooltip")}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void handleCopy()}
        >
          {copied ? (
            <>
              <Check className="w-3.5 h-3.5 shrink-0" />
              <span>{t("common.copied")}</span>
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5 shrink-0" />
              <span>{t("common.copy")}</span>
            </>
          )}
        </button>
      </div>

      <pre className="uo-codeblock-pre">
        <NodeViewContent<"code">
          as="code"
          className={`uo-codeblock-code${
            normalizedLanguage ? ` language-${normalizedLanguage}` : ""
          }`}
        />
      </pre>
    </NodeViewWrapper>
  );
};

export const EnhancedCodeBlock = CodeBlock.extend({
  addNodeView() {
    return ReactNodeViewRenderer(CodeBlockNodeView);
  },
});
