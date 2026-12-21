import React, { useEffect, useMemo, useRef, useState } from "react";
import type { HostContext } from "@uoffice/plugin-sdk";
import { Camera, Loader2, Paperclip, Sparkles, X } from "lucide-react";
import { useLedgerI18n } from "../i18n";
import { parseQuickEntryText } from "../parser";
import { ledgerStore } from "../store";
import { getTodayIso } from "../templates";
import type { LedgerBook, LedgerReceipt, LedgerTransaction } from "../types";
import { ReimburseBadge } from "./LedgerPrimitives";

export interface QuickEntryBarProps {
  ctx: HostContext;
  book: LedgerBook;
  activeMonth: string;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  onAdded?: (tx: LedgerTransaction) => void;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("read failed"));
    reader.readAsDataURL(file);
  });
}

function extractReceiptJson(raw: string): {
  title?: string;
  amount?: number;
  date?: string;
  category?: string;
} | null {
  const stripped = raw
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  const match = stripped.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[0]) as Record<string, unknown>;
    const amount = Number(parsed.amount);
    return {
      title: typeof parsed.title === "string" ? parsed.title.trim() : undefined,
      amount: Number.isFinite(amount) && amount > 0 ? Number(amount.toFixed(2)) : undefined,
      date:
        typeof parsed.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(parsed.date.trim())
          ? parsed.date.trim()
          : undefined,
      category: typeof parsed.category === "string" ? parsed.category.trim() : undefined,
    };
  } catch {
    return null;
  }
}

