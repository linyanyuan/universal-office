import { useEffect, useMemo, useRef, useState } from "react";
import {
  AppWindow,
  Blocks,
  CornerDownLeft,
  ExternalLink,
  RotateCw,
  Search,
  Settings,
} from "lucide-react";
import { PluginIcon } from "@/components/shell/PluginIcon";
import {
  ShellContextMenu,
  type ShellContextMenuSection,
} from "@/components/shell/ShellContextMenu";
import { useT } from "@/i18n";
import {
  detachPluginToWindow,
  dockBackPluginWindow,
  focusDetachedPluginWindow,
  reloadPluginEverywhere,
} from "@/runtime/pluginWindowActions";
import { isNativeTauriRuntime } from "@/services/tauriBridge";
import { usePluginStore } from "@/stores/pluginStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { isUpdateUnskipped, useUpdaterStore } from "@/stores/updaterStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";

const DRAG_ACTIVATION_THRESHOLD_PX = 6;

type DropPosition = "before" | "after";

interface PointerDragState {
  fromIndex: number;
  hoverIndex: number;
  position: DropPosition;
}

function computeTargetIndex(
  fromIndex: number,
  hoverIndex: number,
  position: DropPosition
): number {
  const slot = position === "before" ? hoverIndex : hoverIndex + 1;
  return fromIndex < slot ? slot - 1 : slot;
}

