import { type FormEvent, type JSX, useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";
import {
  Ban,
  Building2,
  Check,
  Plus,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import {
  UNIT_TYPE_PRESETS,
  unitProfileStore,
  useUnitProfile,
} from "../profileStore";
import type { UnitType } from "../types";

export interface UnitProfileDrawerProps {
  open: boolean;
  isEn: boolean;
  isMobile: boolean;
  onClose: () => void;
  onNotify?: (
    msg: string,
    variant?: "info" | "success" | "warning" | "error"
  ) => void;
}

type DrawerTab = "header" | "banned" | "prefs";

export function UnitProfileDrawer({
  open,
  isEn,
  isMobile,
  onClose,
  onNotify,
}: UnitProfileDrawerProps): JSX.Element | null {
  const tr = (zh: string, en: string) => (isEn ? en : zh);
  const profile = useUnitProfile();
  const idPrefix = useId();

  const [activeTab, setActiveTab] = useState<DrawerTab>("header");

  // Tab 1: Header defaults form state
  const [unitType, setUnitType] = useState<UnitType>(profile.unitType);
  const [unitName, setUnitName] = useState(profile.unitName);
  const [defaultHeader, setDefaultHeader] = useState(profile.defaultHeader);
  const [defaultDocNoPrefix, setDefaultDocNoPrefix] = useState(
    profile.defaultDocNoPrefix
  );
  const [defaultSigner, setDefaultSigner] = useState(profile.defaultSigner);
  const [defaultPrintInfo, setDefaultPrintInfo] = useState(
    profile.defaultPrintInfo
  );
  const [jianfuCheckEnabled, setJianfuCheckEnabled] = useState(
    profile.jianfuCheckEnabled
  );
  const [savingHeader, setSavingHeader] = useState(false);

  // Tab 2: Inline add banned term form state
  const [newTerm, setNewTerm] = useState("");
  const [newReplacement, setNewReplacement] = useState("");
  const [newLevel, setNewLevel] = useState<"banned" | "caution">("banned");

  // Tab 3: Inline add preference form state
  const [newPref, setNewPref] = useState("");

  useEffect(() => {
    if (!open) return;
    setUnitType(profile.unitType);
    setUnitName(profile.unitName);
    setDefaultHeader(profile.defaultHeader);
    setDefaultDocNoPrefix(profile.defaultDocNoPrefix);
    setDefaultSigner(profile.defaultSigner);
    setDefaultPrintInfo(profile.defaultPrintInfo);
    setJianfuCheckEnabled(profile.jianfuCheckEnabled);
  }, [open, profile]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || document.body.dataset.shortcutRecording === "true") {
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open || typeof document === "undefined") {
    return null;
  }

  const activePreset =
    UNIT_TYPE_PRESETS.find((item) => item.id === unitType) ??
    UNIT_TYPE_PRESETS[0];

  const handleUnitTypeChange = (nextType: UnitType) => {
    setUnitType(nextType);
    const preset = UNIT_TYPE_PRESETS.find((item) => item.id === nextType);
    if (preset) {
      setJianfuCheckEnabled(preset.jianfuDefault);
    }
  };

  const handleSaveHeader = async (e: FormEvent) => {
    e.preventDefault();
    setSavingHeader(true);
    try {
      await unitProfileStore.update({
        unitType,
        unitName: unitName.trim(),
        defaultHeader: defaultHeader.trim(),
        defaultDocNoPrefix: defaultDocNoPrefix.trim(),
        defaultSigner: defaultSigner.trim(),
        defaultPrintInfo: defaultPrintInfo.trim(),
        jianfuCheckEnabled,
      });
      onNotify?.(tr("单位档案已保存", "Unit profile saved"), "success");
    } finally {
      setSavingHeader(false);
    }
  };

  const handleAddTerm = async (e: FormEvent) => {
    e.preventDefault();
    const cleanedTerm = newTerm.trim();
    if (!cleanedTerm) return;
    const duplicate = profile.bannedTerms.some(
      (item) => item.term.trim() === cleanedTerm
    );
    if (duplicate) {
      onNotify?.(
        tr("该词条已在词表中", "Term already exists in list"),
        "warning"
      );
      return;
    }
    await unitProfileStore.addBannedTerm({
      term: cleanedTerm,
      replacement: newReplacement.trim() || undefined,
      level: newLevel,
    });
    setNewTerm("");
    setNewReplacement("");
    setNewLevel("banned");
    onNotify?.(tr("已添加词条", "Term added"), "success");
  };

  const handleRemoveTerm = async (id: string) => {
    await unitProfileStore.removeBannedTerm(id);
    onNotify?.(tr("已移除词条", "Term removed"), "info");
  };

  const handleAddPreference = async (e: FormEvent) => {
    e.preventDefault();
    const cleaned = newPref.trim();
    if (!cleaned) return;
    if (profile.writingPreferences.includes(cleaned)) {
      onNotify?.(
        tr("该偏好规则已存在", "Preference rule already exists"),
        "warning"
      );
      return;
    }
    await unitProfileStore.addPreference(cleaned);
    setNewPref("");
    onNotify?.(tr("已添加写作偏好", "Preference added"), "success");
  };

  const handleRemovePreference = async (idx: number) => {
    await unitProfileStore.removePreference(idx);
    onNotify?.(tr("已移除写作偏好", "Preference removed"), "info");
  };

  const inputStyle: React.CSSProperties = {
    width: "100%",
    minHeight: 38,
    padding: "7px 11px",
    borderRadius: 8,
    border: "1px solid var(--edge)",
    background: "var(--paper)",
    color: "var(--ink)",
    fontSize: 14,
    lineHeight: 1.4,
  };

  const labelStyle: React.CSSProperties = {
    display: "block",
    fontSize: 13,
    fontWeight: 500,
    color: "var(--muted)",
    marginBottom: 6,
  };

  const tabs: Array<{
    id: DrawerTab;
    label: string;
    icon: JSX.Element;
  }> = [
    {
      id: "header",
      label: tr("默认版头", "Default Header"),
      icon: <Building2 size={16} />,
    },
    {
      id: "banned",
      label: tr("禁用词表", "Banned Terms"),
      icon: <Ban size={16} />,
    },
    {
      id: "prefs",
      label: tr("写作偏好", "Preferences"),
      icon: <SlidersHorizontal size={16} />,
    },
  ];

  const drawerNode = (
    <div
      className={`od-root od-portal-layer od-modal-backdrop${isMobile ? " od-is-mobile od-mobile-sheet-backdrop" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-label={tr("单位档案", "Unit Profile")}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 80,
        background: "rgba(15, 23, 42, 0.38)",
        display: "flex",
        flexDirection: "row",
        alignItems: isMobile ? "flex-end" : "stretch",
        justifyContent: isMobile ? "center" : "flex-end",
        padding: 0,
      }}
    >
      <aside
        className={isMobile ? "od-mobile-sheet" : "od-drawer"}
        onClick={(e) => e.stopPropagation()}
        style={
          isMobile
            ? {
                width: "100%",
                maxWidth: 560,
                height: "86vh",
                maxHeight: "86vh",
                display: "flex",
                flexDirection: "column",
                borderRadius: "20px 20px 0 0",
                borderTop: "1px solid var(--edge)",
                background: "var(--elevated)",
                color: "var(--ink)",
                boxShadow: "var(--od-shadow)",
                overflow: "hidden",
                paddingBottom: "max(12px, env(safe-area-inset-bottom, 0px))",
              }
            : {
                width: "min(480px, 100vw)",
                maxWidth: 480,
                height: "100%",
                display: "flex",
                flexDirection: "column",
                borderLeft: "1px solid var(--edge)",
                background: "var(--elevated)",
                color: "var(--ink)",
                boxShadow: "var(--od-shadow)",
                overflow: "hidden",
              }
        }
      >
        {isMobile && (
          <div
            style={{
              width: 36,
              height: 4,
              borderRadius: 999,
              background: "var(--edge)",
              margin: "10px auto 2px",
              flex: "none",
            }}
          />
        )}

        {/* Drawer Header */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            padding: "14px 18px",
            borderBottom: "1px solid var(--edge)",
            flex: "none",
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
            <h2
              style={{
                margin: 0,
                fontSize: 16,
                fontWeight: 600,
                color: "var(--ink)",
                lineHeight: 1.35,
              }}
            >
              {tr("单位档案", "Unit Profile")}
            </h2>
            <span style={{ fontSize: 13, color: "var(--muted)" }}>
              {tr(
                "仅保存在本机，自动服务于默认红头、校对与 AI 写作",
                "Stored locally for default headers, proofreading, and AI drafting"
              )}
            </span>
          </div>

          <button
            type="button"
            aria-label={tr("关闭", "Close")}
            onClick={onClose}
            style={{
              minWidth: 32,
              minHeight: 32,
              padding: 4,
              borderRadius: 8,
              color: "var(--muted)",
              flex: "none",
            }}
          >
            <X size={16} />
          </button>
        </div>

        {/* 3 Clean Tabs */}
        <div
          role="tablist"
          aria-label={tr("单位档案分类", "Unit profile sections")}
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(3, 1fr)",
            gap: 6,
            padding: "10px 16px",
            borderBottom: "1px solid var(--edge)",
            background: "var(--gray)",
            flex: "none",
          }}
        >
          {tabs.map((tab) => {
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setActiveTab(tab.id)}
                style={{
                  minHeight: 36,
                  padding: "6px 8px",
                  borderRadius: 8,
                  fontSize: 13,
                  fontWeight: selected ? 600 : 500,
                  background: selected ? "var(--paper)" : "transparent",
                  color: selected ? "var(--ink)" : "var(--muted)",
                  border: selected
                    ? "1px solid var(--edge)"
                    : "1px solid transparent",
                  gap: 6,
                }}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Tab Body */}
        <div
          style={{
            flex: 1,
            minHeight: 0,
            overflowY: "auto",
            padding: "16px 18px 20px",
          }}
        >
          {activeTab === "header" && (
            <form
              onSubmit={handleSaveHeader}
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 14,
              }}
            >
              <div>
                <label htmlFor={`${idPrefix}-unit-type`} style={labelStyle}>
                  {tr("单位类型", "Unit Type")}
                </label>
                <select
                  id={`${idPrefix}-unit-type`}
                  value={unitType}
                  onChange={(e) =>
                    handleUnitTypeChange(e.target.value as UnitType)
                  }
                  style={{
                    ...inputStyle,
                    cursor: "pointer",
                  }}
                >
                  {UNIT_TYPE_PRESETS.map((preset) => (
                    <option
                      key={preset.id}
                      value={preset.id}
                      style={{
                        background: "var(--elevated)",
                        color: "var(--ink)",
                      }}
                    >
                      {isEn ? preset.en : preset.zh}
                    </option>
                  ))}
                </select>
                {activePreset && (
                  <p
                    style={{
                      margin: "6px 0 0",
                      fontSize: 13,
                      color: "var(--muted)",
                      lineHeight: 1.45,
                    }}
                  >
                    {isEn ? activePreset.descEn : activePreset.descZh}
                  </p>
                )}
              </div>

              <div>
                <label htmlFor={`${idPrefix}-unit-name`} style={labelStyle}>
                  {tr("单位名称", "Unit Name")}
                </label>
                <input
                  id={`${idPrefix}-unit-name`}
                  type="text"
                  value={unitName}
                  onChange={(e) => setUnitName(e.target.value)}
                  placeholder={tr(
                    "例如：清河市发展和改革委员会",
                    "e.g., Municipal Development Commission"
                  )}
                  style={inputStyle}
                />
              </div>

              <div>
                <label htmlFor={`${idPrefix}-header`} style={labelStyle}>
                  {tr("默认发文机关标志（红头）", "Default Red-Header Banner")}
                </label>
                <input
                  id={`${idPrefix}-header`}
                  type="text"
                  value={defaultHeader}
                  onChange={(e) => setDefaultHeader(e.target.value)}
                  placeholder={tr(
                    "例如：清河市发展和改革委员会文件",
                    "e.g., Municipal Development Commission Document"
                  )}
                  style={inputStyle}
                />
              </div>

              <div>
                <label htmlFor={`${idPrefix}-docno`} style={labelStyle}>
                  {tr("默认发文字号代字", "Default Document No. Prefix")}
                </label>
                <input
                  id={`${idPrefix}-docno`}
                  type="text"
                  value={defaultDocNoPrefix}
                  onChange={(e) => setDefaultDocNoPrefix(e.target.value)}
                  placeholder={tr("例如：清发改发", "e.g., 清发改发")}
                  style={inputStyle}
                />
              </div>

              <div>
                <label htmlFor={`${idPrefix}-signer`} style={labelStyle}>
                  {tr("默认发文机关署名", "Default Signer")}
                </label>
                <input
                  id={`${idPrefix}-signer`}
                  type="text"
                  value={defaultSigner}
                  onChange={(e) => setDefaultSigner(e.target.value)}
                  placeholder={tr(
                    "例如：清河市发展和改革委员会",
                    "e.g., Municipal Development Commission"
                  )}
                  style={inputStyle}
                />
              </div>

              <div>
                <label htmlFor={`${idPrefix}-print`} style={labelStyle}>
                  {tr("默认版记印发机关", "Default Colophon Print Info")}
                </label>
                <input
                  id={`${idPrefix}-print`}
                  type="text"
                  value={defaultPrintInfo}
                  onChange={(e) => setDefaultPrintInfo(e.target.value)}
                  placeholder={tr(
                    "例如：清河市发展和改革委员会办公室",
                    "e.g., General Office of Municipal Commission"
                  )}
                  style={inputStyle}
                />
              </div>

              <label
                htmlFor={`${idPrefix}-jianfu`}
                style={{
                  display: "flex",
                  alignItems: "flex-start",
                  gap: 10,
                  padding: "10px 12px",
                  borderRadius: 10,
                  border: "1px solid var(--edge)",
                  background: "var(--paper)",
                  cursor: "pointer",
                }}
              >
                <input
                  id={`${idPrefix}-jianfu`}
                  type="checkbox"
                  checked={jianfuCheckEnabled}
                  onChange={(e) => setJianfuCheckEnabled(e.target.checked)}
                  style={{
                    width: 16,
                    height: 16,
                    marginTop: 3,
                    accentColor: "var(--blue)",
                    flex: "none",
                    cursor: "pointer",
                  }}
                />
                <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                  <span style={{ fontSize: 14, fontWeight: 500, color: "var(--ink)" }}>
                    {tr("启用基层减负合规自检", "Enable Burden-Reduction Checks")}
                  </span>
                  <span style={{ fontSize: 13, color: "var(--muted)", lineHeight: 1.45 }}>
                    {tr(
                      "在本地校对中提示重复留痕、层层加码与超长篇幅风险",
                      "Flag redundant reporting requirements and excessive length during local proofreading"
                    )}
                  </span>
                </span>
              </label>

              <div style={{ paddingTop: 4 }}>
                <button
                  type="submit"
                  className="od-action"
                  disabled={savingHeader}
                  style={{
                    width: "100%",
                    minHeight: 38,
                    fontSize: 14,
                  }}
                >
                  <Check size={16} />
                  <span>
                    {savingHeader
                      ? tr("保存中…", "Saving…")
                      : tr("保存默认版头设置", "Save Header Defaults")}
                  </span>
                </button>
              </div>
            </form>
          )}

          {activeTab === "banned" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              <form
                onSubmit={handleAddTerm}
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 10,
                  padding: 12,
                  borderRadius: 10,
                  border: "1px solid var(--edge)",
                  background: "var(--gray)",
                }}
              >
                <div style={{ fontSize: 13, fontWeight: 600, color: "var(--ink)" }}>
                  {tr("新增禁用或慎用词条", "Add Banned or Caution Term")}
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr",
                    gap: 8,
                  }}
                >
                  <input
                    type="text"
                    value={newTerm}
                    onChange={(e) => setNewTerm(e.target.value)}
                    placeholder={tr("原词（必填）", "Term (required)")}
                    aria-label={tr("禁用原词", "Term")}
                    style={inputStyle}
                  />
                  <input
                    type="text"
                    value={newReplacement}
                    onChange={(e) => setNewReplacement(e.target.value)}
                    placeholder={tr("建议替换为（可选）", "Replacement (optional)")}
                    aria-label={tr("建议替换词", "Replacement")}
                    style={inputStyle}
                  />
                </div>

                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                  }}
                >
                  <div
                    style={{
                      display: "inline-flex",
                      borderRadius: 8,
                      border: "1px solid var(--edge)",
                      background: "var(--paper)",
                      padding: 2,
                      gap: 2,
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => setNewLevel("banned")}
                      style={{
                        minHeight: 30,
                        padding: "3px 10px",
                        borderRadius: 6,
                        fontSize: 13,
                        fontWeight: newLevel === "banned" ? 600 : 400,
                        background:
                          newLevel === "banned"
                            ? "var(--od-err-bg)"
                            : "transparent",
                        color:
                          newLevel === "banned"
                            ? "var(--od-err)"
                            : "var(--muted)",
                      }}
                    >
                      {tr("禁用", "Banned")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setNewLevel("caution")}
                      style={{
                        minHeight: 30,
                        padding: "3px 10px",
                        borderRadius: 6,
                        fontSize: 13,
                        fontWeight: newLevel === "caution" ? 600 : 400,
                        background:
                          newLevel === "caution"
                            ? "var(--od-warn-bg)"
                            : "transparent",
                        color:
                          newLevel === "caution"
                            ? "var(--od-warn)"
                            : "var(--muted)",
                      }}
                    >
                      {tr("慎用", "Caution")}
                    </button>
                  </div>

                  <button
                    type="submit"
                    className="od-action"
                    disabled={!newTerm.trim()}
                    style={{
                      minHeight: 34,
                      padding: "6px 14px",
                      fontSize: 13,
                    }}
                  >
                    <Plus size={16} />
                    <span>{tr("添加", "Add")}</span>
                  </button>
                </div>
              </form>

              {profile.bannedTerms.length === 0 ? (
                <div
                  style={{
                    padding: "28px 16px",
                    textAlign: "center",
                    borderRadius: 10,
                    border: "1px dashed var(--edge)",
                    color: "var(--muted)",
                    fontSize: 13,
                    lineHeight: 1.55,
                  }}
                >
                  {tr(
                    "暂无自定义禁用词。添加后，本地校对与 AI 写作将自动避开这些表述。",
                    "No custom terms yet. Added terms are automatically checked during proofreading and AI writing."
                  )}
                </div>
              ) : (
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    borderRadius: 10,
                    border: "1px solid var(--edge)",
                    background: "var(--paper)",
                    overflow: "hidden",
                  }}
                >
                  {profile.bannedTerms.map((item, idx) => {
                    const isBanned = item.level === "banned";
                    return (
                      <div
                        key={item.id}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 10,
                          padding: "10px 12px",
                          borderBottom:
                            idx < profile.bannedTerms.length - 1
                              ? "1px solid var(--edge)"
                              : "none",
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            flexDirection: "column",
                            gap: 3,
                            minWidth: 0,
                          }}
                        >
                          <div
                            style={{
                              display: "flex",
                              alignItems: "center",
                              flexWrap: "wrap",
                              gap: 8,
                            }}
                          >
                            <span
                              style={{
                                fontSize: 14,
                                fontWeight: 500,
                                color: "var(--ink)",
                                wordBreak: "break-word",
                              }}
                            >
                              {item.term}
                            </span>
                            <span
                              style={{
                                fontSize: 13,
                                fontWeight: 500,
                                color: isBanned
                                  ? "var(--od-err)"
                                  : "var(--od-warn)",
                              }}
                            >
                              {isBanned
                                ? tr("禁用", "Banned")
                                : tr("慎用", "Caution")}
                            </span>
                          </div>
                          {item.replacement && (
                            <span
                              style={{
                                fontSize: 13,
                                color: "var(--muted)",
                                wordBreak: "break-word",
                              }}
                            >
                              {tr("建议改用：", "Use instead: ")}
                              <span style={{ color: "var(--ink)" }}>
                                {item.replacement}
                              </span>
                            </span>
                          )}
                        </div>

                        <button
                          type="button"
                          aria-label={tr("删除词条", "Remove term")}
                          onClick={() => void handleRemoveTerm(item.id)}
                          style={{
                            minWidth: 32,
                            minHeight: 32,
                            padding: 4,
                            color: "var(--muted)",
                            flex: "none",
                          }}
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {activeTab === "prefs" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              <form
                onSubmit={handleAddPreference}
                style={{
                  display: "flex",
                  gap: 8,
                  alignItems: "center",
                }}
              >
                <input
                  type="text"
                  value={newPref}
                  onChange={(e) => setNewPref(e.target.value)}
                  placeholder={tr(
                    "输入行文偏好，例如：优先使用短句，数据保留一位小数",
                    "Add a writing preference, e.g., concise sentences"
                  )}
                  aria-label={tr("新增写作偏好", "Add writing preference")}
                  style={{ ...inputStyle, flex: 1 }}
                />
                <button
                  type="submit"
                  className="od-action"
                  disabled={!newPref.trim()}
                  style={{
                    minHeight: 38,
                    padding: "6px 14px",
                    fontSize: 13,
                    flex: "none",
                  }}
                >
                  <Plus size={16} />
                  <span>{tr("添加", "Add")}</span>
                </button>
              </form>

              {profile.writingPreferences.length === 0 ? (
                <div
                  style={{
                    padding: "28px 16px",
                    textAlign: "center",
                    borderRadius: 10,
                    border: "1px dashed var(--edge)",
                    color: "var(--muted)",
                    fontSize: 13,
                    lineHeight: 1.55,
                  }}
                >
                  {tr(
                    "暂无自定义写作偏好。添加后将作为本单位行文画像注入 AI 起草与润色。",
                    "No writing preferences yet. Added rules guide AI drafting and polishing."
                  )}
                </div>
              ) : (
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    borderRadius: 10,
                    border: "1px solid var(--edge)",
                    background: "var(--paper)",
                    overflow: "hidden",
                  }}
                >
                  {profile.writingPreferences.map((pref, idx) => (
                    <div
                      key={`${pref}-${idx}`}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 10,
                        padding: "10px 12px",
                        borderBottom:
                          idx < profile.writingPreferences.length - 1
                            ? "1px solid var(--edge)"
                            : "none",
                      }}
                    >
                      <span
                        style={{
                          fontSize: 14,
                          color: "var(--ink)",
                          lineHeight: 1.45,
                          wordBreak: "break-word",
                        }}
                      >
                        {pref}
                      </span>
                      <button
                        type="button"
                        aria-label={tr("移除偏好", "Remove preference")}
                        onClick={() => void handleRemovePreference(idx)}
                        style={{
                          minWidth: 32,
                          minHeight: 32,
                          padding: 4,
                          color: "var(--muted)",
                          flex: "none",
                        }}
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </aside>
    </div>
  );

  return createPortal(drawerNode, document.body);
}
