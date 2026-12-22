import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { LucideIcon } from "lucide-react";
import {
  ArrowLeftRight,
  CheckCheck,
  Code2,
  Columns2,
  Compass,
  FileDown,
  FilePlus,
  FolderSearch,
  History,
  Layers,
  ListTree,
  Maximize2,
  PanelLeft,
  PlusCircle,
  Replace,
  RotateCcw,
  Save,
  Search,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Timer,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import { useT } from "@/i18n";
import { pluginRuntime } from "@/runtime/pluginRuntime";
import {
  formatShortcutForDisplay,
  getAllShortcutDescriptors,
  resolveEffectiveShortcut,
  resolveRadialSlotsForPlugin,
  type ShortcutDescriptor,
} from "@/runtime/shortcutRegistry";
import { useSettingsStore } from "@/stores/settingsStore";

export interface ActionRingOverlayProps {
  open: boolean;
  anchor?: { x: number; y: number } | null;
  activePluginId: string | null;
  openedByMiddleClick?: boolean;
  onClose: () => void;
  onExecuteCommand: (commandId: string) => void;
  onOpenCustomize: () => void;
}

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

function renderSlotIcon(iconName: string | undefined, className: string) {
  const IconComp = (iconName && ICON_COMPONENTS[iconName]) || Zap;
  return <IconComp className={className} strokeWidth={1.9} />;
}

function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = degToRad(angleDeg);
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describeAnnulusSector(
  cx: number,
  cy: number,
  innerR: number,
  outerR: number,
  startDeg: number,
  endDeg: number
): string {
  const span = endDeg - startDeg;
  // Full 360° ring must be split into two 180° arcs to avoid SVG arc degeneracy
  if (span >= 359.9) {
    const mid = startDeg + 180;
    const oStart = polarToCartesian(cx, cy, outerR, startDeg);
    const oMid = polarToCartesian(cx, cy, outerR, mid);
    const iStart = polarToCartesian(cx, cy, innerR, startDeg);
    const iMid = polarToCartesian(cx, cy, innerR, mid);
    return [
      `M ${oStart.x} ${oStart.y}`,
      `A ${outerR} ${outerR} 0 1 1 ${oMid.x} ${oMid.y}`,
      `A ${outerR} ${outerR} 0 1 1 ${oStart.x} ${oStart.y}`,
      "Z",
      `M ${iStart.x} ${iStart.y}`,
      `A ${innerR} ${innerR} 0 1 0 ${iMid.x} ${iMid.y}`,
      `A ${innerR} ${innerR} 0 1 0 ${iStart.x} ${iStart.y}`,
      "Z",
    ].join(" ");
  }

  const largeArc = span > 180 ? 1 : 0;
  const oStart = polarToCartesian(cx, cy, outerR, startDeg);
  const oEnd = polarToCartesian(cx, cy, outerR, endDeg);
  const iEnd = polarToCartesian(cx, cy, innerR, endDeg);
  const iStart = polarToCartesian(cx, cy, innerR, startDeg);

  return [
    `M ${oStart.x} ${oStart.y}`,
    `A ${outerR} ${outerR} 0 ${largeArc} 1 ${oEnd.x} ${oEnd.y}`,
    `L ${iEnd.x} ${iEnd.y}`,
    `A ${innerR} ${innerR} 0 ${largeArc} 0 ${iStart.x} ${iStart.y}`,
    "Z",
  ].join(" ");
}

function getShortLabel(title: string, isEn: boolean): string {
  const cleaned = title
    .replace(/^切换/, "")
    .replace(/^打开/, "")
    .replace(/^在右侧/, "右侧")
    .replace(/^重新/, "重开")
    .replace(/^立即/, "")
    .replace(/^文档内/, "")
    .replace(/模式$/, "")
    .replace(/面板$/, "")
    .replace(/笔记标签$/, "标签")
    .replace(/\s*\.docx$/i, "")
    .trim();
  const base = cleaned || title;
  if (isEn) {
    return base.length > 11 ? `${base.slice(0, 10)}…` : base;
  }
  return base.length > 5 ? `${base.slice(0, 5)}…` : base;
}

interface SectorGeometry {
  index: number;
  ring: "single" | "inner" | "outer";
  desc: ShortcutDescriptor;
  shortcutLabel: string;
  path: string;
  labelX: number;
  labelY: number;
  isOuterCompact: boolean;
}

export function ActionRingOverlay({
  open,
  anchor,
  activePluginId,
  openedByMiddleClick = false,
  onClose,
  onExecuteCommand,
  onOpenCustomize,
}: ActionRingOverlayProps) {
  const { locale } = useT();
  const isEn = locale === "en-US";
  const keybindings = useSettingsStore((s) => s.preferences.keybindings);
  const slotsByPlugin = useSettingsStore((s) => s.preferences.actionRingSlotsByPlugin);

  const [runtimeRev, setRuntimeRev] = useState(0);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [viewport, setViewport] = useState<{ w: number; h: number }>(() => ({
    w: typeof window !== "undefined" ? window.innerWidth : 1280,
    h: typeof window !== "undefined" ? window.innerHeight : 720,
  }));

  const activeIndexRef = useRef(-1);

  useEffect(() => {
    activeIndexRef.current = activeIndex;
  }, [activeIndex]);

  useEffect(() => {
    return pluginRuntime.subscribe(() => {
      setRuntimeRev((v) => v + 1);
    });
  }, []);

  useEffect(() => {
    if (!open) return;
    setActiveIndex(-1);
    activeIndexRef.current = -1;
    const syncViewport = () => {
      setViewport({ w: window.innerWidth, h: window.innerHeight });
    };
    syncViewport();
    window.addEventListener("resize", syncViewport);
    return () => window.removeEventListener("resize", syncViewport);
  }, [open]);

  const { descriptors, activePluginName } = useMemo(() => {
    void runtimeRev;
    const all = getAllShortcutDescriptors();
    const byId = new Map<string, ShortcutDescriptor>(all.map((d) => [d.id, d]));
    const slotIds = resolveRadialSlotsForPlugin(activePluginId, slotsByPlugin);
    const resolved = slotIds
      .map((id) => byId.get(id))
      .filter((d): d is ShortcutDescriptor => Boolean(d));
    const pluginEntry = activePluginId ? pluginRuntime.getPlugin(activePluginId) : undefined;
    const pluginLabel =
      pluginEntry?.manifest.name ?? (isEn ? "Global Actions" : "通用快捷操作");
    return { descriptors: resolved, activePluginName: pluginLabel };
  }, [activePluginId, slotsByPlugin, runtimeRev, isEn]);

  const dualRing = descriptors.length >= 9;
  const size = dualRing ? 410 : 320;
  const half = size / 2;
  const cx = half;
  const cy = half;
  const innerCount = dualRing ? 8 : descriptors.length;
  const outerCount = dualRing ? Math.max(0, descriptors.length - 8) : 0;
  const hubRadius = dualRing ? 53 : 55;

  const centerPos = useMemo(() => {
    const margin = 16;
    const rawX = anchor?.x ?? viewport.w / 2;
    const rawY = anchor?.y ?? viewport.h / 2;
    const minX = half + margin;
    const maxX = Math.max(minX, viewport.w - half - margin);
    const minY = half + margin;
    const maxY = Math.max(minY, viewport.h - half - margin);
    return {
      x: Math.max(minX, Math.min(maxX, rawX)),
      y: Math.max(minY, Math.min(maxY, rawY)),
    };
  }, [anchor, viewport, half]);

  const sectors = useMemo<SectorGeometry[]>(() => {
    const list: SectorGeometry[] = [];
    const buildRing = (
      items: ShortcutDescriptor[],
      offsetIndex: number,
      ring: "single" | "inner" | "outer",
      rInner: number,
      rOuter: number,
      gapDeg: number
    ) => {
      const count = items.length;
      if (count === 0) return;
      const step = 360 / count;
      const effectiveGap = count > 1 ? gapDeg : 0;
      const labelR = (rInner + rOuter) / 2;

      items.forEach((desc, i) => {
        const midAngle = -90 + i * step;
        const startDeg = midAngle - step / 2 + effectiveGap / 2;
        const endDeg = midAngle + step / 2 - effectiveGap / 2;
        const labelPt = polarToCartesian(cx, cy, labelR, midAngle);
        const effCombo = resolveEffectiveShortcut(desc, keybindings);
        list.push({
          index: offsetIndex + i,
          ring,
          desc,
          shortcutLabel: effCombo ? formatShortcutForDisplay(effCombo) : "",
          path: describeAnnulusSector(cx, cy, rInner, rOuter, startDeg, endDeg),
          labelX: labelPt.x,
          labelY: labelPt.y,
          isOuterCompact: ring === "outer" || (ring === "single" && count >= 7),
        });
      });
    };

    if (!dualRing) {
      buildRing(descriptors, 0, "single", 58, 152, 2.0);
    } else {
      buildRing(descriptors.slice(0, 8), 0, "inner", 56, 132, 2.0);
      buildRing(descriptors.slice(8), 8, "outer", 136, 200, 1.5);
    }

    return list;
  }, [descriptors, dualRing, cx, cy, keybindings]);

  const hitTestIndex = useCallback(
    (clientX: number, clientY: number): number => {
      const dx = clientX - centerPos.x;
      const dy = clientY - centerPos.y;
      const dist = Math.hypot(dx, dy);

      const angleFromTop = ((Math.atan2(dy, dx) * 180) / Math.PI + 90 + 360) % 360;
      const pickFromRing = (count: number, offset: number): number => {
        if (count <= 0) return -1;
        const step = 360 / count;
        const shifted = (angleFromTop + step / 2) % 360;
        const localIdx = Math.min(count - 1, Math.floor(shifted / step));
        return offset + localIdx;
      };

      if (!dualRing) {
        if (dist < 58 || dist > 188) return -1;
        return pickFromRing(innerCount, 0);
      }

      if (dist < 56 || dist > 234) return -1;
      if (dist < 134) {
        return pickFromRing(innerCount, 0);
      }
      if (outerCount > 0) {
        return pickFromRing(outerCount, 8);
      }
      return -1;
    },
    [centerPos.x, centerPos.y, dualRing, innerCount, outerCount]
  );

  const executeSlot = useCallback(
    (index: number) => {
      const target = descriptors[index];
      if (!target) return;
      onClose();
      onExecuteCommand(target.id);
    },
    [descriptors, onClose, onExecuteCommand]
  );

  // Pointer flick tracking + middle-button release execution + keyboard control
  useEffect(() => {
    if (!open) return;

    const handleMouseMove = (e: MouseEvent) => {
      const idx = hitTestIndex(e.clientX, e.clientY);
      setActiveIndex(idx);
      activeIndexRef.current = idx;
    };

    const handleMouseUp = (e: MouseEvent) => {
      if (e.button !== 1 || !openedByMiddleClick) return;
      const idx = hitTestIndex(e.clientX, e.clientY);
      if (idx >= 0 && descriptors[idx]) {
        e.preventDefault();
        executeSlot(idx);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }

      const total = descriptors.length;
      if (total === 0) return;

      if (e.key === "Enter" || e.key === " ") {
        if (activeIndexRef.current >= 0) {
          e.preventDefault();
          e.stopPropagation();
          executeSlot(activeIndexRef.current);
        }
        return;
      }

      if (e.key === "ArrowRight" || e.key === "ArrowDown" || (e.key === "Tab" && !e.shiftKey)) {
        e.preventDefault();
        e.stopPropagation();
        const prev = activeIndexRef.current;
        const nextIdx = prev < 0 ? 0 : (prev + 1) % total;
        activeIndexRef.current = nextIdx;
        setActiveIndex(nextIdx);
        return;
      }

      if (e.key === "ArrowLeft" || e.key === "ArrowUp" || (e.key === "Tab" && e.shiftKey)) {
        e.preventDefault();
        e.stopPropagation();
        const prev = activeIndexRef.current;
        const nextIdx = prev <= 0 ? total - 1 : prev - 1;
        activeIndexRef.current = nextIdx;
        setActiveIndex(nextIdx);
        return;
      }

      if (!e.ctrlKey && !e.metaKey && !e.altKey && /^[1-9]$/.test(e.key)) {
        const idx = Number.parseInt(e.key, 10) - 1;
        if (idx >= 0 && idx < total) {
          e.preventDefault();
          e.stopPropagation();
          activeIndexRef.current = idx;
          setActiveIndex(idx);
        }
      }
    };

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    window.addEventListener("keydown", handleKeyDown, true);

    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [open, openedByMiddleClick, hitTestIndex, descriptors, executeSlot, onClose]);

  if (!open || typeof document === "undefined") {
    return null;
  }

  const activeSector = activeIndex >= 0 ? sectors[activeIndex] ?? null : null;
  const activeTitle = activeSector
    ? isEn
      ? activeSector.desc.titleEn
      : activeSector.desc.titleZh
    : "";

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isEn ? "Action Ring" : "快捷圆盘"}
      style={{ cursor: activeIndex >= 0 ? "pointer" : "default" }}
      onClick={(e) => {
        const idx = hitTestIndex(e.clientX, e.clientY);
        if (idx >= 0 && descriptors[idx]) {
          executeSlot(idx);
          return;
        }
        onClose();
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        onClose();
      }}
      className="fixed inset-0 z-[95] select-none bg-black/22 dark:bg-black/48 backdrop-blur-[2px] transition-opacity duration-150"
    >
      <div
        style={{
          position: "fixed",
          left: centerPos.x - half,
          top: centerPos.y - half,
          width: size,
          height: size,
        }}
        className="pointer-events-none animate-fade-slide"
      >
        {/* Crisp SVG petal ring */}
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          className="pointer-events-none overflow-visible drop-shadow-[0_18px_42px_rgba(15,23,42,0.22)] dark:drop-shadow-[0_22px_50px_rgba(0,0,0,0.62)]"
        >
          {/* Ambient backing halo for outer/inner separation */}
          <circle
            cx={cx}
            cy={cy}
            r={dualRing ? 203 : 155}
            fill="var(--uo-bg-muted)"
            fillOpacity={0.32}
            stroke="var(--uo-border)"
            strokeWidth={1}
            className="pointer-events-none"
          />

          {sectors.map((sector) => {
            const isActive = sector.index === activeIndex;
            return (
              <g key={`${sector.ring}-${sector.desc.id}-${sector.index}`}>
                <path
                  d={sector.path}
                  fill="var(--uo-bg-elevated)"
                  stroke={isActive ? "var(--uo-accent)" : "var(--uo-border)"}
                  strokeWidth={isActive ? 1.8 : 1}
                  className="transition-[stroke,stroke-width] duration-100"
                />
                {isActive && (
                  <path
                    d={sector.path}
                    fill="var(--uo-accent)"
                    fillOpacity={0.14}
                    className="pointer-events-none"
                  />
                )}
              </g>
            );
          })}
        </svg>

        {/* Crisp HTML overlay icons & labels (preserves Windows ClearType sharpness) */}
        {sectors.map((sector) => {
          const isActive = sector.index === activeIndex;
          const fullTitle = isEn ? sector.desc.titleEn : sector.desc.titleZh;
          const shortLabel = getShortLabel(fullTitle, isEn);
          const showIndexBadge = sector.index < 9;

          return (
            <div
              key={`lbl-${sector.desc.id}-${sector.index}`}
              style={{
                position: "absolute",
                left: sector.labelX,
                top: sector.labelY,
                transform: "translate(-50%, -50%)",
                width: sector.isOuterCompact ? 62 : 76,
              }}
              className={`pointer-events-none flex flex-col items-center justify-center text-center transition-transform duration-100 ${
                isActive ? "scale-105" : "scale-100"
              }`}
            >
              <div className="relative flex items-center justify-center">
                <span
                  className={`inline-flex items-center justify-center transition-colors duration-100 ${
                    isActive
                      ? "text-office-blue dark:text-dark-primary"
                      : "text-light-on-surface dark:text-dark-on-surface"
                  }`}
                >
                  {renderSlotIcon(
                    sector.desc.icon,
                    sector.isOuterCompact ? "w-4 h-4" : "w-[18px] h-[18px]"
                  )}
                </span>
                {showIndexBadge && (
                  <span
                    className={`absolute -top-1.5 -right-3 text-[9px] leading-none font-mono tabular-nums px-1 py-[1px] rounded-[3px] border ${
                      isActive
                        ? "border-office-blue/40 bg-light-secondary-container text-office-blue dark:border-dark-primary/40 dark:bg-dark-secondary-container dark:text-dark-primary"
                        : "border-light-outline-variant bg-light-surface-container text-light-on-surface-variant dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant"
                    }`}
                  >
                    {sector.index + 1}
                  </span>
                )}
              </div>

              <span
                className={`mt-1 max-w-full truncate font-medium leading-[13px] ${
                  sector.isOuterCompact ? "text-[10.5px]" : "text-[11.5px]"
                } ${
                  isActive
                    ? "text-office-blue dark:text-dark-primary"
                    : "text-light-on-surface dark:text-dark-on-surface"
                }`}
              >
                {shortLabel}
              </span>

              {sector.shortcutLabel && !sector.isOuterCompact && (
                <span className="mt-0.5 max-w-full truncate font-mono text-[9.5px] leading-none text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {sector.shortcutLabel}
                </span>
              )}
            </div>
          );
        })}

        {/* Center Hub */}
        <div
          onClick={(e) => e.stopPropagation()}
          style={{
            position: "absolute",
            left: cx - hubRadius,
            top: cy - hubRadius,
            width: hubRadius * 2,
            height: hubRadius * 2,
            backgroundColor: "var(--uo-bg-surface)",
            borderColor: activeSector ? "var(--uo-accent)" : "var(--uo-border)",
          }}
          className="pointer-events-auto rounded-full border shadow-[0_6px_18px_rgba(15,23,42,0.12)] dark:shadow-[0_8px_22px_rgba(0,0,0,0.45)] flex flex-col items-center justify-center px-2 text-center transition-colors duration-100"
        >
          <span className="max-w-[82px] truncate text-[9.5px] leading-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {activePluginName}
          </span>

          {activeSector ? (
            <>
              <span className="mt-0.5 max-w-[90px] line-clamp-2 text-[11px] leading-[13.5px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                {activeTitle}
              </span>
              {activeSector.shortcutLabel ? (
                <span className="mt-0.5 font-mono text-[9.5px] leading-none text-office-blue dark:text-dark-primary truncate max-w-[86px]">
                  {activeSector.shortcutLabel}
                </span>
              ) : (
                <span className="mt-0.5 text-[9.5px] leading-none text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {isEn ? "Click to run" : "点击执行"}
                </span>
              )}
            </>
          ) : (
            <span className="mt-1 text-[10px] leading-[13px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {dualRing
                ? isEn
                  ? `${descriptors.length} slots`
                  : `双环 · ${descriptors.length} 槽`
                : isEn
                ? "Select action"
                : "选择快捷命令"}
            </span>
          )}

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onClose();
              onOpenCustomize();
            }}
            className="mt-1.5 inline-flex items-center gap-0.5 rounded-full px-1.5 py-[2px] text-[9.5px] leading-none text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-office-blue dark:hover:text-dark-primary hover:bg-light-surface-container dark:hover:bg-dark-surface-container transition-colors cursor-pointer"
          >
            <SlidersHorizontal className="w-2.5 h-2.5 shrink-0" />
            <span>{isEn ? "Edit" : "自定义"}</span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
