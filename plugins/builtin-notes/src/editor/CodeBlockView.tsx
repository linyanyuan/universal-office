import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import CodeBlock from "@tiptap/extension-code-block";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type ReactNodeViewProps,
} from "@tiptap/react";
import { Check, ChevronDown, Copy } from "lucide-react";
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
  { value: "go", label: "Go" },
  { value: "java", label: "Java" },
  { value: "cpp", label: "C++" },
  { value: "sql", label: "SQL" },
  { value: "json", label: "JSON" },
  { value: "yaml", label: "YAML" },
  { value: "bash", label: "Bash" },
  { value: "shell", label: "Shell" },
  { value: "diff", label: "Diff" },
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
  golang: "go",
  "c++": "cpp",
  cc: "cpp",
  cxx: "cpp",
  yml: "yaml",
  patch: "diff",
  sh: "bash",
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
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [menuCoords, setMenuCoords] = useState<{ top: number; left: number }>({
    top: -9999,
    left: -9999,
  });
  const timerRef = useRef<number | null>(null);
  const langBtnRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const rawLanguage = (node.attrs.language as string | null | undefined) ?? "";
  const normalizedLanguage = normalizeLanguageValue(rawLanguage);
  const hasCustomLanguage =
    Boolean(normalizedLanguage) &&
    !CODE_BLOCK_LANGUAGES.some((item) => item.value === normalizedLanguage);
  const isEditable = editor.isEditable;

  const allOptions = useMemo<CodeBlockLanguageOption[]>(() => {
    const base = CODE_BLOCK_LANGUAGES.map((opt) =>
      opt.value === "" ? { value: "", label: t("code.plainText") } : opt
    );
    if (hasCustomLanguage) {
      base.push({ value: normalizedLanguage, label: normalizedLanguage });
    }
    return base;
  }, [hasCustomLanguage, normalizedLanguage, t]);

  const filteredOptions = useMemo(() => {
    const needle = searchQuery.trim().toLowerCase();
    if (!needle) return allOptions;
    return allOptions.filter(
      (opt) =>
        opt.label.toLowerCase().includes(needle) ||
        opt.value.toLowerCase().includes(needle)
    );
  }, [allOptions, searchQuery]);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!isEditable && menuOpen) {
      setMenuOpen(false);
    }
  }, [isEditable, menuOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    requestAnimationFrame(() => {
      searchInputRef.current?.focus();
    });

    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        (menuRef.current?.contains(target) || langBtnRef.current?.contains(target))
      ) {
        return;
      }
      setMenuOpen(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setMenuOpen(false);
      }
    };

    const handleScroll = (e: Event) => {
      const target = e.target as Node | null;
      if (target && menuRef.current?.contains(target)) {
        return;
      }
      setMenuOpen(false);
    };

    const handleResize = () => setMenuOpen(false);

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("scroll", handleScroll, true);
    window.addEventListener("resize", handleResize);

    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("scroll", handleScroll, true);
      window.removeEventListener("resize", handleResize);
    };
  }, [menuOpen]);

  useLayoutEffect(() => {
    if (!menuOpen || !langBtnRef.current) return;
    const rect = langBtnRef.current.getBoundingClientRect();
    const menuWidth = menuRef.current?.offsetWidth || 196;
    const menuHeight = menuRef.current?.offsetHeight || 260;
    const margin = 8;

    const belowTop = rect.bottom + 4;
    const aboveTop = rect.top - menuHeight - 4;
    const top =
      belowTop + menuHeight <= window.innerHeight - margin
        ? belowTop
        : aboveTop >= margin
          ? aboveTop
          : Math.max(margin, window.innerHeight - menuHeight - margin);

    const left = Math.max(
      margin,
      Math.min(rect.left, window.innerWidth - menuWidth - margin)
    );

    setMenuCoords({ top, left });
  }, [menuOpen, filteredOptions.length]);

  const handleSelectLanguage = useCallback(
    (value: string) => {
      updateAttributes({ language: value || null });
      setMenuOpen(false);
      setSearchQuery("");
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
          <>
            <button
              ref={langBtnRef}
              type="button"
              className="uo-codeblock-lang-btn"
              aria-label={t("code.langAria")}
              aria-haspopup="listbox"
              aria-expanded={menuOpen}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setMenuOpen((prev) => {
                  const next = !prev;
                  if (next) setSearchQuery("");
                  return next;
                });
              }}
            >
              <span>{getLanguageLabel(normalizedLanguage, locale)}</span>
              <ChevronDown className="w-3 h-3 shrink-0 opacity-70" />
            </button>
            {menuOpen &&
              typeof document !== "undefined" &&
              createPortal(
                <div
                  ref={menuRef}
                  className="uo-codeblock-lang-menu"
                  style={{
                    position: "fixed",
                    top: menuCoords.top,
                    left: menuCoords.left,
                  }}
                  role="dialog"
                  aria-label={t("code.langAria")}
                >
                  <input
                    ref={searchInputRef}
                    type="text"
                    className="uo-codeblock-lang-search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        if (filteredOptions.length > 0) {
                          handleSelectLanguage(filteredOptions[0].value);
                        }
                      }
                    }}
                    placeholder={t("code.searchPlaceholder")}
                    aria-label={t("code.searchPlaceholder")}
                  />
                  <div className="uo-codeblock-lang-list" role="listbox">
                    {filteredOptions.length === 0 ? (
                      <div className="uo-codeblock-lang-empty">
                        {t("code.noMatch")}
                      </div>
                    ) : (
                      filteredOptions.map((opt) => {
                        const active = opt.value === normalizedLanguage;
                        return (
                          <button
                            key={opt.value || "plain"}
                            type="button"
                            role="option"
                            aria-selected={active}
                            className={`uo-codeblock-lang-option${active ? " is-active" : ""}`}
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => handleSelectLanguage(opt.value)}
                          >
                            <span>{opt.label}</span>
                            {active && <Check className="w-3.5 h-3.5 shrink-0" />}
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>,
                document.body
              )}
          </>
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
