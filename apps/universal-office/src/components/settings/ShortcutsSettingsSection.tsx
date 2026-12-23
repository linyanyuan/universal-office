import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { LucideIcon } from "lucide-react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  Check,
  CheckCheck,
  ChevronDown,
  Code2,
  Columns2,
  Compass,
  FileDown,
  FilePlus,
  FolderSearch,
  History,
  Keyboard,
  Layers,
  ListTree,
  Maximize2,
  PanelLeft,
  Plus,
  PlusCircle,
  Replace,
  RotateCcw,
  Save,
  Search,
  Settings,
  Sparkles,
  Timer,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import {
  SettingsGroupHeading,
  SettingsPageHeader,
  SettingsPillButton,
  SettingsRow,
  SettingsToggle,
} from "@/components/settings/SettingsPrimitives";
import { useT } from "@/i18n";
import { pluginRuntime } from "@/runtime/pluginRuntime";
import {
  DEFAULT_ACTION_RING_SHORTCUT,
  MAX_RADIAL_SLOTS,
  MIN_RADIAL_SLOTS,
  findShortcutConflict,
  formatActiveModifiersForRecording,
  formatShortcutForDisplay,
  getAllShortcutDescriptors,
  getDefaultRadialSlotsForPlugin,
  getReservedShortcutReason,
  isBareModifierCombo,
  isValidGlobalShortcutCombo,
  normalizeKeyboardEventToCombo,
  resolveEffectiveActionRingTrigger,
  resolveEffectiveShortcut,
  resolveRadialSlotsForPlugin,
  type ShortcutCategory,
  type ShortcutDescriptor,
} from "@/runtime/shortcutRegistry";
import { useSettingsStore } from "@/stores/settingsStore";

type FilterCategory = "all" | ShortcutCategory;

const ICON_COMPONENTS: Record<string, LucideIcon> = {
  "file-plus": FilePlus,
  save: Save,
  search: Search,
  replace: Replace,
  "folder-search": FolderSearch,
  "panel-left": PanelLeft,
  "list-tree": ListTree,
  history: History,
  "code-2": Code2,
  "maximize-2": Maximize2,
  "columns-2": Columns2,
  x: X,
  "rotate-ccw": RotateCcw,
  "arrow-left-right": ArrowLeftRight,
  "plus-circle": PlusCircle,
  "file-down": FileDown,
  "check-check": CheckCheck,
  "trash-2": Trash2,
  timer: Timer,
  sparkles: Sparkles,
  settings: Settings,
  compass: Compass,
  layers: Layers,
  zap: Zap,
};

function renderCmdIcon(name: string | undefined, className: string) {
  const IconComp = (name && ICON_COMPONENTS[name]) || Zap;
  return <IconComp className={className} />;
}

interface CommandSlotPickerProps {
  value: string;
  onChange: (commandId: string) => void;
  descriptors: ShortcutDescriptor[];
  activePluginKey: string;
  pluginNames: Map<string, string>;
  keybindings: Record<string, string>;
  usedIds: Set<string>;
  isEn: boolean;
  ariaLabel: string;
}

