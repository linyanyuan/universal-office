import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Plus, Search, Star, X } from "lucide-react";
import { SettingsPillButton } from "@/components/settings/SettingsPrimitives";
import { useT } from "@/i18n";
import type { FetchedModelInfo } from "@/services/tauriBridge";

export interface ModelPickerModalProps {
  open: boolean;
  providerName: string;
  source: string;
  fetchedModels: FetchedModelInfo[];
  selectedModels: string[];
  defaultModel: string;
  onClose: () => void;
  onConfirm: (models: string[], defaultModel: string) => void;
}

function formatContextWindow(tokens?: number | null): string | null {
  if (!tokens || tokens <= 0) return null;
  if (tokens >= 1_000_000) {
    return `${(tokens / 1_000_000).toFixed(tokens % 1_000_000 === 0 ? 0 : 1)}M`;
  }
  if (tokens >= 1_000) {
    return `${Math.round(tokens / 1_000)}K`;
  }
  return String(tokens);
}

function resolveGroupName(model: FetchedModelInfo, otherGroupLabel: string): string {
  const owner = model.ownedBy?.trim().toLowerCase();
  if (owner && owner !== "system" && owner !== "organization-owner" && owner !== "library") {
    return owner;
  }
  const id = model.id.toLowerCase();
  if (id.includes("/")) {
    return id.split("/")[0];
  }
  if (id.startsWith("gpt-") || id.startsWith("o1") || id.startsWith("o3") || id.startsWith("o4")) {
    return "openai";
  }
  if (id.startsWith("claude")) return "anthropic";
  if (id.startsWith("gemini") || id.startsWith("gemma")) return "google";
  if (id.startsWith("deepseek")) return "deepseek";
  if (id.startsWith("qwen") || id.startsWith("qwq")) return "qwen";
  if (id.startsWith("glm")) return "zhipu";
  if (id.startsWith("moonshot") || id.startsWith("kimi")) return "moonshot";
  if (id.startsWith("llama")) return "meta";
  return otherGroupLabel;
}

function formatSourceLabel(source: string, fallbackLabel: string): string {
  switch (source) {
    case "ollama_tags":
      return "Ollama /api/tags";
    case "openai_models":
      return "OpenAI /models";
    case "google_models":
      return "Gemini /models";
    case "anthropic_models":
      return "Anthropic /models";
    default:
      return source || fallbackLabel;
  }
}