export function ActivityRail() {
  const { t } = useT();
  const plugins = usePluginStore((s) => s.plugins);
  const railOrder = usePluginStore((s) => s.railOrder);
  const reorderRail = usePluginStore((s) => s.reorderRail);
  const getRailPlugins = usePluginStore((s) => s.getRailPlugins);

  const activeView = useWorkspaceStore((s) => s.activeView);
  const activePluginId = useWorkspaceStore((s) => s.activePluginId);
  const detachedPlugins = useWorkspaceStore((s) => s.detachedPlugins);
  const openPluginView = useWorkspaceStore((s) => s.openPluginView);
  const openSystemView = useWorkspaceStore((s) => s.openSystemView);
  const commandPaletteOpen = useWorkspaceStore((s) => s.commandPaletteOpen);
  const setCommandPaletteOpen = useWorkspaceStore((s) => s.setCommandPaletteOpen);
  const addToast = useWorkspaceStore((s) => s.addToast);

  const skippedUpdateVersion = useSettingsStore(
    (s) => s.preferences.skippedUpdateVersion
  );
  const updaterStatus = useUpdaterStore((s) => s.status);
  const updateCheckResult = useUpdaterStore((s) => s.checkResult);
  const hasUpdateBadge =
    updaterStatus === "ready" ||
    isUpdateUnskipped(updateCheckResult, skippedUpdateVersion);

  const [dragState, setDragState] = useState<PointerDragState | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    pluginId: string;
    x: number;
    y: number;
  } | null>(null);
  const itemRefs = useRef<Array<HTMLDivElement | null>>([]);
  const suppressClickRef = useRef(false);
  const activeDragCleanupRef = useRef<(() => void) | null>(null);

  // Depend on plugins + railOrder for reactivity
  void plugins;
  void railOrder;
  const railPlugins = getRailPlugins();

  useEffect(() => {
    return () => {
      activeDragCleanupRef.current?.();
      activeDragCleanupRef.current = null;
    };
  }, []);

  const findDropTarget = (
    clientY: number,
    itemCount: number
  ): { hoverIndex: number; position: DropPosition } | null => {
    const rects: Array<{ index: number; rect: DOMRect }> = [];
    for (let i = 0; i < itemCount; i++) {
      const el = itemRefs.current[i];
      if (el) {
        rects.push({ index: i, rect: el.getBoundingClientRect() });
      }
    }
    if (rects.length === 0) return null;

    if (clientY <= rects[0].rect.top) {
      return { hoverIndex: rects[0].index, position: "before" };
    }
    const last = rects[rects.length - 1];
    if (clientY >= last.rect.bottom) {
      return { hoverIndex: last.index, position: "after" };
    }

    let closest = rects[0];
    let minDistance = Number.POSITIVE_INFINITY;
    for (const entry of rects) {
      const centerY = entry.rect.top + entry.rect.height / 2;
      const dist = Math.abs(clientY - centerY);
      if (dist < minDistance) {
        minDistance = dist;
        closest = entry;
      }
    }
    const midY = closest.rect.top + closest.rect.height / 2;
    return {
      hoverIndex: closest.index,
      position: clientY < midY ? "before" : "after",
    };
  };

  const handleItemPointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    fromIndex: number
  ) => {
    if (e.button !== 0 || railPlugins.length < 2) return;

    activeDragCleanupRef.current?.();
    activeDragCleanupRef.current = null;

    const pointerId = e.pointerId;
    const startX = e.clientX;
    const startY = e.clientY;
    const totalCount = railPlugins.length;

    let isDragging = false;
    let latestTarget: { hoverIndex: number; position: DropPosition } | null = null;
    const prevUserSelect = document.body.style.userSelect;
    const prevCursor = document.body.style.cursor;

    const cleanup = () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerCancel);
      window.removeEventListener("keydown", handleKeyDown);
      if (isDragging) {
        document.body.style.userSelect = prevUserSelect;
        document.body.style.cursor = prevCursor;
      }
      setDragState(null);
      if (activeDragCleanupRef.current === cleanup) {
        activeDragCleanupRef.current = null;
      }
    };

    const handlePointerMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      if (!isDragging) {
        const distance = Math.hypot(ev.clientX - startX, ev.clientY - startY);
        if (distance < DRAG_ACTIVATION_THRESHOLD_PX) return;
        isDragging = true;
        document.body.style.userSelect = "none";
        document.body.style.cursor = "grabbing";
      }
      ev.preventDefault();
      const target = findDropTarget(ev.clientY, totalCount);
      if (target) {
        latestTarget = target;
        setDragState({
          fromIndex,
          hoverIndex: target.hoverIndex,
          position: target.position,
        });
      }
    };

    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      if (isDragging) {
        ev.preventDefault();
        suppressClickRef.current = true;
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 0);
      }
      cleanup();
    };

    const finishDrag = (cancelled: boolean) => {
      const wasDragging = isDragging;
      const finalTarget = latestTarget;
      cleanup();

      if (!wasDragging) return;
      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 0);

      if (cancelled || !finalTarget) return;
      const toIndex = computeTargetIndex(
        fromIndex,
        finalTarget.hoverIndex,
        finalTarget.position
      );
      if (toIndex !== fromIndex) {
        void reorderRail(fromIndex, toIndex).then(() => {
          addToast(t("rail.reorderedToast"), "info");
        });
      }
    };

    const handlePointerUp = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      finishDrag(false);
    };

    const handlePointerCancel = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      finishDrag(true);
    };

    activeDragCleanupRef.current = cleanup;
    window.addEventListener("pointermove", handlePointerMove, { passive: false });
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerCancel);
    window.addEventListener("keydown", handleKeyDown);
  };

  const pendingToIndex =
    dragState !== null
      ? computeTargetIndex(
          dragState.fromIndex,
          dragState.hoverIndex,
          dragState.position
        )
      : null;

  const menuPlugin = useMemo(
    () =>
      contextMenu
        ? railPlugins.find((plugin) => plugin.id === contextMenu.pluginId) ?? null
        : null,
    [contextMenu, railPlugins]
  );

  const canDetachPluginWindow = isNativeTauriRuntime();

  const menuSections = useMemo<ShellContextMenuSection[]>(() => {
    if (!menuPlugin) return [];
    const isDetached = Boolean(detachedPlugins[menuPlugin.id]);
    const sections: ShellContextMenuSection[] = [];

    if (canDetachPluginWindow) {
      sections.push({
        id: "window-actions",
        items: isDetached
          ? [
              {
                id: "focus-detached-window",
                label: t("titlebar.tabMenu.focusDetachedWindow"),
                icon: <AppWindow className="w-3.5 h-3.5" />,
                onSelect: () => {
                  void focusDetachedPluginWindow(menuPlugin.id);
                },
              },
              {
                id: "dock-back-to-main",
                label: t("titlebar.tabMenu.dockBackToMain"),
                icon: <CornerDownLeft className="w-3.5 h-3.5" />,
                onSelect: () => {
                  void dockBackPluginWindow(menuPlugin.id);
                },
              },
            ]
          : [
              {
                id: "open-in-new-window",
                label: t("titlebar.tabMenu.openInNewWindow"),
                icon: <ExternalLink className="w-3.5 h-3.5" />,
                onSelect: () => {
                  void detachPluginToWindow(menuPlugin.id, {
                    viewId: menuPlugin.manifest?.contributes?.views?.[0]?.id,
                    title: menuPlugin.name,
                    icon: menuPlugin.icon,
                  });
                },
              },
            ],
      });
    }

    sections.push({
      id: "plugin-actions",
      items: [
        {
          id: "reload-app",
          label: t("titlebar.tabMenu.reloadApp"),
          icon: <RotateCw className="w-3.5 h-3.5" />,
          onSelect: () => {
            void reloadPluginEverywhere(menuPlugin.id);
          },
        },
      ],
    });

    return sections;
  }, [menuPlugin, detachedPlugins, canDetachPluginWindow, t]);

  return (
    <aside className="w-[48px] shrink-0 flex flex-col items-center justify-between py-gutter-sm border-r border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container/60 dark:bg-dark-surface-container-lowest select-none">
      {/* Top: Global Search Trigger + Dynamic Enabled Plugins (Pointer Events Drag-to-Reorder) */}
      <div className="flex flex-col items-center gap-1.5 w-full">
        <div className="w-full px-1.5 flex justify-center">
          <button
            type="button"
            onClick={() => setCommandPaletteOpen(true)}
            title={t("rail.globalSearch")}
            aria-label={t("rail.globalSearch")}
            className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors duration-state-change ${
              commandPaletteOpen
                ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary"
                : "bg-black/[0.055] dark:bg-white/[0.08] text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-black/[0.10] dark:hover:bg-white/[0.14] hover:text-light-on-surface dark:hover:text-dark-on-surface"
            }`}
          >
            <Search className="w-[17px] h-[17px]" />
          </button>
        </div>

        <div className="w-6 h-px bg-light-outline-variant dark:bg-dark-outline-variant my-0.5 shrink-0" />

        <nav
          className="flex flex-col items-center gap-1.5 w-full px-1.5"
          aria-label={t("rail.ariaLabel")}
        >
        {railPlugins.map((item, index) => {
          const active = activeView === "plugin" && activePluginId === item.id;
          const isDetached = Boolean(detachedPlugins[item.id]);
          const isBeingDragged = dragState?.fromIndex === index;
          const hasPositionChange =
            dragState !== null && pendingToIndex !== dragState.fromIndex;
          const isDropAbove =
            hasPositionChange &&
            dragState.hoverIndex === index &&
            dragState.position === "before";
          const isDropBelow =
            hasPositionChange &&
            dragState.hoverIndex === index &&
            dragState.position === "after";

          return (
            <div
              key={item.id}
              ref={(el) => {
                itemRefs.current[index] = el;
              }}
              onPointerDown={(e) => handleItemPointerDown(e, index)}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setContextMenu({
                  pluginId: item.id,
                  x: e.clientX,
                  y: e.clientY,
                });
              }}
              className={`relative group w-full flex justify-center touch-none transition-transform ${
                isBeingDragged ? "opacity-45 scale-95" : ""
              }`}
            >
              {active && (
                <span className="absolute left-0 top-1.5 bottom-1.5 w-[2.5px] rounded-r bg-office-blue pointer-events-none" />
              )}
              {isDropAbove && (
                <span className="absolute -top-1 left-1 right-1 h-0.5 rounded-full bg-office-blue pointer-events-none" />
              )}
              {isDropBelow && (
                <span className="absolute -bottom-1 left-1 right-1 h-0.5 rounded-full bg-office-blue pointer-events-none" />
              )}
              <button
                type="button"
                onClick={() => {
                  if (suppressClickRef.current) {
                    suppressClickRef.current = false;
                    return;
                  }
                  if (isDetached) {
                    void focusDetachedPluginWindow(item.id);
                    return;
                  }
                  openPluginView(
                    item.id,
                    item.manifest?.contributes?.views?.[0]?.id,
                    undefined,
                    { title: item.name, icon: item.icon }
                  );
                }}
                title={`${item.name} (${
                  item.builtin ? t("rail.builtinTag") : t("rail.installedTag")
                })${isDetached ? ` · ${t("rail.detachedTag")}` : ""} · ${t(
                  "rail.dragToReorder"
                )}`}
                className={`relative w-9 h-9 rounded-sm flex items-center justify-center transition-colors duration-state-change ${
                  active
                    ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary"
                    : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container-high dark:hover:bg-dark-surface-container-high hover:text-light-on-surface dark:hover:text-dark-on-surface"
                }`}
              >
                <PluginIcon
                  name={item.icon}
                  iconUrl={item.iconUrl}
                  pluginId={item.id}
                  className={`w-[18px] h-[18px] ${
                    active || isDetached
                      ? ""
                      : "grayscale opacity-75 group-hover:grayscale-0 group-hover:opacity-100"
                  }`}
                />
                {isDetached && (
                  <span
                    aria-hidden="true"
                    className="absolute top-1 right-1 w-2 h-2 rounded-full bg-emerald-500 dark:bg-emerald-400 ring-2 ring-light-surface-container dark:ring-dark-surface-container-lowest pointer-events-none"
                  />
                )}
              </button>
              <span className="pointer-events-none opacity-0 group-hover:opacity-60 absolute -bottom-0.5 text-[8px] leading-none text-light-outline dark:text-dark-outline">
                •••
              </span>
            </div>
          );
        })}
        </nav>
      </div>

      {/* Bottom: Fixed Core Entries */}
      <div className="flex flex-col items-center gap-1.5 w-full px-1.5">
        <div className="relative w-full flex justify-center">
          {activeView === "marketplace" && (
            <span className="absolute left-0 top-1.5 bottom-1.5 w-[2.5px] rounded-r bg-office-blue" />
          )}
          <button
            type="button"
            onClick={() => openSystemView("marketplace")}
            title={t("rail.pluginMarket")}
            aria-label={t("rail.pluginMarket")}
            className={`w-9 h-9 rounded-sm flex items-center justify-center transition-colors duration-state-change ${
              activeView === "marketplace"
                ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary"
                : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container-high dark:hover:bg-dark-surface-container-high hover:text-light-on-surface dark:hover:text-dark-on-surface"
            }`}
          >
            <Blocks className="w-[18px] h-[18px]" />
          </button>
        </div>

        <div className="relative w-full flex justify-center">
          {activeView === "settings" && (
            <span className="absolute left-0 top-1.5 bottom-1.5 w-[2.5px] rounded-r bg-office-blue" />
          )}
          <button
            type="button"
            onClick={() => openSystemView("settings")}
            title={
              hasUpdateBadge && updateCheckResult?.latestVersion
                ? `${t("rail.settings")} · ${t("statusbar.updateAvailable", {
                    version: updateCheckResult.latestVersion,
                  })}`
                : t("rail.settings")
            }
            aria-label={t("rail.settings")}
            className={`relative w-9 h-9 rounded-sm flex items-center justify-center transition-colors duration-state-change ${
              activeView === "settings"
                ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary"
                : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container-high dark:hover:bg-dark-surface-container-high hover:text-light-on-surface dark:hover:text-dark-on-surface"
            }`}
          >
            <Settings className="w-[18px] h-[18px]" />
            {hasUpdateBadge && (
              <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-office-blue dark:bg-dark-primary ring-2 ring-light-surface-container dark:ring-dark-surface-container-lowest pointer-events-none" />
            )}
          </button>
        </div>
      </div>
      <ShellContextMenu
        open={Boolean(contextMenu && menuPlugin)}
        x={contextMenu?.x ?? 0}
        y={contextMenu?.y ?? 0}
        sections={menuSections}
        onClose={() => setContextMenu(null)}
      />
    </aside>
  );
}
