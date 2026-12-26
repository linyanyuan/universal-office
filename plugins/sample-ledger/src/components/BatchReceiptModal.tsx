import React, { useEffect, useMemo, useRef, useState } from "react";
import type { HostContext } from "@uoffice/plugin-sdk";
import {
  AlertCircle,
  Camera,
  Check,
  CheckCircle2,
  ImagePlus,
  Loader2,
  RotateCw,
  Trash2,
  X,
} from "lucide-react";
import { useLedgerI18n } from "../i18n";
import {
  extractErrorMessage,
  parseReceiptImageWithAi,
  type AiParsedTransactionDraft,
} from "../receiptAi";
import { ledgerStore } from "../store";
import { getCategoryColor, getTodayIso } from "../templates";
import type { LedgerBook, LedgerReceipt } from "../types";
import { LedgerSelect } from "./LedgerPrimitives";

export interface BatchReceiptModalProps {
  ctx: HostContext;
  book: LedgerBook;
  activeMonth: string;
  open: boolean;
  initialReceipts?: LedgerReceipt[];
  onClose: () => void;
}

interface QueueImageItem {
  id: string;
  receipt: LedgerReceipt;
  status: "queued" | "scanning" | "done" | "error";
  foundCount: number;
  error?: string;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("读取图片失败"));
    reader.readAsDataURL(file);
  });
}