export const QuickEntryBar: React.FC<QuickEntryBarProps> = ({
  ctx,
  book,
  activeMonth,
  inputRef,
  onAdded,
}) => {
  const { t, categoryLabel, reimburseLabel, formatMoney } = useLedgerI18n(ctx);
  const [text, setText] = useState("");
  const [pendingReceipt, setPendingReceipt] = useState<LedgerReceipt | null>(null);
  const [ocrLoading, setOcrLoading] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  const boxRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const defaultDate = useMemo(() => {
    const today = getTodayIso();
    return today.startsWith(activeMonth) ? today : `${activeMonth}-01`;
  }, [activeMonth]);

  const parsed = useMemo(
    () => parseQuickEntryText(text, book, defaultDate),
    [text, book, defaultDate]
  );

  const processReceiptImage = async (receipt: LedgerReceipt) => {
    setPendingReceipt(receipt);
    if (!ctx.ai.inlineGenerate) {
      ctx.ui.toast(t("quick.ocrNoAi"), "info");
      return;
    }

    setOcrLoading(true);
    try {
      const catList = book.categories.expense.join("、");
      const res = await ctx.ai.inlineGenerate({
        kind: "image",
        instruction: `你是一个精准的票据与发票识别助手。请从图片中提取消费信息，严格只输出单行 JSON（不要任何解释或 Markdown 围栏）：{"title":"商户或消费摘要","amount":数字金额,"date":"YYYY-MM-DD","category":"从[${catList}]中选最匹配分类"}。如果看不清日期请留空字符串。`,
        image: {
          dataUrl: receipt.dataUrl,
          mimeType: receipt.mimeType,
          alt: receipt.name,
        },
      });
      const extracted = extractReceiptJson(res.text);
      if (extracted && extracted.amount && extracted.amount > 0) {
        const parts: string[] = [];
        if (extracted.date) parts.push(extracted.date);
        parts.push(extracted.title || receipt.name.replace(/\.[^.]+$/, ""));
        parts.push(String(extracted.amount));
        if (extracted.category && book.categories.expense.includes(extracted.category)) {
          parts.push(extracted.category);
        }
        if (book.modules.reimburse) parts.push("待报销");
        setText(parts.join(" "));
        ctx.ui.toast(
          t("quick.ocrSuccess", {
            title: extracted.title || receipt.name,
            amount: formatMoney(extracted.amount, book.currency),
          }),
          "success"
        );
        inputRef?.current?.focus();
      } else {
        ctx.ui.toast(t("quick.ocrFailed"), "warning");
      }
    } catch {
      ctx.ui.toast(t("quick.ocrNoAi"), "warning");
    } finally {
      setOcrLoading(false);
    }
  };

  // Bridge Tauri native drag-and-drop for receipt images
  useEffect(() => {
    const disp = ctx.events.on("host:native-file-drag", (payload) => {
      const data = payload as {
        phase?: "enter" | "over" | "drop" | "leave";
        x?: number;
        y?: number;
        paths?: string[];
      } | null;
      if (!data || !boxRef.current) return;
      const rect = boxRef.current.getBoundingClientRect();
      const inside =
        typeof data.x === "number" &&
        typeof data.y === "number" &&
        data.x >= rect.left &&
        data.x <= rect.right &&
        data.y >= rect.top &&
        data.y <= rect.bottom;

      if (data.phase === "leave") {
        setDragOver(false);
        return;
      }
      if (data.phase === "enter" || data.phase === "over") {
        setDragOver(inside);
        return;
      }
      if (data.phase === "drop") {
        setDragOver(false);
        if (!inside || !Array.isArray(data.paths) || data.paths.length === 0) return;
        const firstPath = data.paths[0];
        if (ctx.files.readDroppedImage) {
          void ctx.files
            .readDroppedImage(firstPath)
            .then((img) => {
              void processReceiptImage({
                name: img.name,
                dataUrl: img.dataUrl,
                mimeType: img.mimeType,
              });
            })
            .catch(() => {
              ctx.ui.toast(t("quick.ocrFailed"), "warning");
            });
        }
      }
    });
    return () => disp.dispose();
  }, [ctx, book.id]);

  const handleFilePick = async (file: File | undefined) => {
    if (!file || !file.type.startsWith("image/")) return;
    try {
      const dataUrl = await readFileAsDataUrl(file);
      await processReceiptImage({
        name: file.name,
        dataUrl,
        mimeType: file.type,
      });
    } catch {
      ctx.ui.toast(t("quick.ocrFailed"), "warning");
    }
  };

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!parsed || !parsed.valid) {
      ctx.ui.toast(t("toast.invalidInput"), "warning");
      return;
    }

    const added = ledgerStore.addTransactions([
      {
        bookId: book.id,
        title: parsed.title,
        amount: parsed.amount,
        category: parsed.category,
        type: parsed.type,
        date: parsed.date,
        source: pendingReceipt ? "票据识别" : "智能快记",
        reimburseStatus: book.modules.reimburse ? parsed.reimburseStatus : "none",
        receipt: pendingReceipt ?? undefined,
      },
    ]);

    if (added.length > 0) {
      const tx = added[0];
      ctx.ui.toast(
        t(tx.type === "income" ? "toast.addedIncome" : "toast.addedExpense", {
          amount: formatMoney(tx.amount, book.currency),
        }),
        "success"
      );
      setText("");
      setPendingReceipt(null);
      onAdded?.(tx);
    }
  };

  return (
    <div
      ref={boxRef}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        const file = e.dataTransfer.files?.[0];
        if (file) void handleFilePick(file);
      }}
      className={`rounded-xl border p-2.5 transition-colors ${
        dragOver
          ? "border-[var(--uo-accent)] bg-[var(--uo-accent)]/8"
          : text.trim()
            ? "border-[var(--uo-accent)]/70 bg-[var(--uo-bg-surface)]"
            : "border-[var(--uo-border)] bg-[var(--uo-bg-subtle)]"
      }`}
    >
      <form onSubmit={handleSubmit} className="flex items-center gap-2 min-w-0">
        <span className="w-7 h-7 rounded-md bg-[var(--uo-accent)]/12 text-[var(--uo-accent)] flex items-center justify-center shrink-0">
          {ocrLoading ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Sparkles className="w-3.5 h-3.5" />
          )}
        </span>

        <input
          ref={inputRef}
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={
            ocrLoading
              ? t("quick.ocrRunning")
              : dragOver
                ? t("quick.receiptDropHint")
                : book.modules.reimburse
                  ? t("quick.placeholderReimburse")
                  : t("quick.placeholder")
          }
          className="flex-1 min-w-0 bg-transparent text-body-sm text-[var(--uo-text-primary)] placeholder:text-[var(--uo-text-muted)] outline-none"
        />

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            void handleFilePick(f);
          }}
        />

        <button
          type="button"
          disabled={ocrLoading}
          onClick={() => fileInputRef.current?.click()}
          title={t("quick.receiptBtn")}
          className="h-7 px-2.5 rounded-sm border border-[var(--uo-border)] bg-[var(--uo-bg-surface)] hover:border-[var(--uo-accent)]/60 text-label-sm text-[var(--uo-text-secondary)] hover:text-[var(--uo-text-primary)] inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
        >
          <Camera className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden sm:inline">{t("quick.receiptBtn")}</span>
        </button>

        <button
          type="submit"
          disabled={!parsed?.valid}
          className="h-7 px-3 rounded-sm bg-[var(--uo-accent)] text-white text-label-sm font-medium inline-flex items-center gap-1 hover:opacity-90 disabled:opacity-45 transition-opacity whitespace-nowrap shrink-0"
        >
          <span>{t("quick.submit")}</span>
        </button>
      </form>

      {/* Live parsed inline preview chips */}
      {(parsed || pendingReceipt) && (
        <div className="mt-2 pt-2 border-t border-[var(--uo-border)] flex flex-wrap items-center gap-1.5 text-[11px]">
          {parsed && (
            <>
              <span className="text-[var(--uo-text-muted)]">{t("quick.previewLabel")}</span>
              <span
                className={`px-2 py-0.5 rounded-xs font-medium tabular-nums ${
                  !parsed.valid
                    ? "bg-[#B45309]/10 text-[#B45309] dark:text-[#FBBF24]"
                    : parsed.type === "income"
                      ? "bg-[#0F766E]/10 text-[#0F766E] dark:text-[#34D399]"
                      : "bg-[var(--uo-bg-muted)] text-[var(--uo-text-primary)]"
                }`}
              >
                {parsed.valid
                  ? `${parsed.type === "income" ? "+" : "-"}${formatMoney(parsed.amount, book.currency)}`
                  : t("quick.missingAmount")}
              </span>
              <span className="px-2 py-0.5 rounded-xs bg-[var(--uo-accent)]/10 text-[var(--uo-accent)]">
                {categoryLabel(parsed.category)}
              </span>
              <span className="px-2 py-0.5 rounded-xs bg-[var(--uo-bg-muted)] text-[var(--uo-text-secondary)] tabular-nums">
                {parsed.date}
              </span>
              {book.modules.reimburse && parsed.reimburseStatus !== "none" && (
                <ReimburseBadge
                  status={parsed.reimburseStatus}
                  label={reimburseLabel(parsed.reimburseStatus)}
                />
              )}
            </>
          )}

          {pendingReceipt && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-xs border border-[var(--uo-border)] bg-[var(--uo-bg-surface)] text-[var(--uo-text-secondary)]">
              <Paperclip className="w-3 h-3" />
              <span className="max-w-[140px] truncate">{pendingReceipt.name}</span>
              <button
                type="button"
                onClick={() => setPendingReceipt(null)}
                className="text-[var(--uo-text-muted)] hover:text-[var(--uo-text-primary)]"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          )}
        </div>
      )}
    </div>
  );
};
