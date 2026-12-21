import type { LucideProps } from "lucide-react";
import {
  Blocks,
  Bot,
  FileBadge,
  FileCheck,
  FileCheck2,
  FileText,
  GitBranch,
  Kanban,
  Layers,
  NotebookPen,
  Puzzle,
  ScanText,
  Settings,
  Sparkles,
  Wallet,
} from "lucide-react";

const ICON_MAP: Record<string, React.ComponentType<LucideProps>> = {
  "notebook-pen": NotebookPen,
  "file-text": FileText,
  wallet: Wallet,
  "file-check-2": FileCheck2,
  "file-check": FileCheck,
  "file-badge": FileBadge,
  kanban: Kanban,
  "git-branch": GitBranch,
  "scan-text": ScanText,
  blocks: Blocks,
  settings: Settings,
  layers: Layers,
  bot: Bot,
  sparkles: Sparkles,
  puzzle: Puzzle,
};

export interface PluginIconProps extends LucideProps {
  name: string;
}

export function PluginIcon({ name, ...props }: PluginIconProps) {
  const IconComp = ICON_MAP[name] ?? Puzzle;
  return <IconComp {...props} />;
}