export const BatchReceiptModal: React.FC<BatchReceiptModalProps> = ({
  ctx,
  book,
  activeMonth,
  open,
  initialReceipts,
  onClose,
}) => {
  const { t, categoryLabel, reimburseLabel, formatMoney } = useLedgerI18n(ctx);
  const [queue, setQueue] = useState<QueueImageItem[]>([]);
  const [drafts, setDrafts] = useState<AiParsedTransactionDraft[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const activeRunRef = useRef(0);

  const defaultDate = useMemo(() => {
    const today = getTodayIso();
    return today.startsWith(activeMonth) ? today : `${activeMonth}-01`;
  }, [activeMonth]);

  const scanItemsConcurrently = async (itemsToScan: QueueImageItem[], runToken: number) => {
    if (itemsToScan.length === 0) return;
    const concurrency = 2;
    let cursor = 0;

    const worker = async () => {
      while (cursor < itemsToScan.length) {
        if (activeRunRef.current !== runToken) return;
        const current = itemsToScan[cursor++];

        setQueue((prev) =>
          prev.map((q) =>
            q.id === current.id ? { ...q, status: "scanning", error: undefined } : q
          )
        );

        try {
          const extracted = await parseReceiptImageWithAi(
            ctx,
            current.receipt,
            book,
            defaultDate
          );
          if (activeRunRef.current !== runToken) return;

          if (extracted.length === 0) {
            setQueue((prev) =>
              prev.map((q) =>
                q.id === current.id
                  ? { ...q, status: "error", error: t("quick.ocrFailed") }
                  : q
              )
            );
          } else {
            setQueue((prev) =>
              prev.map((q) =>
                q.id === current.id
                  ? { ...q, status: "done", foundCount: extracted.length }
                  : q
              )
            );
            setDrafts((prev) => [...prev, ...extracted]);
          }
        } catch (err) {
          if (activeRunRef.current !== runToken) return;
          setQueue((prev) =>
            prev.map((q) =>
              q.id === current.id
                ? { ...q, status: "error", error: extractErrorMessage(err) }
                : q
            )
          );
        }
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(concurrency, itemsToScan.length) }, () => worker())
    );
  };

  useEffect(() => {
    if (!open) {
      activeRunRef.current += 1;
      return;
    }
    const token = ++activeRunRef.current;
    setDrafts([]);
    if (initialReceipts && initialReceipts.length > 0) {
      const initialQueue: QueueImageItem[] = initialReceipts.map((r, idx) => ({
        id: `img-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
        receipt: r,
        status: "queued",
        foundCount: 0,
      }));
      setQueue(initialQueue);
      void scanItemsConcurrently(initialQueue, token);
    } else {
      setQueue([]);
    }
  }, [open, initialReceipts]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const selectedDrafts = useMemo(() => drafts.filter((d) => d.selected), [drafts]);
  const totalSelected = useMemo(
    () => selectedDrafts.reduce((sum, d) => sum + d.amount, 0),
    [selectedDrafts]
  );

  if (!open) return null;

  const enqueueFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList).filter((f) => f.type.startsWith("image/"));
    if (files.length === 0) return;

    const newItems: QueueImageItem[] = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      try {
        const dataUrl = await readFileAsDataUrl(f);
        newItems.push({
          id: `img-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 5)}`,
          receipt: { name: f.name, dataUrl, mimeType: f.type },
          status: "queued",
          foundCount: 0,
        });
      } catch {
        // skip unreadable file
      }
    }

    if (newItems.length === 0) return;
    setQueue((prev) => [...prev, ...newItems]);
    void scanItemsConcurrently(newItems, activeRunRef.current);
  };

  const handleRetryImage = (item: QueueImageItem) => {
    void scanItemsConcurrently([item], activeRunRef.current);
  };

  const updateDraft = (tempId: string, patch: Partial<AiParsedTransactionDraft>) => {
    setDrafts((prev) => prev.map((d) => (d.tempId === tempId ? { ...d, ...patch } : d)));
  };

  const removeDraft = (tempId: string) => {
    setDrafts((prev) => prev.filter((d) => d.tempId !== tempId));
  };

  const handleConfirmAll = () => {
    if (selectedDrafts.length === 0) return;
    const added = ledgerStore.addTransactions(
      selectedDrafts.map((d) => ({
        bookId: book.id,
        title: d.title,
        amount: d.amount,
        category: d.category,
        type: d.type,
        date: d.date,
        source: "票据识别",
        reimburseStatus:
          book.modules.reimburse && d.type === "expense" ? d.reimburseStatus : "none",
        memo: d.memo,
        receipt: d.receipt,
      }))
    );
    ctx.ui.toast(
      t("toast.aiSynced", {
        count: added.length,
        book: book.name,
        total: formatMoney(totalSelected, book.currency),
      }),
      "success"
    );
    onClose();
  };

  const anyScanning = queue.some((q) => q.status === "scanning" || q.status === "queued");

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/35 flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[920px] max-h-[88vh] rounded-xl border border-[var(--uo-border)] bg-[var(--uo-bg-elevated)] shadow-2xl flex flex-col overflow-hidden animate-fade-slide"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[var(--uo-border)] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h3 className="text-[15px] font-semibold text-[var(--uo-text-primary)] flex items-center gap-2">
              <Camera className="w-4 h-4 text-[var(--uo-accent)]" />
              <span>{t("receipt.title")}</span>
            </h3>
            <p className="text-label-sm text-[var(--uo-text-muted)] mt-0.5">
              {t("receipt.subtitle")}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("action.close")}
            className="w-7 h-7 rounded-sm inline-flex items-center justify-center text-[var(--uo-text-muted)] hover:text-[var(--uo-text-primary)] hover:bg-[var(--uo-bg-muted)] shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Two-Pane Body: Left Image Queue + Right Editable Extracted Entries */}
        <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-12 divide-y md:divide-y-0 md:divide-x divide-[var(--uo-border)] overflow-hidden">
          {/* Left: Multi-Image Dropzone & Queue (5 cols) */}
          <div className="md:col-span-5 p-4 flex flex-col gap-3 min-h-0 overflow-y-auto bg-[var(--uo-bg-subtle)]">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files) void enqueueFiles(e.target.files);
                e.target.value = "";
              }}
            />

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                if (e.dataTransfer.files) void enqueueFiles(e.dataTransfer.files);
              }}
              onClick={() => fileInputRef.current?.click()}
              className={`rounded-xl border border-dashed p-4 text-center cursor-pointer transition-colors ${
                dragOver
                  ? "border-[var(--uo-accent)] bg-[var(--uo-accent)]/8"
                  : "border-[var(--uo-border)] bg-[var(--uo-bg-surface)] hover:border-[var(--uo-accent)]/60"
              }`}
            >
              <div className="flex flex-col items-center gap-1.5">
                <ImagePlus className="w-5 h-5 text-[var(--uo-accent)]" />
                <span className="text-label-sm font-medium text-[var(--uo-text-primary)]">
                  {t("receipt.addImagesBtn")}
                </span>
                <span className="text-[11px] text-[var(--uo-text-muted)]">
                  {t("receipt.dropZoneHint")}
                </span>
              </div>
            </div>

            {/* Image Queue List */}
            {queue.length > 0 && (
              <div className="space-y-2">
                {queue.map((item) => (
                  <div
                    key={item.id}
                    className="p-2.5 rounded-lg border border-[var(--uo-border)] bg-[var(--uo-bg-surface)] flex items-start gap-2.5"
                  >
                    <img
                      src={item.receipt.dataUrl}
                      alt={item.receipt.name}
                      className="w-11 h-11 rounded-md object-cover border border-[var(--uo-border)] shrink-0 bg-[var(--uo-bg-muted)]"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="text-[12px] font-medium text-[var(--uo-text-primary)] truncate">
                        {item.receipt.name}
                      </div>
                      <div className="mt-1 flex items-center gap-1.5 text-[11px]">
                        {item.status === "queued" && (
                          <span className="text-[var(--uo-text-muted)]">
                            {t("receipt.status.queued")}
                          </span>
                        )}
                        {item.status === "scanning" && (
                          <span className="inline-flex items-center gap-1 text-[var(--uo-accent)]">
                            <Loader2 className="w-3 h-3 animate-spin" />
                            <span>{t("receipt.status.scanning")}</span>
                          </span>
                        )}
                        {item.status === "done" && (
                          <span className="inline-flex items-center gap-1 text-[#0F766E] dark:text-[#34D399]">
                            <CheckCircle2 className="w-3 h-3" />
                            <span>
                              {t("receipt.status.done", { count: item.foundCount })}
                            </span>
                          </span>
                        )}
                        {item.status === "error" && (
                          <span className="inline-flex items-center gap-1 text-[#DC2626] dark:text-[#F87171]">
                            <AlertCircle className="w-3 h-3 shrink-0" />
                            <span className="truncate">{t("receipt.status.error")}</span>
                          </span>
                        )}
                      </div>
                      {item.status === "error" && item.error && (
                        <div className="mt-1 text-[11px] leading-snug text-[#DC2626] dark:text-[#F87171] break-words">
                          {item.error}
                        </div>
                      )}
                    </div>
                    {item.status === "error" && (
                      <button
                        type="button"
                        onClick={() => handleRetryImage(item)}
                        title={t("receipt.retry")}
                        className="h-6 px-2 rounded-xs border border-[var(--uo-border)] text-[11px] text-[var(--uo-accent)] inline-flex items-center gap-1 shrink-0 hover:bg-[var(--uo-bg-muted)]"
                      >
                        <RotateCw className="w-3 h-3" />
                        <span>{t("receipt.retry")}</span>
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Right: Extracted Editable Entries (7 cols) */}
          <div className="md:col-span-7 p-4 flex flex-col min-h-0 overflow-y-auto bg-[var(--uo-bg-app)]">
            {drafts.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center px-6 py-12 text-label-sm text-[var(--uo-text-muted)]">
                {anyScanning ? (
                  <div className="flex flex-col items-center gap-2">
                    <Loader2 className="w-5 h-5 animate-spin text-[var(--uo-accent)]" />
                    <span>{t("quick.ocrRunning")}</span>
                  </div>
                ) : (
                  <span>{t("receipt.emptyResults")}</span>
                )}
              </div>
            ) : (
              <div className="space-y-2.5">
                {drafts.map((d) => {
                  const catList =
                    d.type === "income" ? book.categories.income : book.categories.expense;
                  const catOptions = Array.from(new Set([...catList, d.category])).map(
                    (c) => ({
                      value: c,
                      label: categoryLabel(c),
                      dotColor: getCategoryColor(c),
                    })
                  );

                  return (
                    <div
                      key={d.tempId}
                      className={`p-3 rounded-lg border transition-colors space-y-2 ${
                        d.selected
                          ? "border-[var(--uo-border)] bg-[var(--uo-bg-surface)]"
                          : "border-[var(--uo-border)] bg-[var(--uo-bg-subtle)] opacity-55"
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => updateDraft(d.tempId, { selected: !d.selected })}
                          className={`w-4 h-4 rounded-xs border flex items-center justify-center shrink-0 ${
                            d.selected
                              ? "bg-[var(--uo-accent)] border-[var(--uo-accent)] text-white"
                              : "border-[var(--uo-border)] bg-[var(--uo-bg-surface)]"
                          }`}
                        >
                          {d.selected && <Check className="w-3 h-3" />}
                        </button>

                        <input
                          type="text"
                          value={d.title}
                          onChange={(e) => updateDraft(d.tempId, { title: e.target.value })}
                          className="flex-1 min-w-0 h-7 px-2 rounded-xs border border-transparent hover:border-[var(--uo-border)] focus:border-[var(--uo-accent)] bg-transparent text-body-sm font-medium text-[var(--uo-text-primary)] outline-none"
                        />

                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          value={d.amount}
                          onChange={(e) => {
                            const n = Number.parseFloat(e.target.value);
                            if (Number.isFinite(n) && n > 0) {
                              updateDraft(d.tempId, { amount: n });
                            }
                          }}
                          className="w-24 h-7 px-2 rounded-xs border border-[var(--uo-border)] bg-[var(--uo-bg-subtle)] text-right font-mono text-label-sm tabular-nums font-semibold text-[var(--uo-text-primary)] outline-none focus:border-[var(--uo-accent)]"
                        />

                        <button
                          type="button"
                          onClick={() => removeDraft(d.tempId)}
                          aria-label={t("action.delete")}
                          className="w-6 h-6 rounded-xs inline-flex items-center justify-center text-[var(--uo-text-muted)] hover:text-[#DC2626]"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="pl-6 flex flex-wrap items-center gap-2">
                        <LedgerSelect
                          compact
                          value={d.category}
                          options={catOptions}
                          onChange={(val) => updateDraft(d.tempId, { category: val })}
                          className="w-36"
                        />

                        <input
                          type="date"
                          value={d.date}
                          onChange={(e) => updateDraft(d.tempId, { date: e.target.value })}
                          className="h-8 px-2 rounded-sm border border-[var(--uo-border)] bg-[var(--uo-bg-surface)] text-[11px] font-mono tabular-nums text-[var(--uo-text-primary)] outline-none focus:border-[var(--uo-accent)]"
                        />

                        {book.modules.reimburse && d.type === "expense" && (
                          <button
                            type="button"
                            onClick={() =>
                              updateDraft(d.tempId, {
                                reimburseStatus:
                                  d.reimburseStatus === "pending" ? "none" : "pending",
                              })
                            }
                            className={`h-8 px-2.5 rounded-sm border text-[11px] font-medium whitespace-nowrap ${
                              d.reimburseStatus === "pending"
                                ? "border-[#B45309] bg-[#B45309]/10 text-[#B45309] dark:text-[#FBBF24]"
                                : "border-[var(--uo-border)] bg-[var(--uo-bg-surface)] text-[var(--uo-text-secondary)]"
                            }`}
                          >
                            {d.reimburseStatus === "pending"
                              ? `✓ ${reimburseLabel("pending")}`
                              : reimburseLabel("pending")}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-[var(--uo-border)] bg-[var(--uo-bg-subtle)] flex items-center justify-between gap-3 shrink-0">
          <span className="text-[12px] text-[var(--uo-text-muted)] tabular-nums">
            {queue.length > 0 && `${queue.length} 张图片 · ${drafts.length} 笔明细`}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-8 px-3.5 rounded-sm border border-[var(--uo-border)] bg-[var(--uo-bg-surface)] text-label-sm text-[var(--uo-text-primary)] hover:bg-[var(--uo-bg-muted)] whitespace-nowrap"
            >
              {t("action.cancel")}
            </button>
            <button
              type="button"
              disabled={selectedDrafts.length === 0}
              onClick={handleConfirmAll}
              className="h-8 px-4 rounded-sm bg-[var(--uo-accent)] text-white text-label-sm font-medium hover:opacity-90 disabled:opacity-45 whitespace-nowrap"
            >
              {t("receipt.confirmAll", {
                count: selectedDrafts.length,
                total: formatMoney(totalSelected, book.currency),
              })}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
