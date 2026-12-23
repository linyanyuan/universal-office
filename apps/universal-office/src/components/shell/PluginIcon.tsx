import { useEffect, useRef, useState } from "react";
import type { LucideProps } from "lucide-react";
import {
  BarChart3,
  Blocks,
  Bookmark,
  Bot,
  Calculator,
  Calendar,
  CheckSquare,
  Clock,
  Code2,
  Compass,
  Database,
  FileBadge,
  FileCheck,
  FileCheck2,
  FileText,
  Film,
  FolderKanban,
  GitBranch,
  Globe,
  Kanban,
  Layers,
  ListTodo,
  Music,
  NotebookPen,
  Palette,
  PenTool,
  Puzzle,
  ScanText,
  Settings,
  Sparkles,
  Table,
  Timer,
  Wallet,
  Wrench,
} from "lucide-react";
import { pluginRuntime } from "@/runtime/pluginRuntime";
import { resolveUpluginUrl } from "@/runtime/upluginUrl";
import { isTauriRuntime } from "@/services/tauriBridge";

const ICON_MAP: Record<string, React.ComponentType<LucideProps>> = {
  "notebook-pen": NotebookPen,
  palette: Palette,
  "file-text": FileText,
  wallet: Wallet,
  "file-check-2": FileCheck2,
  "file-check": FileCheck,
  "file-badge": FileBadge,
  kanban: Kanban,
  "folder-kanban": FolderKanban,
  "git-branch": GitBranch,
  "scan-text": ScanText,
  blocks: Blocks,
  settings: Settings,
  layers: Layers,
  bot: Bot,
  sparkles: Sparkles,
  puzzle: Puzzle,
  timer: Timer,
  clock: Clock,
  calendar: Calendar,
  "check-square": CheckSquare,
  "list-todo": ListTodo,
  table: Table,
  database: Database,
  "code-2": Code2,
  globe: Globe,
  bookmark: Bookmark,
  "pen-tool": PenTool,
  "bar-chart-3": BarChart3,
  music: Music,
  film: Film,
  calculator: Calculator,
  compass: Compass,
  wrench: Wrench,
};

export const BUILTIN_PLUGIN_ICON_NAMES = Object.keys(ICON_MAP);

export interface PluginIconProps extends LucideProps {
  name: string;
  iconUrl?: string;
  pluginId?: string;
  onAllImagesFailed?: () => void;
}

function resolveDevAssetUrl(pluginId: string | undefined, relPath: string): string | null {
  if (!pluginId) return null;
  const devUrl = pluginRuntime.getPlugin(pluginId)?.devUrl;
  if (!devUrl) return null;
  try {
    const clean = relPath.replace(/^\/+/, "");
    // Dev URL may point to http://localhost:5174/ui/index.js or /src/index.ts -> resolve relative to plugin root
    const parsed = new URL(devUrl);
    const parent = parsed.pathname.includes("/ui/") || parsed.pathname.includes("/src/")
      ? new URL("../", parsed)
      : new URL("./", parsed);
    return new URL(clean, parent).href;
  } catch {
    return null;
  }
}

function resolveAssetPath(
  raw: string,
  pluginId?: string
): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^(https?:|data:image\/|blob:|uplugin:)/i.test(trimmed)) {
    return trimmed;
  }
  if (trimmed.includes("/") || /\.(svg|png|jpe?g|webp)$/i.test(trimmed)) {
    const devResolved = resolveDevAssetUrl(pluginId, trimmed);
    if (devResolved) return devResolved;
    if (pluginId && isTauriRuntime()) {
      return resolveUpluginUrl(pluginId, trimmed);
    }
  }
  return null;
}

export function resolveImageCandidates(
  name: string,
  iconUrl?: string,
  pluginId?: string
): string[] {
  const candidates: string[] = [];
  const pushUnique = (url: string | null) => {
    if (url && !candidates.includes(url)) {
      candidates.push(url);
    }
  };

  // Prefer local bundled/dev package icon for installed plugins so opening the
  // marketplace never swaps a fast offline icon for a remote URL.
  const localOrNameSrc = resolveAssetPath(name, pluginId);
  const explicitSrc = iconUrl ? resolveAssetPath(iconUrl, pluginId) : null;

  pushUnique(localOrNameSrc);
  pushUnique(explicitSrc);
  return candidates;
}

export function PluginIcon({
  name,
  iconUrl,
  pluginId,
  onAllImagesFailed,
  className,
  ...props
}: PluginIconProps) {
  const candidates = resolveImageCandidates(name, iconUrl, pluginId);
  const candidatesKey = candidates.join("|");
  const [candidateIndex, setCandidateIndex] = useState(0);
  const onAllImagesFailedRef = useRef(onAllImagesFailed);
  onAllImagesFailedRef.current = onAllImagesFailed;

  useEffect(() => {
    setCandidateIndex(0);
  }, [candidatesKey]);

  useEffect(() => {
    if (candidates.length > 0 && candidateIndex >= candidates.length) {
      onAllImagesFailedRef.current?.();
    }
  }, [candidates.length, candidateIndex]);

  const src = candidates[candidateIndex] ?? null;

  if (src) {
    return (
      <img
        src={src}
        alt=""
        loading="lazy"
        draggable={false}
        onError={() => setCandidateIndex((idx) => idx + 1)}
        className={`${className ?? "w-4 h-4"} object-contain rounded-[4px] shrink-0 transition-all duration-150`}
      />
    );
  }

  const IconComp = ICON_MAP[name] ?? Puzzle;
  return <IconComp className={className} {...props} />;
}
