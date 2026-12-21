import { useEffect, useState } from "react";
import type { LayoutMode } from "@uoffice/plugin-sdk";
import {
  detectIsAndroid,
  detectIsMobileLayout,
  detectLayoutMode,
} from "@/runtime/layoutDetect";
import { useSettingsStore } from "@/stores/settingsStore";

export { detectIsAndroid, detectIsMobileLayout, detectLayoutMode };

export function useIsAndroid(): boolean {
  const platform = useSettingsStore((s) => s.systemInfo.platform);
  return detectIsAndroid(platform);
}

export function useLayoutMode(): LayoutMode {
  const platform = useSettingsStore((s) => s.systemInfo.platform);
  const [mode, setMode] = useState<LayoutMode>(() => detectLayoutMode(platform));

  useEffect(() => {
    const update = () => {
      const next = detectLayoutMode(platform);
      setMode((prev) => (prev === next ? prev : next));
    };
    update();
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("resize", update);
    };
  }, [platform]);

  return mode;
}