function CommandSlotPicker({
  value,
  onChange,
  descriptors,
  activePluginKey,
  pluginNames,
  keybindings,
  usedIds,
  isEn,
  ariaLabel,
}: CommandSlotPickerProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [menuPos, setMenuPos] = useState<{
    top?: number;
    bottom?: number;
    left: number;
    width: number;
    maxHeight: number;
  }>({
    top: 0,
    left: 0,
    width: 280,
    maxHeight: 300,
  });

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);

  const selectedDesc = useMemo(
    () => descriptors.find((d) => d.id === value) ?? null,
    [descriptors, value]
  );

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (rect.bottom < 0 || rect.top > vh) {
      setOpen(false);
      return;
    }
    const width = Math.max(rect.width, 280);
    const estHeight = 320;
    const spaceBelow = vh - rect.bottom - 10;
    const spaceAbove = rect.top - 10;
    const openUp = spaceBelow < estHeight && spaceAbove > spaceBelow;
    const availableSpace = openUp ? spaceAbove : spaceBelow;
    const maxHeight = Math.max(110, Math.min(300, availableSpace));
    const left = Math.max(8, Math.min(rect.left, vw - width - 8));
    if (openUp) {
      setMenuPos({
        bottom: Math.max(8, vh - rect.top + 6),
        left,
        width,
        maxHeight,
      });
    } else {
      setMenuPos({
        top: rect.bottom + 6,
        left,
        width,
        maxHeight,
      });
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setSearch("");
    updatePosition();
    const focusTimer = requestAnimationFrame(() => {
      searchRef.current?.focus();
    });

    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    const handleReposition = () => updatePosition();

    window.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("resize", handleReposition);
    window.addEventListener("scroll", handleReposition, true);

    return () => {
      cancelAnimationFrame(focusTimer);
      window.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("resize", handleReposition);
      window.removeEventListener("scroll", handleReposition, true);
    };
  }, [open, updatePosition]);

  const groupedOptions = useMemo(() => {
    const q = search.trim().toLowerCase();
    const matches = (d: ShortcutDescriptor) => {
      if (!q) return true;
      const pName = d.pluginId ? pluginNames.get(d.pluginId) ?? d.pluginId : "";
      return (
        d.titleZh.toLowerCase().includes(q) ||
        d.titleEn.toLowerCase().includes(q) ||
        d.id.toLowerCase().includes(q) ||
        pName.toLowerCase().includes(q)
      );
    };

    const currentPluginItems: ShortcutDescriptor[] = [];
    const globalItems: ShortcutDescriptor[] = [];
    const otherPluginItems: ShortcutDescriptor[] = [];

    for (const d of descriptors) {
      if (!matches(d)) continue;
      if (activePluginKey !== "global" && d.pluginId === activePluginKey) {
        currentPluginItems.push(d);
      } else if (!d.pluginId) {
        globalItems.push(d);
      } else {
        otherPluginItems.push(d);
      }
    }

    const groups: Array<{ key: string; label: string; items: ShortcutDescriptor[] }> = [];
    if (currentPluginItems.length > 0) {
      groups.push({
        key: "current",
        label: isEn ? "Current Plugin" : "当前插件命令",
        items: currentPluginItems,
      });
    }
    if (globalItems.length > 0) {
      groups.push({
        key: "global",
        label: isEn ? "Global Host" : "全局宿主命令",
        items: globalItems,
      });
    }
    if (otherPluginItems.length > 0) {
      groups.push({
        key: "other",
        label: isEn ? "Other Plugins" : "其他插件命令",
        items: otherPluginItems,
      });
    }
    return groups;
  }, [descriptors, search, activePluginKey, pluginNames, isEn]);

  const selectedLabel = selectedDesc
    ? isEn
      ? selectedDesc.titleEn
      : selectedDesc.titleZh
    : value;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="h-[34px] flex-1 min-w-[180px] max-w-[360px] px-3 rounded-full border border-[#E2E2E2] dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface-container-low hover:border-[#C8C8CC] dark:hover:border-[#4B4F5C] focus:outline-none focus:border-office-blue dark:focus:border-dark-primary text-[13px] leading-[18px] text-light-on-surface dark:text-dark-on-surface inline-flex items-center justify-between gap-2 transition-colors cursor-pointer"
      >
        <span className="inline-flex items-center gap-2 min-w-0">
          <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0">
            {renderCmdIcon(selectedDesc?.icon, "w-3.5 h-3.5")}
          </span>
          <span className="truncate">{selectedLabel}</span>
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0 transition-transform duration-150 ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>

      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            aria-label={ariaLabel}
            style={{
              position: "fixed",
              ...(menuPos.bottom !== undefined
                ? { bottom: menuPos.bottom }
                : { top: menuPos.top }),
              left: menuPos.left,
              width: menuPos.width,
              maxHeight: menuPos.maxHeight,
              backgroundColor: "var(--uo-bg-surface)",
            }}
            className="z-[90] flex flex-col overflow-hidden rounded-[12px] border border-light-outline-variant dark:border-dark-outline-variant shadow-[0_12px_32px_rgba(15,23,42,0.14),0_2px_8px_rgba(15,23,42,0.06)] dark:shadow-[0_14px_36px_rgba(0,0,0,0.52)]"
          >
            <div className="p-2 border-b border-light-outline-variant dark:border-dark-outline-variant flex items-center gap-2 shrink-0">
              <Search className="w-3.5 h-3.5 text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0" />
              <input
                ref={searchRef}
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={isEn ? "Search commands…" : "搜索命令或插件…"}
                className="flex-1 min-w-0 bg-transparent border-0 p-0 text-[12.5px] leading-[18px] text-light-on-surface dark:text-dark-on-surface placeholder:text-light-on-surface-variant dark:placeholder:text-dark-on-surface-variant focus:outline-none"
              />
            </div>

            <div className="overflow-y-auto p-1.5 flex flex-col gap-1">
              {groupedOptions.length === 0 ? (
                <div className="py-6 text-center text-[12.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {isEn ? "No matching commands" : "未找到匹配命令"}
                </div>
              ) : (
                groupedOptions.map((group) => (
                  <div key={group.key} className="flex flex-col gap-0.5">
                    <div className="px-2 pt-1.5 pb-1 text-[11px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {group.label}
                    </div>
                    {group.items.map((item) => {
                      const selected = item.id === value;
                      const alreadyUsed = !selected && usedIds.has(item.id);
                      const eff = resolveEffectiveShortcut(item, keybindings);
                      const shortcutText = eff ? formatShortcutForDisplay(eff) : "";
                      const pName = item.pluginId ? pluginNames.get(item.pluginId) : null;

                      return (
                        <button
                          key={item.id}
                          type="button"
                          role="option"
                          aria-selected={selected}
                          disabled={alreadyUsed}
                          onClick={() => {
                            onChange(item.id);
                            setOpen(false);
                          }}
                          className={`w-full px-2.5 py-1.5 rounded-[8px] text-left flex items-center justify-between gap-2 transition-colors ${
                            selected
                              ? "bg-light-surface-container-high dark:bg-dark-surface-container-high text-light-on-surface dark:text-dark-on-surface font-medium"
                              : alreadyUsed
                              ? "opacity-40 cursor-not-allowed text-light-on-surface-variant dark:text-dark-on-surface-variant"
                              : "text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container cursor-pointer"
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0">
                              {renderCmdIcon(item.icon, "w-3.5 h-3.5")}
                            </span>
                            <div className="min-w-0">
                              <div className="text-[12.5px] leading-[17px] truncate">
                                {isEn ? item.titleEn : item.titleZh}
                              </div>
                              {pName && group.key === "other" && (
                                <div className="text-[10.5px] leading-[13px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                                  {pName}
                                </div>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {shortcutText && (
                              <span className="font-mono text-[10.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                {shortcutText}
                              </span>
                            )}
                            {selected && (
                              <Check className="w-3.5 h-3.5 text-office-blue dark:text-dark-primary" />
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                ))
              )}
            </div>
          </div>,
          document.body
        )}
    </>
  );
}

interface PendingConflict {
  targetId: string;
  combo: string;
  conflictDesc: ShortcutDescriptor;
  syncActionRingTrigger?: boolean;
}

export function ShortcutsSettingsSection({ isActive = true }: { isActive?: boolean }) {
  const { locale } = useT();
  const isEn = locale === "en-US";

  const keybindings = useSettingsStore((s) => s.preferences.keybindings);
  const actionRingEnabled = useSettingsStore((s) => s.preferences.actionRingEnabled);
  const actionRingTrigger = useSettingsStore((s) => s.preferences.actionRingTrigger);
  const actionRingMiddleClick = useSettingsStore((s) => s.preferences.actionRingMiddleClick);
  const actionRingSlotsByPlugin = useSettingsStore(
    (s) => s.preferences.actionRingSlotsByPlugin
  );

  const setKeybinding = useSettingsStore((s) => s.setKeybinding);
  const resetKeybinding = useSettingsStore((s) => s.resetKeybinding);
  const resetAllKeybindings = useSettingsStore((s) => s.resetAllKeybindings);
  const setActionRingEnabled = useSettingsStore((s) => s.setActionRingEnabled);
  const setActionRingTrigger = useSettingsStore((s) => s.setActionRingTrigger);
  const setActionRingMiddleClick = useSettingsStore((s) => s.setActionRingMiddleClick);
  const setActionRingSlotsForPlugin = useSettingsStore(
    (s) => s.setActionRingSlotsForPlugin
  );
  const resetActionRingSlotsForPlugin = useSettingsStore(
    (s) => s.resetActionRingSlotsForPlugin
  );

  const [runtimeRev, setRuntimeRev] = useState(0);
  const [selectedPluginKey, setSelectedPluginKey] = useState<string>("com.uoffice.notes");
  const [recordingId, setRecordingId] = useState<string | null>(null);
  const [liveModifiers, setLiveModifiers] = useState<string>("");
  const [recordingHint, setRecordingHint] = useState<string | null>(null);
  const [pendingConflict, setPendingConflict] = useState<PendingConflict | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [filterCategory, setFilterCategory] = useState<FilterCategory>("all");

  useEffect(() => {
    return pluginRuntime.subscribe(() => {
      setRuntimeRev((v) => v + 1);
    });
  }, []);

  const { descriptors, enabledPlugins, pluginNames } = useMemo(() => {
    void runtimeRev;
    const all = getAllShortcutDescriptors();
    const enabled = pluginRuntime.getPlugins().filter((p) => p.enabled);
    const names = new Map<string, string>();
    for (const entry of enabled) {
      names.set(entry.manifest.id, entry.manifest.name);
    }
    return { descriptors: all, enabledPlugins: enabled, pluginNames: names };
  }, [runtimeRev]);

  const applyComboBinding = useCallback(
    (targetId: string, combo: string) => {
      const reserved = getReservedShortcutReason(combo);
      if (reserved) {
        setRecordingHint(isEn ? reserved.en : reserved.zh);
        return false;
      }

      const conflict = findShortcutConflict(combo, targetId, descriptors, keybindings);
      if (conflict) {
        setPendingConflict({
          targetId,
          combo,
          conflictDesc: conflict,
          syncActionRingTrigger: targetId === "host.toggleActionRing",
        });
        setRecordingId(null);
        setLiveModifiers("");
        setRecordingHint(null);
        return true;
      }

      setKeybinding(targetId, combo);
      if (targetId === "host.toggleActionRing") {
        setActionRingTrigger(combo);
      }
      setPendingConflict(null);
      setRecordingId(null);
      setLiveModifiers("");
      setRecordingHint(null);
      return true;
    },
    [descriptors, keybindings, isEn, setKeybinding, setActionRingTrigger]
  );

  // Ensure selected plugin tab remains valid if a plugin is disabled
  useEffect(() => {
    if (selectedPluginKey === "global") return;
    if (!enabledPlugins.some((p) => p.manifest.id === selectedPluginKey)) {
      setSelectedPluginKey(enabledPlugins[0]?.manifest.id ?? "global");
    }
  }, [enabledPlugins, selectedPluginKey]);

  const activeSlots = useMemo(() => {
    void runtimeRev;
    return resolveRadialSlotsForPlugin(
      selectedPluginKey === "global" ? null : selectedPluginKey,
      actionRingSlotsByPlugin
    );
  }, [selectedPluginKey, actionRingSlotsByPlugin, runtimeRev]);

  const defaultSlotsForSelected = useMemo(() => {
    void runtimeRev;
    return getDefaultRadialSlotsForPlugin(
      selectedPluginKey === "global" ? null : selectedPluginKey
    );
  }, [selectedPluginKey, runtimeRev]);

  const hasCustomSlots = Boolean(actionRingSlotsByPlugin[selectedPluginKey]);
  const usedSlotIds = useMemo(() => new Set(activeSlots), [activeSlots]);
  const canAddSlot =
    activeSlots.length < MAX_RADIAL_SLOTS &&
    descriptors.some((d) => !usedSlotIds.has(d.id));

  // Cancel shortcut recording automatically if the user switches away from the Settings tab
  useEffect(() => {
    if (!isActive && recordingId) {
      setRecordingId(null);
      setLiveModifiers("");
    }
  }, [isActive, recordingId]);

  // Global key capture when recording a shortcut (Chinese IME safe + live modifier preview + no button keyup bounce)
  useEffect(() => {
    if (!recordingId || !isActive) {
      setLiveModifiers("");
      return;
    }
    document.body.setAttribute("data-shortcut-recording", "true");
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }

    const handleCapture = (e: KeyboardEvent) => {
      const hasModifier = e.ctrlKey || e.metaKey || e.altKey;
      if (e.isComposing && !hasModifier) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();

      if (
        (e.key === "Escape" || e.code === "Escape") &&
        !hasModifier &&
        !e.shiftKey
      ) {
        setRecordingId(null);
        setLiveModifiers("");
        setRecordingHint(null);
        return;
      }

      const targetId =
        recordingId === "__action_ring_trigger__" ? "host.toggleActionRing" : recordingId;

      if (
        (e.key === "Backspace" ||
          e.key === "Delete" ||
          e.code === "Backspace" ||
          e.code === "Delete") &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !e.shiftKey
      ) {
        setKeybinding(targetId, "");
        if (targetId === "host.toggleActionRing") {
          setActionRingTrigger("");
        }
        setPendingConflict(null);
        setRecordingId(null);
        setLiveModifiers("");
        setRecordingHint(null);
        return;
      }

      const combo = normalizeKeyboardEventToCombo(e);
      if (!combo || isBareModifierCombo(combo)) {
        setLiveModifiers(formatActiveModifiersForRecording(e));
        return;
      }

      setLiveModifiers("");

      if (!isValidGlobalShortcutCombo(combo)) {
        setRecordingHint(
          isEn
            ? "Global shortcuts must include Ctrl/Alt (or Cmd/Meta) or use F1–F12."
            : "全局快捷键需包含 Ctrl / Alt 修饰键，或直接使用功能键 F1–F12。"
        );
        return;
      }

      applyComboBinding(targetId, combo);
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setLiveModifiers(formatActiveModifiersForRecording(e));
    };

    const handleWindowBlur = () => {
      setLiveModifiers("");
    };

    window.addEventListener("keydown", handleCapture, true);
    window.addEventListener("keyup", handleKeyUp, true);
    window.addEventListener("blur", handleWindowBlur);
    return () => {
      document.body.removeAttribute("data-shortcut-recording");
      window.removeEventListener("keydown", handleCapture, true);
      window.removeEventListener("keyup", handleKeyUp, true);
      window.removeEventListener("blur", handleWindowBlur);
    };
  }, [recordingId, isActive, isEn, setKeybinding, setActionRingTrigger, applyComboBinding]);

  const handleResolveConflictReplace = () => {
    if (!pendingConflict) return;
    setKeybinding(pendingConflict.conflictDesc.id, "");
    if (pendingConflict.conflictDesc.id === "host.toggleActionRing") {
      useSettingsStore.getState().updatePreferences({ actionRingTrigger: "" });
    }
    setKeybinding(pendingConflict.targetId, pendingConflict.combo);
    if (pendingConflict.syncActionRingTrigger) {
      setActionRingTrigger(pendingConflict.combo);
    }
    setPendingConflict(null);
  };

  const handleAddSlot = () => {
    if (activeSlots.length >= MAX_RADIAL_SLOTS) return;
    const nextCandidate = descriptors.find((d) => !usedSlotIds.has(d.id));
    if (!nextCandidate) return;
    setActionRingSlotsForPlugin(selectedPluginKey, [...activeSlots, nextCandidate.id]);
  };

  const handleUpdateSlot = (index: number, nextCommandId: string) => {
    const next = [...activeSlots];
    next[index] = nextCommandId;
    setActionRingSlotsForPlugin(selectedPluginKey, next);
  };

  const handleMoveSlot = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= activeSlots.length) return;
    const next = [...activeSlots];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    setActionRingSlotsForPlugin(selectedPluginKey, next);
  };

  const handleRemoveSlot = (index: number) => {
    if (activeSlots.length <= MIN_RADIAL_SLOTS) return;
    const next = activeSlots.filter((_, idx) => idx !== index);
    setActionRingSlotsForPlugin(selectedPluginKey, next);
  };

  const resolveRowShortcut = useCallback(
    (desc: ShortcutDescriptor): string =>
      desc.id === "host.toggleActionRing"
        ? resolveEffectiveActionRingTrigger(keybindings, actionRingTrigger)
        : resolveEffectiveShortcut(desc, keybindings),
    [keybindings, actionRingTrigger]
  );

  const filteredDescriptors = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return descriptors.filter((desc) => {
      if (filterCategory !== "all" && desc.category !== filterCategory) {
        return false;
      }
      if (!q) return true;
      const pName = desc.pluginId ? pluginNames.get(desc.pluginId) ?? desc.pluginId : "";
      const eff = resolveRowShortcut(desc);
      const displayCombo = eff ? formatShortcutForDisplay(eff) : "";
      return (
        desc.titleZh.toLowerCase().includes(q) ||
        desc.titleEn.toLowerCase().includes(q) ||
        (desc.descZh?.toLowerCase().includes(q) ?? false) ||
        (desc.descEn?.toLowerCase().includes(q) ?? false) ||
        desc.id.toLowerCase().includes(q) ||
        pName.toLowerCase().includes(q) ||
        displayCombo.toLowerCase().includes(q)
      );
    });
  }, [descriptors, filterCategory, searchQuery, pluginNames, resolveRowShortcut]);

  const modifiedCount = useMemo(
    () =>
      descriptors.filter((d) => resolveRowShortcut(d) !== d.defaultShortcut).length,
    [descriptors, resolveRowShortcut]
  );

  const categoryTabs: Array<{ key: FilterCategory; label: string }> = [
    { key: "all", label: isEn ? "All" : "全部" },
    { key: "global", label: isEn ? "Global" : "全局" },
    { key: "tabs", label: isEn ? "Tabs & Split" : "标签与分屏" },
    { key: "notes", label: isEn ? "Notes" : "笔记本" },
    { key: "plugin", label: isEn ? "Other Plugins" : "其他插件" },
  ];

  const getModuleBadge = (desc: ShortcutDescriptor): string => {
    if (!desc.pluginId) return isEn ? "Global" : "全局";
    return pluginNames.get(desc.pluginId) ?? desc.pluginId;
  };

  const effectiveRingTrigger = resolveEffectiveActionRingTrigger(
    keybindings,
    actionRingTrigger
  );
  const ringTriggerDisplay = formatShortcutForDisplay(effectiveRingTrigger);
  const isRecordingRingTrigger = recordingId === "__action_ring_trigger__";
  const ringTriggerPresets = ["Alt+Q", "Alt+`", "Mod+Shift+Space", "F2"] as const;

  return (
    <div className="flex flex-col pb-12">
      <SettingsPageHeader
        title={isEn ? "Shortcuts & Action Ring" : "快捷键与快捷圆盘"}
        subtitle={
          isEn
            ? "Customize global and plugin keybindings, and configure 2–16 context-aware radial menu slots per plugin."
            : "自定义全局与各插件快捷键，并为每个插件配置 2–16 个上下文快捷圆盘槽位。"
        }
      />

      {/* Conflict Alert Banner */}
      {pendingConflict && (
        <div
          role="alert"
          className="mt-5 rounded-[12px] border border-light-warning/40 dark:border-dark-warning/40 bg-light-warning/8 dark:bg-dark-warning/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertTriangle className="w-4 h-4 mt-0.5 text-light-warning dark:text-dark-warning shrink-0" />
            <div className="text-[13px] leading-[19px] text-light-on-surface dark:text-dark-on-surface">
              {isEn ? (
                <>
                  <span className="font-mono font-medium">
                    {formatShortcutForDisplay(pendingConflict.combo)}
                  </span>{" "}
                  is already bound to{" "}
                  <span className="font-medium">
                    “{pendingConflict.conflictDesc.titleEn}”
                  </span>
                  . Replace it?
                </>
              ) : (
                <>
                  快捷键{" "}
                  <span className="font-mono font-medium">
                    {formatShortcutForDisplay(pendingConflict.combo)}
                  </span>{" "}
                  已被「
                  <span className="font-medium">
                    {pendingConflict.conflictDesc.titleZh}
                  </span>
                  」占用，是否覆盖替换？
                </>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <SettingsPillButton
              variant="primary"
              onClick={handleResolveConflictReplace}
            >
              {isEn ? "Replace" : "覆盖替换"}
            </SettingsPillButton>
            <SettingsPillButton onClick={() => setPendingConflict(null)}>
              {isEn ? "Cancel" : "取消"}
            </SettingsPillButton>
          </div>
        </div>
      )}

      {/* Recording hint toast bar */}
      {recordingHint && (
        <div
          role="status"
          className="mt-4 rounded-[10px] border border-office-blue/30 dark:border-dark-primary/30 bg-light-secondary-container/70 dark:bg-dark-secondary-container/60 px-3.5 py-2 flex items-center justify-between gap-2 text-[12.5px] text-office-blue dark:text-dark-primary"
        >
          <span>{recordingHint}</span>
          <button
            type="button"
            onClick={() => setRecordingHint(null)}
            aria-label={isEn ? "Dismiss notice" : "关闭提示"}
            className="shrink-0 opacity-75 hover:opacity-100 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* ================================================================= */}
      {/* Section 1: Action Ring Configuration                              */}
      {/* ================================================================= */}
      <SettingsGroupHeading
        title={isEn ? "Action Ring" : "快捷圆盘"}
        first
      />

      <div>
        <SettingsRow
          title={isEn ? "Enable Action Ring" : "启用快捷圆盘"}
          description={
            isEn
              ? "Quickly invoke frequent commands in a radial menu centered on the active plugin."
              : "根据当前所在插件快速呼出径向菜单，一步触达高频命令。"
          }
        >
          <SettingsToggle
            checked={actionRingEnabled}
            onChange={setActionRingEnabled}
            ariaLabel={isEn ? "Enable Action Ring" : "启用快捷圆盘"}
          />
        </SettingsRow>

        <SettingsRow
          title={isEn ? "Trigger Shortcut" : "呼出快捷键"}
          description={
            isEn
              ? "Click the pill and press a key combination (or pick a preset below). Press Esc to cancel, Backspace to unbind."
              : "点击右侧胶囊后直接按下组合键，或直接点选下方推荐预设；按 Esc 取消，按 Backspace 清空。避开 Windows 保留键 Alt+Space。"
          }
        >
          <div className="flex flex-col items-end gap-2">
            <button
              type="button"
              disabled={!actionRingEnabled}
              onClick={(e) => {
                e.currentTarget.blur();
                setPendingConflict(null);
                setRecordingHint(null);
                setLiveModifiers("");
                setRecordingId(
                  isRecordingRingTrigger ? null : "__action_ring_trigger__"
                );
              }}
              className={`h-[34px] min-w-[148px] px-3.5 rounded-full border text-[13px] font-medium inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                isRecordingRingTrigger
                  ? "border-office-blue dark:border-dark-primary bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary ring-2 ring-office-blue/25"
                  : "border-[#E2E2E2] dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface-container-low text-light-on-surface dark:text-dark-on-surface hover:border-office-blue/60 dark:hover:border-dark-primary/60 font-mono"
              }`}
            >
              <Keyboard className="w-3.5 h-3.5 shrink-0" />
              <span>
                {isRecordingRingTrigger
                  ? liveModifiers || (isEn ? "Press shortcut…" : "按下组合键…")
                  : ringTriggerDisplay || (isEn ? "Unbound" : "未绑定")}
              </span>
            </button>
            <div className="flex flex-wrap items-center justify-end gap-1">
              {ringTriggerPresets.map((preset) => {
                const display = formatShortcutForDisplay(preset);
                const active =
                  formatShortcutForDisplay(effectiveRingTrigger) === display;
                return (
                  <button
                    key={preset}
                    type="button"
                    disabled={!actionRingEnabled}
                    onClick={() => applyComboBinding("host.toggleActionRing", preset)}
                    className={`h-[24px] px-2 rounded-full border text-[11px] font-mono leading-none transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                      active
                        ? "border-office-blue/50 dark:border-dark-primary/50 bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary font-medium"
                        : "border-light-outline-variant dark:border-dark-outline-variant bg-transparent text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue/40 hover:text-light-on-surface dark:hover:text-dark-on-surface"
                    }`}
                  >
                    {display}
                  </button>
                );
              })}
            </div>
          </div>
        </SettingsRow>

        <SettingsRow
          title={isEn ? "Middle-Click Hold to Open" : "允许长按鼠标中键呼出"}
          description={
            isEn
              ? "Hold the middle mouse button to open at the cursor, slide onto a slice, and release to run."
              : "在光标处长按鼠标中键呼出圆盘，滑动至目标扇区后松开即可直接执行。"
          }
        >
          <SettingsToggle
            checked={actionRingMiddleClick}
            disabled={!actionRingEnabled}
            onChange={setActionRingMiddleClick}
            ariaLabel={isEn ? "Middle-Click Hold to Open" : "允许长按鼠标中键呼出"}
          />
        </SettingsRow>
      </div>

      {/* Per-plugin Action Ring Slot Editor */}
      <div className="mt-5 rounded-[14px] border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low/65 dark:bg-dark-surface-container-low/60 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Plugin switch pill tabs */}
          <div className="flex flex-wrap items-center gap-1.5">
            {enabledPlugins.map((entry) => {
              const active = selectedPluginKey === entry.manifest.id;
              return (
                <button
                  key={entry.manifest.id}
                  type="button"
                  onClick={() => setSelectedPluginKey(entry.manifest.id)}
                  className={`h-[30px] px-3 rounded-full text-[12.5px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? "bg-office-blue text-white shadow-xs"
                      : "bg-light-surface dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface"
                  }`}
                >
                  {entry.manifest.name}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setSelectedPluginKey("global")}
              className={`h-[30px] px-3 rounded-full text-[12.5px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                selectedPluginKey === "global"
                  ? "bg-office-blue text-white shadow-xs"
                  : "bg-light-surface dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface"
              }`}
            >
              {isEn ? "Global" : "通用"}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <span className="px-2.5 py-1 rounded-full bg-light-surface dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant text-[12px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant uo-tabular">
              {isEn
                ? `${activeSlots.length} / ${MAX_RADIAL_SLOTS} slots`
                : `${activeSlots.length} / ${MAX_RADIAL_SLOTS} 个槽位`}
            </span>
            <SettingsPillButton
              disabled={!canAddSlot}
              onClick={handleAddSlot}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{isEn ? "Add Slot" : "添加槽位"}</span>
            </SettingsPillButton>
            <SettingsPillButton
              disabled={
                !hasCustomSlots &&
                activeSlots.join("|") === defaultSlotsForSelected.join("|")
              }
              onClick={() => resetActionRingSlotsForPlugin(selectedPluginKey)}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{isEn ? "Reset Default" : "恢复默认"}</span>
            </SettingsPillButton>
          </div>
        </div>

        <p className="mt-2.5 text-[12px] leading-[18px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
          {activeSlots.length >= 9
            ? isEn
              ? "Dual concentric ring active: slots 1–8 sit on the inner ring, slots 9–16 sit on the outer ring."
              : "已自动切换为双层同心圆盘：第 1–8 槽位位于内环，第 9–16 槽位位于外环。"
            : isEn
            ? "Supports 2–16 slots. Adding 9 or more automatically switches to a dual concentric ring."
            : "支持 2–16 个自由槽位；超过 8 个时自动升级为双层同心圆盘布局。"}
        </p>

        <div className="mt-3 flex flex-col gap-2">
          {activeSlots.map((cmdId, idx) => {
            const isOuter = idx >= 8;
            const showRingTag = activeSlots.length >= 9;
            return (
              <div
                key={`slot-${selectedPluginKey}-${idx}-${cmdId}`}
                className="flex flex-wrap sm:flex-nowrap items-center gap-2.5 rounded-[10px] border border-light-outline-variant/85 dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface px-3 py-2"
              >
                <div className="flex items-center gap-1.5 shrink-0 min-w-[54px]">
                  <span className="inline-flex h-[22px] w-[22px] items-center justify-center rounded-full bg-light-surface-container dark:bg-dark-surface-container text-[11.5px] font-semibold text-light-on-surface dark:text-dark-on-surface uo-tabular">
                    {idx + 1}
                  </span>
                  {showRingTag && (
                    <span
                      className={`px-1.5 py-[1px] rounded-[4px] text-[10px] leading-[14px] font-medium whitespace-nowrap ${
                        isOuter
                          ? "bg-light-secondary-container text-office-blue dark:bg-dark-secondary-container dark:text-dark-primary"
                          : "bg-light-surface-container text-light-on-surface-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant"
                      }`}
                    >
                      {isOuter ? (isEn ? "Outer" : "外环") : isEn ? "Inner" : "内环"}
                    </span>
                  )}
                </div>

                <CommandSlotPicker
                  value={cmdId}
                  onChange={(nextId) => handleUpdateSlot(idx, nextId)}
                  descriptors={descriptors}
                  activePluginKey={selectedPluginKey}
                  pluginNames={pluginNames}
                  keybindings={keybindings}
                  usedIds={usedSlotIds}
                  isEn={isEn}
                  ariaLabel={isEn ? `Radial slot ${idx + 1}` : `圆盘槽位 ${idx + 1}`}
                />

                <div className="flex items-center gap-1 shrink-0 ml-auto">
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => handleMoveSlot(idx, -1)}
                    aria-label={isEn ? "Move up" : "上移"}
                    title={isEn ? "Move up" : "上移"}
                    className="h-[30px] w-[30px] rounded-full border border-transparent hover:border-light-outline-variant dark:hover:border-dark-outline-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container inline-flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === activeSlots.length - 1}
                    onClick={() => handleMoveSlot(idx, 1)}
                    aria-label={isEn ? "Move down" : "下移"}
                    title={isEn ? "Move down" : "下移"}
                    className="h-[30px] w-[30px] rounded-full border border-transparent hover:border-light-outline-variant dark:hover:border-dark-outline-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container inline-flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer"
                  >
                    <ArrowDown className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={activeSlots.length <= MIN_RADIAL_SLOTS}
                    onClick={() => handleRemoveSlot(idx)}
                    aria-label={isEn ? "Remove slot" : "移除槽位"}
                    title={
                      activeSlots.length <= MIN_RADIAL_SLOTS
                        ? isEn
                          ? "At least 2 slots required"
                          : "至少保留 2 个槽位"
                        : isEn
                        ? "Remove slot"
                        : "移除槽位"
                    }
                    className="h-[30px] w-[30px] rounded-full border border-transparent hover:border-light-error/30 dark:hover:border-dark-error/35 hover:bg-light-error/8 dark:hover:bg-dark-error/12 inline-flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-error dark:hover:text-dark-error disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* ================================================================= */}
      {/* Section 2: Global & Plugin Keybindings Table                      */}
      {/* ================================================================= */}
      <SettingsGroupHeading
        title={isEn ? "Global & Plugin Shortcuts" : "全局与插件快捷键"}
        action={
          <SettingsPillButton
            disabled={modifiedCount === 0}
            onClick={() => {
              setPendingConflict(null);
              setRecordingHint(null);
              resetAllKeybindings();
              setActionRingTrigger(DEFAULT_ACTION_RING_SHORTCUT);
            }}
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{isEn ? "Reset All" : "恢复全部默认"}</span>
          </SettingsPillButton>
        }
      />

      {/* Search + Category filter */}
      <div className="mt-4 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 h-[36px] flex-1 min-w-[220px] max-w-[340px] px-3 rounded-full border border-[#E2E2E2] dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface-container-low focus-within:border-office-blue dark:focus-within:border-dark-primary transition-colors">
            <Search className="w-3.5 h-3.5 text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                isEn
                  ? "Search by command, module, or shortcut…"
                  : "搜索命令名称、模块或快捷键…"
              }
              className="flex-1 min-w-0 bg-transparent border-0 p-0 text-[13px] leading-[18px] text-light-on-surface dark:text-dark-on-surface placeholder:text-light-on-surface-variant dark:placeholder:text-dark-on-surface-variant focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label={isEn ? "Clear search" : "清空搜索"}
                className="text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {categoryTabs.map((tab) => {
              const active = filterCategory === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setFilterCategory(tab.key)}
                  className={`h-[30px] px-3 rounded-full text-[12.5px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? "bg-light-secondary-container text-office-blue dark:bg-dark-secondary-container dark:text-dark-primary border border-office-blue/25 dark:border-dark-primary/30"
                      : "bg-transparent border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Keybindings list */}
      <div className="mt-4 rounded-[14px] border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface overflow-hidden">
        {filteredDescriptors.length === 0 ? (
          <div className="py-10 text-center text-[13px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {isEn ? "No shortcuts match your filter." : "没有符合筛选条件的快捷键。"}
          </div>
        ) : (
          <div className="divide-y divide-light-outline-variant/85 dark:divide-dark-outline-variant/80">
            {filteredDescriptors.map((desc) => {
              const effective = resolveRowShortcut(desc);
              const isRecording = recordingId === desc.id;
              const isModified = effective !== desc.defaultShortcut;
              const displayText = effective
                ? formatShortcutForDisplay(effective)
                : isEn
                ? "Unbound"
                : "未绑定";
              const title = isEn ? desc.titleEn : desc.titleZh;
              const description = isEn ? desc.descEn : desc.descZh;

              return (
                <div
                  key={desc.id}
                  className="px-4 py-3 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 hover:bg-light-surface-container-low/70 dark:hover:bg-dark-surface-container-low/65 transition-colors"
                >
                  <div className="flex items-start gap-3 min-w-[200px] flex-1">
                    <span className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {renderCmdIcon(desc.icon, "w-3.5 h-3.5")}
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[13.5px] leading-[19px] font-medium text-light-on-surface dark:text-dark-on-surface">
                          {title}
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container text-[11px] leading-[14px] text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-nowrap">
                          {getModuleBadge(desc)}
                        </span>
                      </div>
                      {description && (
                        <p className="mt-0.5 text-[12px] leading-[17px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                          {description}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0 ml-auto">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.currentTarget.blur();
                        setPendingConflict(null);
                        setRecordingHint(null);
                        setLiveModifiers("");
                        setRecordingId(isRecording ? null : desc.id);
                      }}
                      title={
                        isEn
                          ? "Click to record, Backspace to clear, Esc to cancel"
                          : "点击录制，Backspace 清空，Esc 取消"
                      }
                      className={`h-[32px] min-w-[122px] px-3 rounded-full border text-[12.5px] font-medium inline-flex items-center justify-center whitespace-nowrap transition-all cursor-pointer ${
                        isRecording
                          ? "border-office-blue dark:border-dark-primary bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary ring-2 ring-office-blue/25"
                          : effective
                          ? "border-[#E2E2E2] dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface hover:border-office-blue/60 dark:hover:border-dark-primary/60 font-mono"
                          : "border-dashed border-light-outline-variant dark:border-dark-outline-variant bg-transparent text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue/60 dark:hover:border-dark-primary/60"
                      }`}
                    >
                      {isRecording
                        ? liveModifiers || (isEn ? "Press shortcut…" : "按下组合键…")
                        : displayText}
                    </button>

                    <button
                      type="button"
                      disabled={!isModified}
                      onClick={() => {
                        setRecordingHint(null);
                        resetKeybinding(desc.id);
                        if (desc.id === "host.toggleActionRing") {
                          setActionRingTrigger(
                            desc.defaultShortcut || DEFAULT_ACTION_RING_SHORTCUT
                          );
                        }
                      }}
                      aria-label={isEn ? "Reset shortcut" : "还原默认快捷键"}
                      title={
                        isModified
                          ? isEn
                            ? `Reset to ${formatShortcutForDisplay(desc.defaultShortcut) || "Unbound"}`
                            : `还原默认（${formatShortcutForDisplay(desc.defaultShortcut) || "未绑定"}）`
                          : isEn
                          ? "Using default"
                          : "已是默认"
                      }
                      className="h-[30px] w-[30px] rounded-full border border-transparent hover:border-light-outline-variant dark:hover:border-dark-outline-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container inline-flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface disabled:opacity-25 disabled:cursor-not-allowed transition-colors cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <p className="mt-3 text-[12px] leading-[18px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
        {isEn
          ? "Tip: Click any shortcut pill to record a new combination. Press Backspace to unbind or Esc to cancel."
          : "提示：点击任意快捷键胶囊即可进入录制状态；录制时按 Backspace 清空绑定，按 Esc 取消。"}
      </p>
    </div>
  );
}