export function ModelPickerModal({
  open,
  providerName,
  source,
  fetchedModels,
  selectedModels,
  defaultModel,
  onClose,
  onConfirm,
}: ModelPickerModalProps) {
  const { t } = useT();
  const [search, setSearch] = useState("");
  const [selectedSet, setSelectedSet] = useState<Set<string>>(() => new Set(selectedModels));
  const [pickedDefault, setPickedDefault] = useState<string>(defaultModel);
  const [customModelInput, setCustomModelInput] = useState("");
  const [customAdded, setCustomAdded] = useState<FetchedModelInfo[]>([]);

  const otherGroupLabel = t("settings.ai.pickerOtherGroup");
  const configuredOwnerLabel = t("settings.ai.pickerConfiguredOwner");
  const manualOwnerLabel = t("settings.ai.pickerManualOwner");

  useEffect(() => {
    if (open) {
      setSearch("");
      setSelectedSet(new Set(selectedModels));
      setPickedDefault(defaultModel);
      setCustomModelInput("");
      setCustomAdded([]);
    }
  }, [open, selectedModels, defaultModel]);

  const allModels = useMemo(() => {
    const map = new Map<string, FetchedModelInfo>();
    for (const m of fetchedModels) {
      map.set(m.id, m);
    }
    for (const m of customAdded) {
      if (!map.has(m.id)) map.set(m.id, m);
    }
    for (const id of selectedModels) {
      if (id && !map.has(id)) {
        map.set(id, { id, ownedBy: configuredOwnerLabel });
      }
    }
    return Array.from(map.values());
  }, [fetchedModels, customAdded, selectedModels, configuredOwnerLabel]);

  const filteredModels = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return allModels;
    return allModels.filter(
      (m) =>
        m.id.toLowerCase().includes(q) ||
        (m.name && m.name.toLowerCase().includes(q)) ||
        (m.ownedBy && m.ownedBy.toLowerCase().includes(q))
    );
  }, [allModels, search]);

  const groupedModels = useMemo(() => {
    const groups = new Map<string, FetchedModelInfo[]>();
    for (const m of filteredModels) {
      const group = resolveGroupName(m, otherGroupLabel);
      const bucket = groups.get(group);
      if (bucket) {
        bucket.push(m);
      } else {
        groups.set(group, [m]);
      }
    }
    return Array.from(groups.entries()).sort(([a], [b]) => {
      if (a === otherGroupLabel) return 1;
      if (b === otherGroupLabel) return -1;
      return a.localeCompare(b);
    });
  }, [filteredModels, otherGroupLabel]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open || typeof document === "undefined") return null;

  const toggleModel = (id: string) => {
    setSelectedSet((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
        if (pickedDefault === id) {
          const firstRemaining = Array.from(next)[0] ?? "";
          setPickedDefault(firstRemaining);
        }
      } else {
        next.add(id);
        if (!pickedDefault) {
          setPickedDefault(id);
        }
      }
      return next;
    });
  };

  const handleSetDefault = (id: string) => {
    setSelectedSet((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
    setPickedDefault(id);
  };

  const handleSelectAllFiltered = () => {
    setSelectedSet((prev) => {
      const next = new Set(prev);
      for (const m of filteredModels) {
        next.add(m.id);
      }
      if (!pickedDefault && filteredModels.length > 0) {
        setPickedDefault(filteredModels[0].id);
      }
      return next;
    });
  };

  const handleClearAll = () => {
    setSelectedSet(new Set());
    setPickedDefault("");
  };

  const handleAddCustom = () => {
    const id = customModelInput.trim();
    if (!id) return;
    if (!allModels.some((m) => m.id === id)) {
      setCustomAdded((prev) => [{ id, ownedBy: manualOwnerLabel }, ...prev]);
    }
    setSelectedSet((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
    if (!pickedDefault) {
      setPickedDefault(id);
    }
    setCustomModelInput("");
  };

  const handleConfirm = () => {
    const ordered = Array.from(selectedSet);
    const resolvedDefault =
      pickedDefault && selectedSet.has(pickedDefault)
        ? pickedDefault
        : ordered[0] ?? defaultModel;
    if (resolvedDefault && !ordered.includes(resolvedDefault)) {
      ordered.unshift(resolvedDefault);
    }
    onConfirm(ordered, resolvedDefault);
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      onClick={onClose}
      className="fixed inset-0 z-[75] bg-black/40 backdrop-blur-[1px] flex items-end sm:items-center justify-center sm:px-4 sm:py-6"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{ backgroundColor: "var(--uo-bg-surface)" }}
        className="w-full sm:max-w-xl max-h-[88dvh] sm:max-h-[82vh] rounded-t-2xl sm:rounded-2xl border-t sm:border border-light-outline-variant dark:border-dark-outline-variant shadow-2xl flex flex-col overflow-hidden pb-[env(safe-area-inset-bottom,0px)] animate-fade-slide"
      >
        {/* Mobile Sheet Handle */}
        <div className="sm:hidden pt-2.5 pb-0.5 flex justify-center shrink-0">
          <span
            aria-hidden="true"
            className="w-9 h-1 rounded-full bg-light-outline-variant dark:bg-dark-outline-variant"
          />
        </div>

        {/* Header */}
        <div className="px-4 sm:px-6 py-3.5 sm:py-4 border-b border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-[16px] sm:text-[17px] leading-[22px] sm:leading-[23px] font-semibold tracking-[-0.01em] text-light-on-surface dark:text-dark-on-surface truncate">
              {t("settings.ai.pickerTitle", { name: providerName })}
            </h3>
            <div className="text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant mt-0.5 flex items-center flex-wrap gap-x-2 gap-y-0.5">
              <span>{t("settings.ai.pickerFetchedCount", { count: fetchedModels.length })}</span>
              <span className="font-mono text-[11.5px] opacity-80">
                ({formatSourceLabel(source, t("settings.ai.pickerRemoteSource"))})
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("settings.ai.pickerCloseAria")}
            className="w-8 h-8 rounded-full flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Search & Bulk Actions */}
        <div className="px-4 sm:px-6 py-3 border-b border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low/75 dark:bg-dark-surface-container-low/75 flex flex-col gap-2.5">
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-light-outline dark:text-dark-outline pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("settings.ai.pickerSearchPlaceholder")}
              className="w-full h-[34px] pl-8 pr-8 rounded-full bg-light-surface dark:bg-dark-surface-container-low border border-[#E2E2E2] dark:border-dark-outline-variant text-[13px] text-light-on-surface dark:text-dark-on-surface placeholder:text-light-outline dark:placeholder:text-dark-outline focus:outline-none focus:border-office-blue dark:focus:border-dark-primary transition-colors"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-light-outline hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                onClick={handleSelectAllFiltered}
                className="h-[28px] px-3 rounded-full border border-[#E2E2E2] dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface-container-low hover:bg-light-surface-container dark:hover:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface font-medium whitespace-nowrap shrink-0 transition-colors"
              >
                {t("settings.ai.pickerSelectFiltered", { count: filteredModels.length })}
              </button>
              <button
                type="button"
                onClick={handleClearAll}
                className="h-[28px] px-3 rounded-full border border-[#E2E2E2] dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface-container-low hover:border-light-error/50 hover:text-light-error dark:hover:text-dark-error text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-nowrap shrink-0 transition-colors"
              >
                {t("settings.ai.pickerClearSelection")}
              </button>
            </div>
            <span className="font-mono text-[12px] tabular-nums text-office-blue dark:text-dark-primary font-medium whitespace-nowrap shrink-0">
              {t("settings.ai.pickerSelectedCount", { count: selectedSet.size })}
            </span>
          </div>
        </div>

        {/* Grouped Model List */}
        <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-3 flex flex-col gap-4">
          {groupedModels.length === 0 ? (
            <div className="py-10 text-center text-[13.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {t("settings.ai.pickerNoMatch", { query: search })}
            </div>
          ) : (
            groupedModels.map(([group, models]) => (
              <div key={group} className="flex flex-col gap-1.5">
                <div className="px-1 text-[11.5px] font-mono uppercase tracking-wide text-light-outline dark:text-dark-outline flex items-center justify-between">
                  <span>{group}</span>
                  <span className="tabular-nums">{models.length}</span>
                </div>
                <div className="flex flex-col gap-1.5">
                  {models.map((m) => {
                    const checked = selectedSet.has(m.id);
                    const isDefault = pickedDefault === m.id;
                    const ctxLabel = formatContextWindow(m.contextWindow);
                    return (
                      <div
                        key={m.id}
                        onClick={() => toggleModel(m.id)}
                        className={`px-3 py-2.5 rounded-xl border cursor-pointer flex items-center justify-between gap-2 transition-colors ${
                          checked
                            ? "bg-light-surface-container-high/70 dark:bg-dark-surface-container-high/70 border-office-blue/45 dark:border-dark-primary/50"
                            : "bg-light-surface dark:bg-dark-surface-container-low/60 border-light-outline-variant/85 dark:border-dark-outline-variant/80 hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-low"
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          <span
                            className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors ${
                              checked
                                ? "bg-office-blue border-office-blue text-white"
                                : "border-[#D0D0D5] dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface"
                            }`}
                          >
                            {checked && <Check className="w-3 h-3" />}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="font-mono text-[12.5px] text-light-on-surface dark:text-dark-on-surface truncate">
                              {m.id}
                            </div>
                            {((m.name && m.name !== m.id) || ctxLabel || m.sizeLabel) && (
                              <div className="flex items-center flex-wrap gap-1.5 mt-0.5">
                                {m.name && m.name !== m.id && (
                                  <span className="text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                                    {m.name}
                                  </span>
                                )}
                                {ctxLabel && (
                                  <span className="px-1.5 py-0.2 rounded-full bg-light-surface-container dark:bg-dark-surface-container font-mono text-[10px] text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-nowrap shrink-0">
                                    {ctxLabel}
                                  </span>
                                )}
                                {m.sizeLabel && (
                                  <span className="px-1.5 py-0.2 rounded-full bg-light-surface-container dark:bg-dark-surface-container font-mono text-[10px] text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-nowrap shrink-0">
                                    {m.sizeLabel}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleSetDefault(m.id);
                          }}
                          title={
                            isDefault
                              ? t("settings.ai.currentDefaultModel")
                              : t("settings.ai.setAsDefaultModel")
                          }
                          className={`h-[26px] px-2.5 rounded-full text-[11.5px] flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
                            isDefault
                              ? "bg-office-blue text-white font-medium"
                              : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container"
                          }`}
                        >
                          <Star
                            className={`w-3 h-3 ${isDefault ? "fill-current" : ""}`}
                          />
                          <span>
                            {isDefault
                              ? t("settings.ai.pickerDefaultShort")
                              : t("settings.ai.pickerSetDefaultShort")}
                          </span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>

        {/* Manual Custom Model Input */}
        <div className="px-4 sm:px-6 py-3 border-t border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low/75 dark:bg-dark-surface-container-low/75 flex items-center gap-2">
          <input
            type="text"
            value={customModelInput}
            onChange={(e) => setCustomModelInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleAddCustom();
              }
            }}
            placeholder={t("settings.ai.pickerManualPlaceholder")}
            className="flex-1 min-w-0 h-[34px] px-3 rounded-lg bg-light-surface dark:bg-dark-surface-container-low border border-[#E2E2E2] dark:border-dark-outline-variant font-mono text-[12.5px] text-light-on-surface dark:text-dark-on-surface placeholder:text-light-outline dark:placeholder:text-dark-outline focus:outline-none focus:border-office-blue dark:focus:border-dark-primary transition-colors"
          />
          <SettingsPillButton
            onClick={handleAddCustom}
            disabled={!customModelInput.trim()}
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{t("common.add")}</span>
          </SettingsPillButton>
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-6 py-3.5 border-t border-light-outline-variant dark:border-dark-outline-variant flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
          <div className="text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate min-w-0">
            {t("settings.ai.pickerDefaultLabel")}
            <span className="font-mono text-light-on-surface dark:text-dark-on-surface">
              {pickedDefault || t("settings.ai.pickerUnassigned")}
            </span>
          </div>
          <div className="flex items-center justify-end gap-2 shrink-0">
            <SettingsPillButton onClick={onClose}>
              {t("common.cancel")}
            </SettingsPillButton>
            <SettingsPillButton
              variant="primary"
              onClick={handleConfirm}
              disabled={selectedSet.size === 0}
            >
              {t("settings.ai.pickerApplyBtn", { count: selectedSet.size })}
            </SettingsPillButton>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
