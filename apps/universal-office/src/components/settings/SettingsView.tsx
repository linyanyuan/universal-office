import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronRight,
  Cloud,
  Code2,
  Copy,
  Cpu,
  Database,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FolderOpen,
  Keyboard,
  Loader2,
  MessageSquarePlus,
  Pencil,
  PlugZap,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Settings,
  Shield,
  ShieldCheck,
  Star,
  Sun,
  Terminal,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import { AppearanceSettingsSection } from "@/components/settings/AppearanceSettingsSection";
import { FeedbackSettingsSection } from "@/components/settings/FeedbackSettingsSection";
import { GeneralSettingsSection } from "@/components/settings/GeneralSettingsSection";
import { MobileMyView } from "@/components/settings/MobileMyView";
import { ModelPickerModal } from "@/components/settings/ModelPickerModal";
import {
  SettingsDisclosure,
  SettingsGroupHeading,
  SettingsPageHeader,
  SettingsPillButton,
  SettingsPillSelect,
  SettingsRow,
  SettingsToggle,
} from "@/components/settings/SettingsPrimitives";
import { ShortcutsSettingsSection } from "@/components/settings/ShortcutsSettingsSection";
import { SyncSettingsSection } from "@/components/settings/SyncSettingsSection";
import { useIsAndroid, useLayoutMode } from "@/hooks/useLayoutMode";
import { useT, type I18nKey } from "@/i18n";
import { isCliProtocol, previewResolvedEndpoints } from "@/runtime/providerPresets";
import {
  isCompatShellRuntime,
  type AiProtocol,
  type AiProviderView,
  type CliLoginLaunchResult,
  type CliProviderStatus,
  type FetchedModelInfo,
  type LocalProviderDiscovery,
  type TestConnectionResult,
} from "@/services/tauriBridge";
import { usePluginStore } from "@/stores/pluginStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useSyncStore } from "@/stores/syncStore";
import { useUpdaterStore } from "@/stores/updaterStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import {
  describePermission,
  getPermissionBadgeClasses,
} from "@/utils/permissionLabels";

type SettingsSection =
  | "general"
  | "appearance"
  | "shortcuts"
  | "ai"
  | "sync"
  | "privacy"
  | "storage"
  | "feedback";

type TranslateFn = (key: I18nKey, vars?: Record<string, string | number>) => string;

const VALID_SETTINGS_SECTIONS = new Set<SettingsSection>([
  "general",
  "appearance",
  "shortcuts",
  "ai",
  "sync",
  "privacy",
  "storage",
  "feedback",
]);

function normalizeSettingsSection(value: unknown): SettingsSection | null {
  if (
    value &&
    typeof value === "object" &&
    "section" in value &&
    typeof (value as { section?: unknown }).section === "string"
  ) {
    return normalizeSettingsSection((value as { section: string }).section);
  }
  if (value === "plugins") return "privacy";
  if (typeof value === "string" && VALID_SETTINGS_SECTIONS.has(value as SettingsSection)) {
    return value as SettingsSection;
  }
  return null;
}

function consumePendingSettingsSection(): SettingsSection {
  if (typeof window === "undefined") return "general";
  const win = window as Window & { __uofficePendingSettingsSection?: string };
  const pending = normalizeSettingsSection(win.__uofficePendingSettingsSection);
  if (pending) {
    delete win.__uofficePendingSettingsSection;
    return pending;
  }
  return "general";
}

interface HeaderPair {
  id: string;
  key: string;
  value: string;
}

interface ProviderDraft {
  id: string;
  name: string;
  protocol: AiProtocol;
  baseUrl: string;
  defaultModel: string;
  models: string[];
  apiKey: string;
  hasExistingKey: boolean;
  existingKeyStorage?: "keyring" | "android-vault" | "memory" | "none";
  clearApiKey: boolean;
  mode: "cloud" | "local" | "cli";
  enabled: boolean;
  proxyUrl: string;
  timeoutSecs: string;
  headers: HeaderPair[];
}

interface AddCustomForm {
  name: string;
  protocol: AiProtocol;
  mode: "cloud" | "local";
  baseUrl: string;
}

type CliKindId = "claude" | "codex" | "gemini";

interface CliCatalogItem {
  providerId: "cli-claude" | "cli-codex" | "cli-gemini";
  kind: CliKindId;
  protocol: "cli_claude" | "cli_codex" | "cli_gemini";
  name: string;
  defaultBaseUrl: string;
  defaultModels: string[];
  installCommand: string;
  loginCommand: string;
  configDirEnvVar: string;
}

const CLI_CATALOG: CliCatalogItem[] = [
  {
    providerId: "cli-claude",
    kind: "claude",
    protocol: "cli_claude",
    name: "Claude Code",
    defaultBaseUrl: "cli://claude",
    defaultModels: ["sonnet", "opus", "haiku"],
    installCommand: "npm install -g @anthropic-ai/claude-code",
    loginCommand: "claude auth login",
    configDirEnvVar: "CLAUDE_CONFIG_DIR",
  },
  {
    providerId: "cli-codex",
    kind: "codex",
    protocol: "cli_codex",
    name: "OpenAI Codex",
    defaultBaseUrl: "cli://codex",
    defaultModels: ["gpt-5.3-codex", "gpt-5.2-codex", "o4-mini"],
    installCommand: "npm install -g @openai/codex",
    loginCommand: "codex login",
    configDirEnvVar: "CODEX_HOME",
  },
  {
    providerId: "cli-gemini",
    kind: "gemini",
    protocol: "cli_gemini",
    name: "Gemini CLI",
    defaultBaseUrl: "cli://gemini",
    defaultModels: ["gemini-2.5-pro", "gemini-2.5-flash"],
    installCommand: "npm install -g @google/gemini-cli",
    loginCommand: "gemini",
    configDirEnvVar: "GEMINI_CLI_HOME",
  },
];

const BUILTIN_PROVIDER_IDS = new Set([
  "deepseek",
  "openai",
  "anthropic",
  "google",
  "ollama",
  "lmstudio",
  "cli-claude",
  "cli-codex",
  "cli-gemini",
]);

function extractErrorMessage(err: unknown, fallback: string): string {
  if (!err) return fallback;
  if (typeof err === "string") return err;
  if (err instanceof Error) return err.message || String(err);
  if (typeof err === "object") {
    const obj = err as Record<string, unknown>;
    if (typeof obj.detail === "string" && obj.detail.trim()) return obj.detail.trim();
    if (typeof obj.message === "string" && obj.message.trim()) return obj.message.trim();
    if (typeof obj.error === "string" && obj.error.trim()) return obj.error.trim();
  }
  return String(err);
}

function protocolBadgeLabel(protocol: AiProtocol, t: TranslateFn): string {
  switch (protocol) {
    case "cli_claude":
      return "Claude CLI";
    case "cli_codex":
      return "Codex CLI";
    case "cli_gemini":
      return "Gemini CLI";
    case "anthropic":
      return t("settings.ai.protocolAnthropic");
    case "google":
      return "Gemini";
    default:
      return t("settings.ai.protocolOpenai");
  }
}

function isCliProvider(
  p: Pick<AiProviderView, "id" | "mode" | "protocol">
): boolean {
  return p.mode === "cli" || isCliProtocol(p.protocol) || p.id.startsWith("cli-");
}

function isLocalProvider(
  p: Pick<AiProviderView, "id" | "mode" | "baseUrl" | "protocol">
): boolean {
  if (isCliProvider(p)) return false;
  return (
    p.mode === "local" ||
    p.id === "ollama" ||
    p.id === "lmstudio" ||
    p.baseUrl.includes("localhost") ||
    p.baseUrl.includes("127.0.0.1")
  );
}

function getCliCatalogById(id: string): CliCatalogItem | undefined {
  return CLI_CATALOG.find((c) => c.providerId === id);
}

function getCliCatalogByProtocol(protocol: AiProtocol): CliCatalogItem | undefined {
  return CLI_CATALOG.find((c) => c.protocol === protocol);
}

function matchLocalDiscovery(
  p: Pick<AiProviderView, "id" | "baseUrl">,
  discoveries: LocalProviderDiscovery[]
): LocalProviderDiscovery | undefined {
  const byId = discoveries.find((d) => d.kind === p.id);
  if (byId) return byId;
  const lowerUrl = p.baseUrl.toLowerCase();
  if (lowerUrl.includes(":11434")) {
    return discoveries.find((d) => d.kind === "ollama");
  }
  if (lowerUrl.includes(":1234")) {
    return discoveries.find((d) => d.kind === "lmstudio");
  }
  return undefined;
}

function buildDraftFromProvider(p: AiProviderView): ProviderDraft {
  const cli = isCliProvider(p);
  const local = isLocalProvider(p);
  const models = p.models.length > 0 ? [...p.models] : [p.defaultModel].filter(Boolean);
  const headers: HeaderPair[] = Object.entries(p.headers ?? {}).map(([k, v], idx) => ({
    id: `hdr-${idx}-${k}`,
    key: k,
    value: v,
  }));
  return {
    id: p.id,
    name: p.name,
    protocol: p.protocol,
    baseUrl: p.baseUrl,
    defaultModel: p.defaultModel || models[0] || "",
    models,
    apiKey: "",
    hasExistingKey: p.hasApiKey,
    existingKeyStorage: p.keyStorage,
    clearApiKey: false,
    mode: cli ? "cli" : local ? "local" : "cloud",
    enabled: p.enabled,
    proxyUrl: p.proxyUrl ?? "",
    timeoutSecs: p.timeoutSecs ? String(p.timeoutSecs) : "",
    headers,
  };
}

function buildDraftFromCliCatalog(
  item: CliCatalogItem,
  status?: CliProviderStatus,
  saved?: AiProviderView
): ProviderDraft {
  if (saved) {
    const base = buildDraftFromProvider(saved);
    const models =
      base.models.length > 0
        ? base.models
        : status?.defaultModels?.length
        ? [...status.defaultModels]
        : [...item.defaultModels];
    return {
      ...base,
      protocol: item.protocol,
      mode: "cli",
      baseUrl: base.baseUrl.trim() || item.defaultBaseUrl,
      models,
      defaultModel: base.defaultModel || models[0] || "",
    };
  }
  const models =
    status?.defaultModels && status.defaultModels.length > 0
      ? [...status.defaultModels]
      : [...item.defaultModels];
  return {
    id: item.providerId,
    name: status?.name || item.name,
    protocol: item.protocol,
    baseUrl: item.defaultBaseUrl,
    defaultModel: models[0] || "",
    models,
    apiKey: "",
    hasExistingKey: false,
    clearApiKey: false,
    mode: "cli",
    enabled: false,
    proxyUrl: "",
    timeoutSecs: "",
    headers: [],
  };
}

function buildVirtualLmStudioProvider(
  discovery?: LocalProviderDiscovery
): AiProviderView {
  const models =
    discovery && discovery.models.length > 0
      ? discovery.models.map((m) => m.id)
      : ["local-model"];
  return {
    id: "lmstudio",
    name: discovery?.name || "LM Studio",
    protocol: "openai_compatible",
    baseUrl: discovery?.baseUrl || "http://127.0.0.1:1234/v1",
    models,
    defaultModel: models[0] || "local-model",
    enabled: false,
    mode: "local",
    hasApiKey: false,
    keyStorage: "none",
  };
}

function buildHeadersRecord(pairs: HeaderPair[]): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  for (const row of pairs) {
    const k = row.key.trim();
    if (k) out[k] = row.value.trim();
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function parseTimeoutSecs(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number.parseInt(trimmed, 10);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.min(600, Math.max(5, num));
}

export function SettingsView({ isActive = true }: { isActive?: boolean }) {
  const { t, locale } = useT();
  const layoutMode = useLayoutMode();
  const isMobile = layoutMode === "mobile";
  const isAndroid = useIsAndroid();
  const providers = useSettingsStore((s) => s.providers);
  const saveProvider = useSettingsStore((s) => s.saveProvider);
  const toggleProviderEnabled = useSettingsStore((s) => s.toggleProviderEnabled);
  const deleteProvider = useSettingsStore((s) => s.deleteProvider);
  const fetchProviderModels = useSettingsStore((s) => s.fetchProviderModels);
  const testProviderConnection = useSettingsStore((s) => s.testProviderConnection);
  const localDiscoveries = useSettingsStore((s) => s.localDiscoveries);
  const discoveringLocal = useSettingsStore((s) => s.discoveringLocal);
  const discoverLocalProviders = useSettingsStore((s) => s.discoverLocalProviders);
  const cliStatuses = useSettingsStore((s) => s.cliStatuses);
  const detectingCli = useSettingsStore((s) => s.detectingCli);
  const detectCliProviders = useSettingsStore((s) => s.detectCliProviders);
  const launchCliLogin = useSettingsStore((s) => s.launchCliLogin);
  const requireWriteConfirmation = useSettingsStore((s) => s.requireWriteConfirmation);
  const setRequireWriteConfirmation = useSettingsStore(
    (s) => s.setRequireWriteConfirmation
  );
  const allowOfflineDemoMode = useSettingsStore((s) => s.allowOfflineDemoMode);
  const setAllowOfflineDemoMode = useSettingsStore((s) => s.setAllowOfflineDemoMode);
  const systemInfo = useSettingsStore((s) => s.systemInfo);
  const refreshSystemInfo = useSettingsStore((s) => s.refreshSystemInfo);
  const openDataDir = useSettingsStore((s) => s.openDataDir);
  const pickDataDir = useSettingsStore((s) => s.pickDataDir);
  const setDataDir = useSettingsStore((s) => s.setDataDir);
  const resetDataDir = useSettingsStore((s) => s.resetDataDir);
  const restartApp = useSettingsStore((s) => s.restartApp);

  const plugins = usePluginStore((s) => s.plugins);
  const addToast = useWorkspaceStore((s) => s.addToast);
  const mobileSettingsSection = useWorkspaceStore((s) => s.mobileSettingsSection);
  const setMobileSettingsSection = useWorkspaceStore((s) => s.setMobileSettingsSection);
  const syncEnabled = useSyncStore((s) =>
    Boolean(s.config?.enabled && s.config.provider !== "none")
  );
  const syncHasError = useSyncStore((s) =>
    Boolean(
      s.config?.enabled &&
        s.config.provider !== "none" &&
        s.status.lastResult &&
        !s.status.lastResult.ok
    )
  );

  const [section, setSection] = useState<SettingsSection>(() => {
    if (isMobile) {
      const fromStore = normalizeSettingsSection(
        useWorkspaceStore.getState().mobileSettingsSection
      );
      if (fromStore) return fromStore;
    }
    return consumePendingSettingsSection();
  });
  const [navSearch, setNavSearch] = useState("");
  const [mobileAiDetailOpen, setMobileAiDetailOpen] = useState(false);
  const [selectedProviderId, setSelectedProviderId] = useState<string>("");
  const [providerGroupOpenOverrides, setProviderGroupOpenOverrides] = useState<
    Partial<Record<"cloud" | "local" | "cli", boolean>>
  >({});
  const [draft, setDraft] = useState<ProviderDraft | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [copiedPath, setCopiedPath] = useState(false);
  const [showTechCodes, setShowTechCodes] = useState(false);

  // Storage directory state
  const [newDirInput, setNewDirInput] = useState("");
  const [migrateData, setMigrateData] = useState(true);
  const [applyingDataDir, setApplyingDataDir] = useState(false);
  const [resettingDataDir, setResettingDataDir] = useState(false);
  const [restartingApp, setRestartingApp] = useState(false);
  const [lastDirMessage, setLastDirMessage] = useState<string | null>(null);

  // Detail panel sub-states
  const [showApiKey, setShowApiKey] = useState(false);
  const [newModelInput, setNewModelInput] = useState("");
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [pickerState, setPickerState] = useState<{
    open: boolean;
    models: FetchedModelInfo[];
    source: string;
  }>({ open: false, models: [], source: "" });

  const [testing, setTesting] = useState(false);
  const [checkTools, setCheckTools] = useState(false);
  const [testResult, setTestResult] = useState<TestConnectionResult | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [launchingCliLogin, setLaunchingCliLogin] = useState(false);
  const [cliLoginResult, setCliLoginResult] = useState<CliLoginLaunchResult | null>(null);
  const [copiedCliCmd, setCopiedCliCmd] = useState<string | null>(null);
  const didAutoDiscoverRef = useRef(false);

  // Add Custom Provider lightweight modal
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [addForm, setAddForm] = useState<AddCustomForm>({
    name: "",
    protocol: "openai_compatible",
    mode: "cloud",
    baseUrl: "https://api.openai.com/v1",
  });
  const [creatingCustom, setCreatingCustom] = useState(false);

  const detailScrollRef = useRef<HTMLDivElement | null>(null);
  const advancedSectionRef = useRef<HTMLDivElement | null>(null);
  const providerNameInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (section === "storage") {
      void refreshSystemInfo();
    }
  }, [section, refreshSystemInfo]);

  // Auto-discover local services & local subscription CLIs when opening AI settings on desktop
  useEffect(() => {
    if (section !== "ai" || isAndroid) return;
    if (didAutoDiscoverRef.current) return;
    didAutoDiscoverRef.current = true;
    void discoverLocalProviders().catch(() => {});
    void detectCliProviders().catch(() => {});
  }, [section, isAndroid, discoverLocalProviders, detectCliProviders]);

  useEffect(() => {
    const onOpenSection = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail;
      const normalized = normalizeSettingsSection(detail);
      if (normalized) {
        const win = window as Window & { __uofficePendingSettingsSection?: string };
        delete win.__uofficePendingSettingsSection;
        setSection(normalized);
      }
    };
    window.addEventListener("uoffice:open-settings-section", onOpenSection);
    return () => {
      window.removeEventListener("uoffice:open-settings-section", onOpenSection);
    };
  }, []);

  // Sync mobile sub-section navigation with workspaceStore
  useEffect(() => {
    if (!isMobile) return;
    const normalized = normalizeSettingsSection(mobileSettingsSection);
    if (normalized) {
      setSection(normalized);
      if (normalized !== "ai") {
        setMobileAiDetailOpen(false);
      }
    } else {
      setMobileAiDetailOpen(false);
    }
  }, [isMobile, mobileSettingsSection]);

  // Handle Android / mobile hardware back events inside settings sub-pages
  useEffect(() => {
    if (!isMobile || !isActive) return;
    const onMobileSettingsBack = (event: Event) => {
      if (event.defaultPrevented) return;
      if (addModalOpen) {
        event.preventDefault();
        setAddModalOpen(false);
        return;
      }
      if (pickerState.open) {
        event.preventDefault();
        setPickerState((prev) => ({ ...prev, open: false }));
        return;
      }
      if (section === "ai" && mobileAiDetailOpen) {
        event.preventDefault();
        setMobileAiDetailOpen(false);
        return;
      }
      if (useWorkspaceStore.getState().mobileSettingsSection !== null) {
        event.preventDefault();
        setMobileSettingsSection(null);
      }
    };
    window.addEventListener("uoffice:mobile-settings-back", onMobileSettingsBack);
    return () => {
      window.removeEventListener("uoffice:mobile-settings-back", onMobileSettingsBack);
    };
  }, [
    isMobile,
    isActive,
    addModalOpen,
    pickerState.open,
    section,
    mobileAiDetailOpen,
    setMobileSettingsSection,
  ]);

  // Close keep-alive modal portals when switching away from Settings
  useEffect(() => {
    if (!isActive) {
      setAddModalOpen(false);
      setPickerState((prev) => (prev.open ? { ...prev, open: false } : prev));
    }
  }, [isActive]);

  // Escape key closes Add Custom Provider modal
  useEffect(() => {
    if (!addModalOpen || !isActive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (document.querySelector('[data-shortcut-recording="true"]')) return;
      const ws = useWorkspaceStore.getState();
      if (
        ws.commandPaletteOpen ||
        ws.confirmDialog !== null ||
        useUpdaterStore.getState().modalOpen
      ) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      setAddModalOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [addModalOpen, isActive]);

  // Sort providers: configured/enabled first, then mainstream builtins in familiar order, then custom
  const orderedProviders = useMemo(() => {
    const builtinOrder = [
      "deepseek",
      "openai",
      "anthropic",
      "google",
      "ollama",
      "lmstudio",
      "cli-claude",
      "cli-codex",
      "cli-gemini",
    ];
    return [...providers].sort((a, b) => {
      const aCustom = !BUILTIN_PROVIDER_IDS.has(a.id);
      const bCustom = !BUILTIN_PROVIDER_IDS.has(b.id);
      if (aCustom !== bCustom) return aCustom ? 1 : -1;
      if (!aCustom && !bCustom) {
        return builtinOrder.indexOf(a.id) - builtinOrder.indexOf(b.id);
      }
      return (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
    });
  }, [providers]);

  const cloudProviders = useMemo(
    () => orderedProviders.filter((p) => !isLocalProvider(p) && !isCliProvider(p)),
    [orderedProviders]
  );

  const localProviders = useMemo(() => {
    const savedLocal = orderedProviders.filter((p) => isLocalProvider(p));
    if (!isAndroid && !savedLocal.some((p) => p.id === "lmstudio")) {
      const lmDisc = localDiscoveries.find((d) => d.kind === "lmstudio");
      return [...savedLocal, buildVirtualLmStudioProvider(lmDisc)];
    }
    return savedLocal;
  }, [orderedProviders, isAndroid, localDiscoveries]);

  const cliEntries = useMemo(() => {
    if (isAndroid) return [];
    return CLI_CATALOG.map((item) => {
      const saved = providers.find(
        (p) => p.id === item.providerId || p.protocol === item.protocol
      );
      const status = cliStatuses.find(
        (s) => s.kind === item.kind || s.protocol === item.protocol
      );
      return { item, saved, status };
    });
  }, [isAndroid, providers, cliStatuses]);

  const cloudReadyCount = useMemo(
    () => cloudProviders.filter((p) => p.enabled && p.hasApiKey).length,
    [cloudProviders]
  );

  const localReadyCount = useMemo(
    () =>
      localProviders.filter((p) => {
        const disc = matchLocalDiscovery(p, localDiscoveries);
        const savedInDb = providers.some((sp) => sp.id === p.id);
        return Boolean(disc?.online) || (savedInDb && p.enabled);
      }).length,
    [localProviders, localDiscoveries, providers]
  );

  const cliReadyCount = useMemo(
    () =>
      cliEntries.filter(
        ({ status, saved }) =>
          Boolean(status?.installed && status?.loggedIn) || Boolean(saved?.enabled)
      ).length,
    [cliEntries]
  );

  const totalProviderCount =
    cloudProviders.length + localProviders.length + cliEntries.length;
  const totalReadyCount = cloudReadyCount + localReadyCount + cliReadyCount;

  const isProviderGroupExpanded = (
    group: "cloud" | "local" | "cli",
    readyCount: number
  ): boolean => {
    if (isMobile) return true;
    const override = providerGroupOpenOverrides[group];
    if (override !== undefined) return override;
    if (totalReadyCount === 0) return true;
    return readyCount > 0;
  };

  const cloudGroupExpanded = isProviderGroupExpanded("cloud", cloudReadyCount);
  const localGroupExpanded = isProviderGroupExpanded("local", localReadyCount);
  const cliGroupExpanded = isProviderGroupExpanded("cli", cliReadyCount);

  const toggleProviderGroup = (
    group: "cloud" | "local" | "cli",
    currentExpanded: boolean
  ) => {
    setProviderGroupOpenOverrides((prev) => ({
      ...prev,
      [group]: !currentExpanded,
    }));
  };

  const visibleProviderGroups: Array<{
    key: "cloud" | "local" | "cli";
    expanded: boolean;
    readyCount: number;
  }> = [
    ...(cloudProviders.length > 0
      ? [{ key: "cloud" as const, expanded: cloudGroupExpanded, readyCount: cloudReadyCount }]
      : []),
    ...(localProviders.length > 0
      ? [{ key: "local" as const, expanded: localGroupExpanded, readyCount: localReadyCount }]
      : []),
    ...(!isAndroid && cliEntries.length > 0
      ? [{ key: "cli" as const, expanded: cliGroupExpanded, readyCount: cliReadyCount }]
      : []),
  ];

  const hasCollapsedProviderGroup = visibleProviderGroups.some((g) => !g.expanded);
  const hasUnusedProviderGroup = visibleProviderGroups.some((g) => g.readyCount === 0);

  const handleBulkToggleProviderGroups = () => {
    if (hasCollapsedProviderGroup) {
      setProviderGroupOpenOverrides({ cloud: true, local: true, cli: true });
    } else if (hasUnusedProviderGroup) {
      setProviderGroupOpenOverrides({
        cloud: cloudReadyCount > 0,
        local: localReadyCount > 0,
        cli: cliReadyCount > 0,
      });
    } else {
      setProviderGroupOpenOverrides({ cloud: false, local: false, cli: false });
    }
  };

  // Keep a valid selected provider whenever providers / detections load or change
  useEffect(() => {
    const cliItem = getCliCatalogById(selectedProviderId);
    if (cliItem && !isAndroid) {
      if (!dirty) {
        const saved = providers.find(
          (p) => p.id === cliItem.providerId || p.protocol === cliItem.protocol
        );
        const status = cliStatuses.find(
          (s) => s.kind === cliItem.kind || s.protocol === cliItem.protocol
        );
        setDraft(buildDraftFromCliCatalog(cliItem, status, saved));
      }
      return;
    }

    if (selectedProviderId === "lmstudio" && !isAndroid) {
      const savedLm = providers.find((p) => p.id === "lmstudio");
      if (!savedLm) {
        if (!dirty) {
          const lmDisc = localDiscoveries.find((d) => d.kind === "lmstudio");
          setDraft(buildDraftFromProvider(buildVirtualLmStudioProvider(lmDisc)));
        }
        return;
      }
    }

    if (orderedProviders.length === 0) {
      setSelectedProviderId("");
      setDraft(null);
      return;
    }
    const existing = orderedProviders.find((p) => p.id === selectedProviderId);
    if (!existing) {
      const firstReady =
        orderedProviders.find(
          (p) => p.enabled && (p.hasApiKey || isLocalProvider(p) || isCliProvider(p))
        ) ?? orderedProviders[0];
      setSelectedProviderId(firstReady.id);
      setDraft(buildDraftFromProvider(firstReady));
      setDirty(false);
      setShowApiKey(false);
      setFetchError(null);
      setTestResult(null);
      setCliLoginResult(null);
      setConfirmDelete(false);
      setAdvancedOpen(
        Boolean(
          firstReady.proxyUrl ||
            (firstReady.timeoutSecs && firstReady.timeoutSecs !== 60) ||
            Object.keys(firstReady.headers ?? {}).length > 0
        )
      );
    } else if (!dirty) {
      setDraft(buildDraftFromProvider(existing));
    }
  }, [
    orderedProviders,
    providers,
    selectedProviderId,
    dirty,
    isAndroid,
    cliStatuses,
    localDiscoveries,
  ]);

  const handleSelectProvider = (p: AiProviderView) => {
    setSelectedProviderId(p.id);
    setDraft(buildDraftFromProvider(p));
    setDirty(false);
    setShowApiKey(false);
    setNewModelInput("");
    setFetchError(null);
    setTestResult(null);
    setCliLoginResult(null);
    setConfirmDelete(false);
    setAdvancedOpen(
      Boolean(
        p.proxyUrl ||
          (p.timeoutSecs && p.timeoutSecs !== 60) ||
          Object.keys(p.headers ?? {}).length > 0
      )
    );
    if (isMobile) {
      setMobileAiDetailOpen(true);
    }
    detailScrollRef.current?.scrollTo({ top: 0 });
  };

  const handleSelectCliProvider = (
    item: CliCatalogItem,
    status?: CliProviderStatus,
    saved?: AiProviderView
  ) => {
    const nextDraft = buildDraftFromCliCatalog(item, status, saved);
    setSelectedProviderId(item.providerId);
    setDraft(nextDraft);
    setDirty(false);
    setShowApiKey(false);
    setNewModelInput("");
    setFetchError(null);
    setTestResult(null);
    setCliLoginResult(null);
    setConfirmDelete(false);
    setAdvancedOpen(
      Boolean(
        (nextDraft.baseUrl && !nextDraft.baseUrl.startsWith("cli://")) ||
          nextDraft.proxyUrl ||
          (nextDraft.timeoutSecs && nextDraft.timeoutSecs !== "60") ||
          nextDraft.headers.length > 0
      )
    );
    if (isMobile) {
      setMobileAiDetailOpen(true);
    }
    detailScrollRef.current?.scrollTo({ top: 0 });
  };

  const handleScanLocalProviders = async () => {
    try {
      const list = await discoverLocalProviders();
      const onlineCount = list.filter((d) => d.online).length;
      const modelCount = list.reduce(
        (acc, d) => acc + (d.online ? d.models.length : 0),
        0
      );
      addToast(
        t("settings.ai.localScanToast", { online: onlineCount, models: modelCount }),
        onlineCount > 0 ? "success" : "info"
      );
    } catch (err) {
      addToast(extractErrorMessage(err, t("common.unknownError")), "error");
    }
  };

  const handleDetectCliProviders = async (feedbackKind?: CliKindId) => {
    try {
      const list = await detectCliProviders();
      if (feedbackKind) {
        const st = list.find((s) => s.kind === feedbackKind);
        const displayName = st?.name || feedbackKind;
        if (st?.installed && st.loggedIn) {
          addToast(
            t("settings.ai.cliLoginDetectedToast", { name: displayName }),
            "success"
          );
        } else if (st?.installed) {
          addToast(
            t("settings.ai.cliStillNotLoggedInToast", { name: displayName }),
            "warning"
          );
        } else {
          addToast(
            t("settings.ai.cliNotInstalledToast", { name: displayName }),
            "info"
          );
        }
      }
    } catch (err) {
      addToast(extractErrorMessage(err, t("common.unknownError")), "error");
    }
  };

  const handleLaunchCliLogin = async (
    kind: CliKindId,
    customBinary?: string,
    proxyUrl?: string | null,
    headers?: Record<string, string> | null
  ) => {
    setLaunchingCliLogin(true);
    setCliLoginResult(null);
    try {
      const res = await launchCliLogin(kind, customBinary, proxyUrl, headers);
      setCliLoginResult(res);
      if (res.launched) {
        addToast(res.message, "info");
      } else {
        addToast(res.message, "warning");
      }
    } catch (err) {
      addToast(extractErrorMessage(err, t("common.unknownError")), "error");
    } finally {
      setLaunchingCliLogin(false);
    }
  };

  const handleCopyCliCommand = async (cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedCliCmd(cmd);
      addToast(t("settings.ai.cliCopyCmdToast"), "info");
      setTimeout(() => {
        setCopiedCliCmd((prev) => (prev === cmd ? null : prev));
      }, 1800);
    } catch {
      addToast(t("settings.storage.toastManualCopy"), "info");
    }
  };

  const updateDraft = (patch: Partial<ProviderDraft>) => {
    setDraft((prev) => (prev ? { ...prev, ...patch } : prev));
    setDirty(true);
  };

  const endpointPreview = useMemo(() => {
    if (!draft) return { chatUrl: "", modelsUrl: "", verbatim: false };
    return previewResolvedEndpoints(draft.protocol, draft.baseUrl, draft.defaultModel);
  }, [draft?.protocol, draft?.baseUrl, draft?.defaultModel]);

  const handleAddModelTag = () => {
    if (!draft) return;
    const id = newModelInput.trim();
    if (!id) return;
    const exists = draft.models.includes(id);
    const nextModels = exists ? draft.models : [...draft.models, id];
    updateDraft({
      models: nextModels,
      defaultModel: draft.defaultModel || id,
    });
    setNewModelInput("");
  };

  const handleRemoveModelTag = (modelId: string) => {
    if (!draft) return;
    const nextModels = draft.models.filter((m) => m !== modelId);
    const nextDefault =
      draft.defaultModel === modelId ? nextModels[0] ?? "" : draft.defaultModel;
    updateDraft({
      models: nextModels,
      defaultModel: nextDefault,
    });
  };

  const handleFetchModels = async () => {
    if (!draft) return;
    if (!draft.baseUrl.trim()) {
      setFetchError(t("settings.ai.errBaseUrlRequired"));
      return;
    }
    setFetchingModels(true);
    setFetchError(null);
    try {
      const res = await fetchProviderModels({
        providerId: !draft.clearApiKey ? draft.id : null,
        protocol: draft.protocol,
        baseUrl: draft.baseUrl.trim(),
        apiKey: draft.apiKey.trim() || null,
        headers: buildHeadersRecord(draft.headers) ?? null,
        proxyUrl: draft.proxyUrl.trim() || null,
        timeoutSecs: parseTimeoutSecs(draft.timeoutSecs),
      });
      if (res.models.length === 0) {
        setFetchError(t("settings.ai.errNoRemoteModels"));
      } else {
        setPickerState({
          open: true,
          models: res.models,
          source: res.source,
        });
      }
    } catch (err) {
      setFetchError(extractErrorMessage(err, t("common.unknownError")));
    } finally {
      setFetchingModels(false);
    }
  };

  const handleTestConnection = async () => {
    if (!draft) return;
    const isCliDraft = draft.mode === "cli" || isCliProtocol(draft.protocol);
    const cliCatalog = getCliCatalogById(draft.id) ?? getCliCatalogByProtocol(draft.protocol);
    const baseUrl = draft.baseUrl.trim() || (cliCatalog?.defaultBaseUrl ?? "");
    const modelId = draft.defaultModel.trim() || draft.models[0] || "";
    if (!isCliDraft && !baseUrl) {
      setTestResult({ ok: false, latencyMs: 0, message: t("settings.ai.errBaseUrlRequired") });
      return;
    }
    if (!modelId) {
      setTestResult({ ok: false, latencyMs: 0, message: t("settings.ai.errModelRequired") });
      return;
    }

    setTesting(true);
    setTestResult(null);
    try {
      const res = await testProviderConnection({
        providerId: !draft.clearApiKey ? draft.id : null,
        protocol: draft.protocol,
        baseUrl,
        modelId,
        apiKey: isCliDraft ? null : draft.apiKey.trim() || null,
        headers: buildHeadersRecord(draft.headers) ?? null,
        proxyUrl: draft.proxyUrl.trim() || null,
        timeoutSecs: parseTimeoutSecs(draft.timeoutSecs),
        checkTools: isCliDraft ? false : checkTools,
      });
      setTestResult(res);
    } catch (err) {
      setTestResult({
        ok: false,
        latencyMs: 0,
        message: extractErrorMessage(err, t("common.unknownError")),
      });
    } finally {
      setTesting(false);
    }
  };

  const saveDraftInternal = async (forceEnable?: boolean) => {
    if (!draft) return;

    const isCliDraft = draft.mode === "cli" || isCliProtocol(draft.protocol);
    const cliCatalog = getCliCatalogById(draft.id) ?? getCliCatalogByProtocol(draft.protocol);
    const baseUrl = isCliDraft
      ? draft.baseUrl.trim() || cliCatalog?.defaultBaseUrl || "cli://claude"
      : draft.baseUrl.trim();

    if (!isCliDraft && !/^https?:\/\//i.test(baseUrl)) {
      addToast(t("settings.ai.errBaseUrlScheme"), "error");
      return;
    }

    const models = [...draft.models];
    const pendingInput = newModelInput.trim();
    if (pendingInput && !models.includes(pendingInput)) {
      models.push(pendingInput);
    }
    const defaultModel = draft.defaultModel.trim() || models[0] || "";
    if (defaultModel && !models.includes(defaultModel)) {
      models.unshift(defaultModel);
    }

    const newKey =
      isCliDraft || draft.clearApiKey ? undefined : draft.apiKey.trim() || undefined;
    // Automatically enable provider when the user enters a new API key for a disabled provider
    const effectiveEnabled =
      typeof forceEnable === "boolean"
        ? forceEnable
        : isCliDraft
        ? draft.enabled
        : draft.clearApiKey
        ? draft.mode === "local"
          ? draft.enabled
          : false
        : newKey
        ? true
        : draft.enabled;

    const displayName = draft.name.trim() || draft.id;
    const headersRecord = buildHeadersRecord(draft.headers);
    const parsedTimeout = parseTimeoutSecs(draft.timeoutSecs);
    const trimmedProxy = draft.proxyUrl.trim() || null;

    setSaving(true);
    try {
      await saveProvider(
        {
          id: draft.id.trim(),
          name: displayName,
          protocol: draft.protocol,
          baseUrl,
          models,
          defaultModel,
          enabled: effectiveEnabled,
          mode: isCliDraft ? "cli" : draft.mode,
          headers: headersRecord,
          timeoutSecs: parsedTimeout,
          proxyUrl: trimmedProxy,
        },
        newKey,
        !isCliDraft && draft.clearApiKey ? true : undefined
      );
      setNewModelInput("");
      setDirty(false);
      const updated = useSettingsStore.getState().providers.find((p) => p.id === draft.id);
      if (updated) {
        setDraft(buildDraftFromProvider(updated));
      }
      addToast(
        !isCliDraft && draft.clearApiKey
          ? t("settings.ai.toastKeyCleared", { name: displayName })
          : newKey || forceEnable === true
          ? t("settings.ai.toastSavedAutoEnabled", { name: displayName })
          : t("settings.ai.toastSaved", { name: displayName }),
        "success"
      );

      // Refresh local CLI status card after saving (e.g. newly configured CLAUDE_CONFIG_DIR / CODEX_HOME / custom binary)
      if (isCliDraft) {
        void detectCliProviders().catch(() => {});
      }

      // Non-blocking background remote model discovery on newly provided cloud API key
      if (!isCliDraft && draft.mode === "cloud" && newKey && models.length <= 5) {
        void fetchProviderModels({
          providerId: draft.id.trim(),
          protocol: draft.protocol,
          baseUrl,
          apiKey: null,
          headers: headersRecord ?? null,
          proxyUrl: trimmedProxy,
          timeoutSecs: parsedTimeout,
        })
          .then((res) => {
            if (res.models.length > 0) {
              addToast(
                t("settings.ai.toastBgModelsFetched", { count: res.models.length }),
                "info"
              );
            }
          })
          .catch(() => {
            // Silently ignore background model fetch failures
          });
      }
    } catch (err) {
      addToast(
        t("settings.ai.toastSaveFailed", {
          reason: extractErrorMessage(err, t("common.unknownError")),
        }),
        "error"
      );
    } finally {
      setSaving(false);
    }
  };

  const handleSaveDraft = async (e?: React.FormEvent) => {
    e?.preventDefault();
    await saveDraftInternal();
  };

  const handleImportLocalModels = async (disc: LocalProviderDiscovery) => {
    if (!draft || disc.models.length === 0) return;
    const discoveredIds = disc.models.map((m) => m.id.trim()).filter(Boolean);
    if (discoveredIds.length === 0) return;

    const existingFiltered = draft.models.filter((m) => m !== "local-model");
    const mergedModels = Array.from(new Set([...discoveredIds, ...existingFiltered]));
    const nextDefault =
      draft.defaultModel &&
      draft.defaultModel !== "local-model" &&
      mergedModels.includes(draft.defaultModel)
        ? draft.defaultModel
        : mergedModels[0];
    const nextBaseUrl = draft.baseUrl.trim() || disc.baseUrl;
    const displayName = draft.name.trim() || disc.name || draft.id;

    setSaving(true);
    try {
      await saveProvider({
        id: draft.id.trim(),
        name: displayName,
        protocol: draft.protocol,
        baseUrl: nextBaseUrl,
        models: mergedModels,
        defaultModel: nextDefault,
        enabled: true,
        mode: "local",
        headers: buildHeadersRecord(draft.headers),
        timeoutSecs: parseTimeoutSecs(draft.timeoutSecs),
        proxyUrl: draft.proxyUrl.trim() || null,
      });
      setDirty(false);
      const updated = useSettingsStore.getState().providers.find((p) => p.id === draft.id);
      if (updated) {
        setDraft(buildDraftFromProvider(updated));
      }
      addToast(
        t("settings.ai.localImportToast", {
          count: discoveredIds.length,
          name: displayName,
        }),
        "success"
      );
    } catch (err) {
      addToast(
        t("settings.ai.toastSaveFailed", {
          reason: extractErrorMessage(err, t("common.unknownError")),
        }),
        "error"
      );
    } finally {
      setSaving(false);
    }
  };

  const handleToggleEnabled = async () => {
    if (!draft) return;
    const nextEnabled = !draft.enabled;
    const existsInDb = providers.some((p) => p.id === draft.id);
    if (dirty) {
      updateDraft({ enabled: nextEnabled });
      return;
    }
    if (!existsInDb) {
      await saveDraftInternal(nextEnabled);
      return;
    }
    try {
      await toggleProviderEnabled(draft.id, nextEnabled);
      const updated = useSettingsStore.getState().providers.find((p) => p.id === draft.id);
      if (updated) {
        setDraft(buildDraftFromProvider(updated));
      }
      addToast(
        nextEnabled
          ? t("settings.ai.toastEnabled", { name: draft.name })
          : t("settings.ai.toastDisabled", { name: draft.name }),
        "info"
      );
    } catch (err) {
      addToast(
        t("settings.ai.toastToggleFailed", {
          reason: extractErrorMessage(err, t("common.unknownError")),
        }),
        "error"
      );
    }
  };

  const handleDeleteCurrent = async () => {
    if (!draft) return;
    try {
      const removedName = draft.name;
      await deleteProvider(draft.id);
      setConfirmDelete(false);
      setDirty(false);
      setSelectedProviderId("");
      addToast(t("settings.ai.toastDeleted", { name: removedName }), "info");
    } catch (err) {
      addToast(
        t("settings.ai.toastDeleteFailed", {
          reason: extractErrorMessage(err, t("common.unknownError")),
        }),
        "error"
      );
    }
  };

  const handleCreateCustomProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = addForm.name.trim();
    const baseUrl = addForm.baseUrl.trim();
    if (!name) {
      addToast(t("settings.ai.errNameRequired"), "error");
      return;
    }
    if (!/^https?:\/\//i.test(baseUrl)) {
      addToast(t("settings.ai.errBaseUrlScheme"), "error");
      return;
    }

    const id = `custom-${Date.now().toString(36)}`;
    setCreatingCustom(true);
    try {
      await saveProvider({
        id,
        name,
        protocol: addForm.protocol,
        baseUrl,
        models: [],
        defaultModel: "",
        enabled: addForm.mode === "local",
        mode: addForm.mode,
      });
      const created = useSettingsStore.getState().providers.find((p) => p.id === id);
      setAddModalOpen(false);
      setAddForm({
        name: "",
        protocol: "openai_compatible",
        mode: "cloud",
        baseUrl: "https://api.openai.com/v1",
      });
      if (created) {
        const createdGroup: "cloud" | "local" | "cli" = isCliProvider(created)
          ? "cli"
          : isLocalProvider(created)
          ? "local"
          : "cloud";
        setProviderGroupOpenOverrides((prev) => ({
          ...prev,
          [createdGroup]: true,
        }));
        handleSelectProvider(created);
      }
      addToast(t("settings.ai.toastCreated", { name }), "success");
    } catch (err) {
      addToast(
        t("settings.ai.toastCreateFailed", {
          reason: extractErrorMessage(err, t("common.unknownError")),
        }),
        "error"
      );
    } finally {
      setCreatingCustom(false);
    }
  };

  const handleToggleAdvanced = () => {
    const next = !advancedOpen;
    setAdvancedOpen(next);
    if (next) {
      requestAnimationFrame(() => {
        advancedSectionRef.current?.scrollIntoView({
          behavior: "smooth",
          block: "nearest",
        });
      });
    }
  };

  const handleCopyDataDir = async () => {
    const targetPath = systemInfo.dataDir || systemInfo.vaultPath;
    try {
      await navigator.clipboard.writeText(targetPath);
      setCopiedPath(true);
      addToast(t("settings.storage.toastCopiedPath"), "info");
      setTimeout(() => setCopiedPath(false), 1800);
    } catch {
      addToast(t("settings.storage.toastManualCopy"), "info");
    }
  };

  const handleOpenDataDir = async () => {
    if (systemInfo.runtime === "browser") {
      addToast(t("settings.storage.toastBrowserOpenUnsupported"), "info");
      return;
    }
    try {
      await openDataDir();
    } catch (err) {
      addToast(
        t("settings.storage.toastOpenFailed", {
          reason: extractErrorMessage(err, t("common.unknownError")),
        }),
        "error"
      );
    }
  };

  const handlePickDataDir = async () => {
    if (systemInfo.runtime === "browser") {
      addToast(t("settings.storage.toastBrowserPickUnsupported"), "info");
      return;
    }
    try {
      const picked = await pickDataDir();
      if (picked) {
        setNewDirInput(picked);
      }
    } catch (err) {
      addToast(
        t("settings.storage.toastPickFailed", {
          reason: extractErrorMessage(err, t("common.unknownError")),
        }),
        "error"
      );
    }
  };

  const handleApplyDataDir = async () => {
    const target = newDirInput.trim();
    if (!target) {
      addToast(t("settings.storage.toastNeedPath"), "error");
      return;
    }
    setApplyingDataDir(true);
    try {
      const res = await setDataDir(target, migrateData);
      if (res.ok) {
        setLastDirMessage(res.message);
        setNewDirInput("");
        addToast(res.message || t("settings.storage.toastApplied"), "success");
      } else {
        addToast(
          res.message ||
            t("settings.storage.toastApplyFailed", { reason: t("common.unknownError") }),
          "error"
        );
      }
    } catch (err) {
      addToast(
        t("settings.storage.toastApplyFailed", {
          reason: extractErrorMessage(err, t("common.unknownError")),
        }),
        "error"
      );
    } finally {
      setApplyingDataDir(false);
    }
  };

  const handleResetDataDir = async () => {
    setResettingDataDir(true);
    try {
      const res = await resetDataDir(migrateData);
      if (res.ok) {
        setLastDirMessage(res.message);
        setNewDirInput("");
        addToast(res.message || t("settings.storage.toastResetOk"), "success");
      } else {
        addToast(
          res.message ||
            t("settings.storage.toastResetFailed", { reason: t("common.unknownError") }),
          "error"
        );
      }
    } catch (err) {
      addToast(
        t("settings.storage.toastResetFailed", {
          reason: extractErrorMessage(err, t("common.unknownError")),
        }),
        "error"
      );
    } finally {
      setResettingDataDir(false);
    }
  };

  const handleRestartApp = async () => {
    setRestartingApp(true);
    try {
      await restartApp();
      if (isCompatShellRuntime()) {
        window.setTimeout(() => {
          setRestartingApp(false);
          addToast(
            locale === "en-US"
              ? "The new window has started. You can close this page."
              : "新窗口已启动，可关闭当前页面",
            "info"
          );
        }, 2000);
      }
    } catch (err) {
      setRestartingApp(false);
      addToast(
        t("settings.storage.toastRestartFailed", {
          reason: extractErrorMessage(err, t("common.unknownError")),
        }),
        "error"
      );
    }
  };

  const handleFocusRename = () => {
    detailScrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
    requestAnimationFrame(() => {
      providerNameInputRef.current?.focus();
      providerNameInputRef.current?.select();
    });
  };

  const isCustomSelected = Boolean(draft && !BUILTIN_PROVIDER_IDS.has(draft.id));
  const isCliDraft = Boolean(
    draft && (draft.mode === "cli" || isCliProtocol(draft.protocol))
  );
  const activeCliCatalog = draft
    ? getCliCatalogById(draft.id) ?? getCliCatalogByProtocol(draft.protocol)
    : undefined;
  const activeCliStatus = activeCliCatalog
    ? cliStatuses.find(
        (s) =>
          s.kind === activeCliCatalog.kind || s.protocol === activeCliCatalog.protocol
      )
    : undefined;
  const activeLocalDiscovery =
    draft && draft.mode === "local" && !isCliDraft
      ? matchLocalDiscovery(draft, localDiscoveries)
      : undefined;
  const isDraftSavedInDb = Boolean(
    draft && providers.some((p) => p.id === draft.id)
  );

  const navGroups = useMemo(
    () => [
      {
        key: "app",
        heading: t("settings.nav.groupApp"),
        items: [
          {
            id: "general" as SettingsSection,
            label: t("settings.nav.general"),
            Icon: Settings,
            keywords:
              "常规 语言 开机 自启 托盘 快捷键 窗口 偏好 导入 导出 重置 general language autostart tray shortcut window startup preference import export reset",
          },
          {
            id: "appearance" as SettingsSection,
            label: t("settings.nav.appearance"),
            Icon: Sun,
            keywords:
              "外观 主题 深色 浅色 护眼 强调色 字体 缩放 密度 appearance theme dark light warm eye accent font zoom scale density",
          },
          {
            id: "shortcuts" as SettingsSection,
            label: t("settings.nav.shortcuts"),
            Icon: Keyboard,
            keywords:
              "快捷键 圆盘 动作环 按键 组合键 shortcut keybinding hotkey action ring radial",
          },
          {
            id: "ai" as SettingsSection,
            label: t("settings.nav.ai"),
            Icon: Cpu,
            keywords:
              "ai 模型 供应商 密钥 接口 openai deepseek anthropic claude gemini google ollama provider model key base url proxy",
          },
          {
            id: "sync" as SettingsSection,
            label: t("settings.nav.sync"),
            Icon: Cloud,
            keywords:
              "同步 多端 网盘 webdav s3 r2 minio oss e2ee 加密 坚果云 syncthing sync cloud backup encryption",
          },
        ],
      },
      {
        key: "data",
        heading: t("settings.nav.groupData"),
        items: [
          {
            id: "privacy" as SettingsSection,
            label: t("settings.nav.privacy"),
            Icon: Shield,
            keywords:
              "插件 隐私 权限 沙箱 二次确认 确认 离线 演示 plugin privacy permission sandbox confirmation offline demo",
          },
          {
            id: "storage" as SettingsSection,
            label: t("settings.nav.storage"),
            Icon: Database,
            keywords:
              "存储 目录 路径 迁移 数据 文件夹 本地 重启 storage data dir directory path folder migrate local",
          },
          {
            id: "feedback" as SettingsSection,
            label: t("settings.nav.feedback"),
            Icon: MessageSquarePlus,
            keywords:
              "反馈 支持 建议 报错 日志 诊断 问题 bug issue feedback support report log diagnostics",
          },
        ],
      },
    ],
    [t]
  );

  const flatNavItems = useMemo(
    () => navGroups.flatMap((group) => group.items),
    [navGroups]
  );

  const filteredNavGroups = useMemo(() => {
    const tokens = navSearch
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    if (tokens.length === 0) return navGroups;
    return navGroups
      .map((group) => ({
        ...group,
        items: group.items.filter((item) => {
          const haystack = `${item.label} ${item.keywords}`.toLowerCase();
          return tokens.every((tok) => haystack.includes(tok));
        }),
      }))
      .filter((group) => group.items.length > 0);
  }, [navGroups, navSearch]);

  const handleSelectSection = (nextSection: SettingsSection) => {
    setSection(nextSection);
    if (nextSection !== "ai") {
      setMobileAiDetailOpen(false);
    }
  };

  const installedPlugins = useMemo(
    () => plugins.filter((p) => p.installed),
    [plugins]
  );

  const inputClass =
    "h-9 px-3 rounded-lg bg-light-surface dark:bg-dark-surface-container-low border border-[#E2E2E2] dark:border-dark-outline-variant text-[13.5px] text-light-on-surface dark:text-dark-on-surface placeholder:text-light-outline dark:placeholder:text-dark-outline focus:outline-none focus:border-office-blue dark:focus:border-dark-primary transition-colors";

  // Mobile root hub ("我的") when no settings sub-section is active
  if (isMobile && mobileSettingsSection === null) {
    return <MobileMyView />;
  }

  const mobileSubPageTitle =
    section === "ai" && mobileAiDetailOpen && draft
      ? draft.name.trim() || draft.id
      : flatNavItems.find((item) => item.id === section)?.label ??
        t("rail.settings");

  const handleMobileHeaderBack = () => {
    if (section === "ai" && mobileAiDetailOpen) {
      setMobileAiDetailOpen(false);
    } else {
      setMobileSettingsSection(null);
    }
  };

  return (
    <div
      className={`flex-1 min-w-0 min-h-0 flex ${
        isMobile
          ? "flex-col bg-transparent"
          : "bg-light-surface dark:bg-dark-background"
      } overflow-hidden`}
    >
      {/* Section Navigation: Frosted Glass Sticky Sub-Page Bar on Mobile, Minimalist Sidebar on Desktop */}
      {isMobile ? (
        <header className="shrink-0 bg-[var(--uo-mobile-glass-bg)] backdrop-blur-md border-b border-light-outline-variant dark:border-dark-outline-variant pt-[env(safe-area-inset-top,0px)] select-none">
          <div className="h-12 px-3 grid grid-cols-[1fr_auto_1fr] items-center gap-2">
            <button
              type="button"
              onClick={handleMobileHeaderBack}
              className="justify-self-start h-9 px-1.5 -ml-1 rounded-lg inline-flex items-center gap-1 uo-m-body font-medium text-office-blue dark:text-dark-primary active:bg-light-surface-container dark:active:bg-dark-surface-container transition-colors whitespace-nowrap"
            >
              <ArrowLeft className="w-4 h-4 shrink-0" />
              <span>
                {section === "ai" && mobileAiDetailOpen
                  ? t("settings.ai.backToList")
                  : t("mobile.backToMy")}
              </span>
            </button>
            <h1 className="uo-m-nav font-semibold text-light-on-surface dark:text-dark-on-surface truncate max-w-[54vw]">
              {mobileSubPageTitle}
            </h1>
            <div />
          </div>
        </header>
      ) : (
        <aside
          aria-label={t("settings.nav.title")}
          className="w-[236px] shrink-0 border-r border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low p-4 flex flex-col min-h-0"
        >
          {/* Search Input */}
          <div className="relative mb-5 shrink-0">
            <Search className="w-3.5 h-3.5 text-light-outline dark:text-dark-outline pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={navSearch}
              onChange={(e) => setNavSearch(e.target.value)}
              placeholder={t("settings.nav.searchPlaceholder")}
              aria-label={t("settings.nav.searchPlaceholder")}
              className="w-full h-[34px] rounded-full border border-[#E2E2E2] dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface-container-low pl-8 pr-7 text-[13px] text-light-on-surface dark:text-dark-on-surface placeholder:text-light-outline dark:placeholder:text-dark-outline focus:outline-none focus:border-office-blue dark:focus:border-dark-primary transition-colors"
            />
            {navSearch && (
              <button
                type="button"
                onClick={() => setNavSearch("")}
                aria-label={t("common.cancel")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 w-4 h-4 rounded-full flex items-center justify-center text-light-outline dark:text-dark-outline hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          {/* Grouped Navigation */}
          <nav className="flex-1 min-h-0 overflow-y-auto flex flex-col gap-5">
            {filteredNavGroups.length === 0 ? (
              <div className="px-3 py-6 text-center text-[13px] text-light-outline dark:text-dark-outline">
                {t("settings.nav.noMatch")}
              </div>
            ) : (
              filteredNavGroups.map((group) => (
                <div key={group.key} className="flex flex-col">
                  <div className="px-3 mb-1.5 text-[12px] font-medium text-light-outline dark:text-dark-outline">
                    {group.heading}
                  </div>
                  <div className="flex flex-col gap-0.5">
                    {group.items.map(({ id, label, Icon }) => {
                      const active = section === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          onClick={() => handleSelectSection(id)}
                          className={`w-full h-[36px] px-3 rounded-[8px] flex items-center justify-between gap-2.5 text-[14px] transition-colors ${
                            active
                              ? "bg-light-surface-container-high dark:bg-dark-surface-container-high text-light-on-surface dark:text-dark-on-surface font-medium"
                              : "text-[#1F1F1F] dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container"
                          }`}
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            <Icon
                              className={`w-[17px] h-[17px] stroke-[1.65] shrink-0 transition-colors ${
                                active
                                  ? "text-light-on-surface dark:text-dark-on-surface"
                                  : "text-light-on-surface-variant dark:text-dark-on-surface-variant"
                              }`}
                            />
                            <span className="truncate">{label}</span>
                          </span>
                          {id === "sync" && syncEnabled && (
                            <span
                              title={
                                syncHasError
                                  ? t("settings.nav.syncErrorTooltip")
                                  : t("settings.nav.syncEnabledTooltip")
                              }
                              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                syncHasError
                                  ? "bg-light-warning dark:bg-dark-warning"
                                  : "bg-light-success dark:bg-dark-success"
                              }`}
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </nav>
        </aside>
      )}

      {/* Main Settings Content */}
      {section === "ai" ? (
        <div className="flex-1 min-w-0 min-h-0 flex overflow-hidden">
          {/* Provider Master List (Full-width step 1 on mobile, 224px rail on desktop) */}
          {(!isMobile || !mobileAiDetailOpen) && (
            <div
              className={`${
                isMobile
                  ? "w-full flex-1 bg-transparent"
                  : "w-[224px] shrink-0 border-r border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-background"
              } flex flex-col min-h-0`}
            >
              {!isMobile ? (
                <div className="px-3.5 py-3 border-b border-light-outline-variant dark:border-dark-outline-variant shrink-0 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[13.5px] font-semibold leading-tight text-light-on-surface dark:text-dark-on-surface">
                      {t("settings.ai.masterTitle")}
                    </div>
                    <div className="text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant mt-0.5 truncate">
                      {totalProviderCount > 0
                        ? t("settings.ai.masterSummary", {
                            ready: totalReadyCount,
                            total: totalProviderCount,
                          })
                        : t("settings.ai.masterSubtitle")}
                    </div>
                  </div>
                  {visibleProviderGroups.length > 1 && (
                    <button
                      type="button"
                      onClick={handleBulkToggleProviderGroups}
                      className="px-2 py-1 rounded-md text-[11px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant bg-light-surface-container-low dark:bg-dark-surface-container-low hover:bg-light-surface-container dark:hover:bg-dark-surface-container hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors whitespace-nowrap shrink-0"
                    >
                      {hasCollapsedProviderGroup
                        ? t("settings.ai.expandAllGroups")
                        : hasUnusedProviderGroup
                        ? t("settings.ai.collapseUnusedGroups")
                        : t("settings.ai.collapseAllGroups")}
                    </button>
                  )}
                </div>
              ) : (
                <div className="px-4 pt-3 pb-1 shrink-0 text-[12.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {t("settings.ai.masterSubtitle")}
                </div>
              )}

              <div className={`flex-1 min-h-0 overflow-y-auto ${isMobile ? "px-3.5 py-2.5 gap-4" : "p-2 gap-1.5"} flex flex-col`}>
                {/* Group 1: Cloud API Providers */}
                {cloudProviders.length > 0 && (
                  <div className="flex flex-col gap-0.5">
                    {isMobile ? (
                      <div className="px-1.5 py-1 text-[12px] font-medium text-light-outline dark:text-dark-outline">
                        {t("settings.ai.groupCloud")}
                      </div>
                    ) : (
                      <div className="px-1 py-0.5 flex items-center justify-between gap-1">
                        <button
                          type="button"
                          onClick={() => toggleProviderGroup("cloud", cloudGroupExpanded)}
                          aria-expanded={cloudGroupExpanded}
                          aria-label={t("settings.ai.toggleGroupAria", {
                            group: t("settings.ai.groupCloud"),
                          })}
                          className="flex-1 min-w-0 px-1.5 py-1 rounded-[6px] flex items-center gap-1.5 text-left text-[11px] font-medium text-light-outline dark:text-dark-outline hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-low hover:text-light-on-surface-variant dark:hover:text-dark-on-surface-variant transition-colors"
                        >
                          <ChevronRight
                            className={`w-3 h-3 shrink-0 transition-transform duration-150 ${
                              cloudGroupExpanded ? "rotate-90" : ""
                            }`}
                          />
                          <span className="truncate">{t("settings.ai.groupCloud")}</span>
                          <span
                            className={`text-[10px] px-1.5 py-0.5 rounded-full font-mono tabular-nums leading-none shrink-0 ${
                              cloudReadyCount > 0
                                ? "bg-light-success/12 dark:bg-dark-success/18 text-light-success dark:text-dark-success font-semibold"
                                : "bg-light-surface-container dark:bg-dark-surface-container text-light-outline dark:text-dark-outline"
                            }`}
                          >
                            {cloudReadyCount}/{cloudProviders.length}
                          </span>
                        </button>
                      </div>
                    )}
                    {cloudGroupExpanded && (
                      <div className={isMobile ? "uo-mobile-inset-card overflow-hidden divide-y divide-light-outline-variant/80 dark:divide-dark-outline-variant/80" : "flex flex-col gap-0.5 pl-1"}>
                        {cloudProviders.map((p) => {
                          const selected = p.id === selectedProviderId;
                          const ready = p.enabled && p.hasApiKey;
                          const statusLabel = ready
                            ? t("settings.ai.statusReady")
                            : p.enabled
                            ? t("settings.ai.statusNoKey")
                            : t("settings.ai.statusDisabled");
                          return (
                            <button
                              key={p.id}
                              type="button"
                              title={!isMobile ? `${p.name} · ${statusLabel}` : undefined}
                              onClick={() => handleSelectProvider(p)}
                              className={`w-full text-left flex items-center justify-between gap-2 transition-colors ${
                                isMobile
                                  ? "px-3.5 py-3 bg-transparent active:bg-light-surface-container/70 dark:active:bg-dark-surface-container/70"
                                  : selected
                                  ? "px-2.5 h-[34px] rounded-[8px] bg-light-surface-container-high dark:bg-dark-surface-container-high text-light-on-surface dark:text-dark-on-surface"
                                  : "px-2.5 h-[34px] rounded-[8px] text-[#1F1F1F] dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-low"
                              }`}
                            >
                              <div className="min-w-0 flex items-center gap-2">
                                <span
                                  title={statusLabel}
                                  className={`w-2 h-2 rounded-full shrink-0 ${
                                    ready
                                      ? "bg-light-success dark:bg-dark-success"
                                      : "bg-light-outline-variant dark:bg-dark-outline-variant"
                                  }`}
                                />
                                {isMobile ? (
                                  <div className="min-w-0">
                                    <div className="text-[14px] leading-[19px] font-medium truncate">
                                      {p.name}
                                    </div>
                                    <div className="text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate mt-0.5">
                                      {ready
                                        ? t("common.enabled")
                                        : t("settings.ai.statusUnconfigured")}
                                    </div>
                                  </div>
                                ) : (
                                  <span
                                    className={`text-[13px] leading-[18px] truncate ${
                                      selected
                                        ? "font-semibold text-light-on-surface dark:text-dark-on-surface"
                                        : ready
                                        ? "font-medium text-light-on-surface dark:text-dark-on-surface"
                                        : "font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant"
                                    }`}
                                  >
                                    {p.name}
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {p.models.length > 0 && (
                                  <span className="font-mono text-[11px] tabular-nums text-light-outline dark:text-dark-outline shrink-0">
                                    {p.models.length}
                                  </span>
                                )}
                                {isMobile && (
                                  <ChevronRight className="w-4 h-4 text-light-outline dark:text-dark-outline shrink-0" />
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* Group 2: Local Model Services */}
                {localProviders.length > 0 && (
                  <div className="flex flex-col gap-0.5">
                    {isMobile ? (
                      <div className="px-1.5 py-1 flex items-center justify-between gap-2">
                        <span className="text-[12px] font-medium text-light-outline dark:text-dark-outline truncate">
                          {t("settings.ai.groupLocal")}
                        </span>
                        {!isAndroid && (
                          <button
                            type="button"
                            disabled={discoveringLocal}
                            onClick={() => void handleScanLocalProviders()}
                            title={t("settings.ai.scanLocalBtn")}
                            className="text-[11px] text-office-blue dark:text-dark-primary hover:underline inline-flex items-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-50"
                          >
                            <RefreshCw
                              className={`w-3 h-3 ${discoveringLocal ? "animate-spin" : ""}`}
                            />
                            <span>{t("settings.ai.scanLocalShort")}</span>
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="px-1 py-0.5 flex items-center justify-between gap-1">
                        <button
                          type="button"
                          onClick={() => toggleProviderGroup("local", localGroupExpanded)}
                          aria-expanded={localGroupExpanded}
                          aria-label={t("settings.ai.toggleGroupAria", {
                            group: t("settings.ai.groupLocal"),
                          })}
                          className="flex-1 min-w-0 px-1.5 py-1 rounded-[6px] flex items-center gap-1.5 text-left text-[11px] font-medium text-light-outline dark:text-dark-outline hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-low hover:text-light-on-surface-variant dark:hover:text-dark-on-surface-variant transition-colors"
                        >
                          <ChevronRight
                            className={`w-3 h-3 shrink-0 transition-transform duration-150 ${
                              localGroupExpanded ? "rotate-90" : ""
                            }`}
                          />
                          <span className="truncate">{t("settings.ai.groupLocal")}</span>
                          <span
                            className={`text-[10px] px-1.5 py-0.5 rounded-full font-mono tabular-nums leading-none shrink-0 ${
                              localReadyCount > 0
                                ? "bg-light-success/12 dark:bg-dark-success/18 text-light-success dark:text-dark-success font-semibold"
                                : "bg-light-surface-container dark:bg-dark-surface-container text-light-outline dark:text-dark-outline"
                            }`}
                          >
                            {localReadyCount}/{localProviders.length}
                          </span>
                        </button>
                        {!isAndroid && (
                          <button
                            type="button"
                            disabled={discoveringLocal}
                            onClick={() => void handleScanLocalProviders()}
                            title={t("settings.ai.scanLocalBtn")}
                            className="px-1.5 py-1 rounded-[6px] text-[11px] text-office-blue dark:text-dark-primary hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-low inline-flex items-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-50 transition-colors"
                          >
                            <RefreshCw
                              className={`w-3 h-3 ${discoveringLocal ? "animate-spin" : ""}`}
                            />
                            <span>{t("settings.ai.scanLocalShort")}</span>
                          </button>
                        )}
                      </div>
                    )}
                    {localGroupExpanded && (
                      <div className={isMobile ? "uo-mobile-inset-card overflow-hidden divide-y divide-light-outline-variant/80 dark:divide-dark-outline-variant/80" : "flex flex-col gap-0.5 pl-1"}>
                        {localProviders.map((p) => {
                          const selected = p.id === selectedProviderId;
                          const disc = matchLocalDiscovery(p, localDiscoveries);
                          const isOnline = Boolean(disc?.online);
                          const detectedCount = disc?.online ? disc.models.length : 0;
                          const savedInDb = providers.some((sp) => sp.id === p.id);
                          const ready = savedInDb && p.enabled;
                          const active = isOnline || ready;
                          const displayCount = detectedCount > 0 ? detectedCount : p.models.length;
                          const statusLabel = isOnline
                            ? t("settings.ai.localOnlineStatus", {
                                count: detectedCount,
                              })
                            : ready
                            ? t("settings.ai.statusReady")
                            : t("settings.ai.statusLocalDisabled");
                          return (
                            <button
                              key={p.id}
                              type="button"
                              title={!isMobile ? `${p.name} · ${statusLabel}` : undefined}
                              onClick={() => handleSelectProvider(p)}
                              className={`w-full text-left flex items-center justify-between gap-2 transition-colors ${
                                isMobile
                                  ? "px-3.5 py-3 bg-transparent active:bg-light-surface-container/70 dark:active:bg-dark-surface-container/70"
                                  : selected
                                  ? "px-2.5 h-[34px] rounded-[8px] bg-light-surface-container-high dark:bg-dark-surface-container-high text-light-on-surface dark:text-dark-on-surface"
                                  : "px-2.5 h-[34px] rounded-[8px] text-[#1F1F1F] dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-low"
                              }`}
                            >
                              <div className="min-w-0 flex items-center gap-2">
                                <span
                                  title={statusLabel}
                                  className={`w-2 h-2 rounded-full shrink-0 ${
                                    active
                                      ? "bg-light-success dark:bg-dark-success"
                                      : "bg-light-outline-variant dark:bg-dark-outline-variant"
                                  }`}
                                />
                                {isMobile ? (
                                  <div className="min-w-0">
                                    <div className="text-[14px] leading-[19px] font-medium truncate">
                                      {p.name}
                                    </div>
                                    <div className="text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate mt-0.5">
                                      {ready
                                        ? t("common.enabled")
                                        : isOnline
                                        ? t("settings.ai.statusReady")
                                        : t("settings.ai.statusLocalDisabled")}
                                    </div>
                                  </div>
                                ) : (
                                  <span
                                    className={`text-[13px] leading-[18px] truncate ${
                                      selected
                                        ? "font-semibold text-light-on-surface dark:text-dark-on-surface"
                                        : active
                                        ? "font-medium text-light-on-surface dark:text-dark-on-surface"
                                        : "font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant"
                                    }`}
                                  >
                                    {p.name}
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {displayCount > 0 && (
                                  <span
                                    className={`font-mono text-[11px] tabular-nums shrink-0 ${
                                      isOnline
                                        ? "text-light-success dark:text-dark-success font-medium"
                                        : "text-light-outline dark:text-dark-outline"
                                    }`}
                                  >
                                    {displayCount}
                                  </span>
                                )}
                                {isMobile && (
                                  <ChevronRight className="w-4 h-4 text-light-outline dark:text-dark-outline shrink-0" />
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* Group 3: Local Subscription CLIs (Desktop Only) */}
                {!isAndroid && cliEntries.length > 0 && (
                  <div className="flex flex-col gap-0.5">
                    <div className="px-1 py-0.5 flex items-center justify-between gap-1">
                      <button
                        type="button"
                        onClick={() => toggleProviderGroup("cli", cliGroupExpanded)}
                        aria-expanded={cliGroupExpanded}
                        aria-label={t("settings.ai.toggleGroupAria", {
                          group: t("settings.ai.groupCli"),
                        })}
                        className="flex-1 min-w-0 px-1.5 py-1 rounded-[6px] flex items-center gap-1.5 text-left text-[11px] font-medium text-light-outline dark:text-dark-outline hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-low hover:text-light-on-surface-variant dark:hover:text-dark-on-surface-variant transition-colors"
                      >
                        <ChevronRight
                          className={`w-3 h-3 shrink-0 transition-transform duration-150 ${
                            cliGroupExpanded ? "rotate-90" : ""
                          }`}
                        />
                        <span className="truncate">{t("settings.ai.groupCli")}</span>
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded-full font-mono tabular-nums leading-none shrink-0 ${
                            cliReadyCount > 0
                              ? "bg-light-success/12 dark:bg-dark-success/18 text-light-success dark:text-dark-success font-semibold"
                              : "bg-light-surface-container dark:bg-dark-surface-container text-light-outline dark:text-dark-outline"
                          }`}
                        >
                          {cliReadyCount}/{cliEntries.length}
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={detectingCli}
                        onClick={() => void handleDetectCliProviders()}
                        title={t("settings.ai.refreshCliTooltip")}
                        className="w-5 h-5 rounded-full flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-office-blue dark:hover:text-dark-primary hover:bg-light-surface-container dark:hover:bg-dark-surface-container transition-colors shrink-0 disabled:opacity-50"
                      >
                        <RefreshCw
                          className={`w-3 h-3 ${detectingCli ? "animate-spin" : ""}`}
                        />
                      </button>
                    </div>
                    {cliGroupExpanded && (
                      <div className="flex flex-col gap-0.5 pl-1">
                        {cliEntries.map(({ item, saved, status }) => {
                          const selected = selectedProviderId === item.providerId;
                          const installed = Boolean(status?.installed);
                          const loggedIn = Boolean(status?.installed && status?.loggedIn);
                          const enabled = Boolean(saved?.enabled);
                          const active = loggedIn || enabled;
                          const dotClass = loggedIn
                            ? "bg-light-success dark:bg-dark-success"
                            : installed
                            ? "bg-amber-500 dark:bg-amber-400"
                            : "bg-light-outline-variant dark:bg-dark-outline-variant";
                          const subLabel = loggedIn
                            ? enabled
                              ? t("common.enabled")
                              : t("settings.ai.cliStatusLoggedIn")
                            : installed
                            ? t("settings.ai.cliStatusNeedsLogin")
                            : t("settings.ai.cliStatusNotInstalled");
                          const modelCount =
                            saved?.models.length ?? status?.defaultModels.length ?? item.defaultModels.length;
                          const displayName = saved?.name || item.name;

                          return (
                            <button
                              key={item.providerId}
                              type="button"
                              title={!isMobile ? `${displayName} · ${subLabel}` : undefined}
                              onClick={() => handleSelectCliProvider(item, status, saved)}
                              className={`w-full px-2.5 h-[34px] rounded-[8px] text-left flex items-center justify-between gap-2 transition-colors ${
                                selected && !isMobile
                                  ? "bg-light-surface-container-high dark:bg-dark-surface-container-high text-light-on-surface dark:text-dark-on-surface"
                                  : "text-[#1F1F1F] dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-low"
                              }`}
                            >
                              <div className="min-w-0 flex items-center gap-2">
                                <span
                                  title={subLabel}
                                  className={`w-2 h-2 rounded-full shrink-0 ${dotClass}`}
                                />
                                <span
                                  className={`text-[13px] leading-[18px] truncate ${
                                    selected && !isMobile
                                      ? "font-semibold text-light-on-surface dark:text-dark-on-surface"
                                      : active
                                      ? "font-medium text-light-on-surface dark:text-dark-on-surface"
                                      : "font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant"
                                  }`}
                                >
                                  {displayName}
                                </span>
                              </div>
                              {modelCount > 0 && (
                                <span className="font-mono text-[11px] tabular-nums text-light-outline dark:text-dark-outline shrink-0">
                                  {modelCount}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div
                className={`p-3 border-t border-light-outline-variant dark:border-dark-outline-variant shrink-0 ${
                  isMobile ? "uo-mobile-dock-pad bg-[var(--uo-mobile-surface)]" : ""
                }`}
              >
                <button
                  type="button"
                  onClick={() => setAddModalOpen(true)}
                  className="w-full h-[34px] px-3 rounded-full border border-dashed border-[#D4D4D8] dark:border-dark-outline-variant hover:border-office-blue dark:hover:border-dark-primary hover:text-office-blue dark:hover:text-dark-primary text-[13px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                >
                  <Plus className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{t("settings.ai.addCustomBtn")}</span>
                </button>
              </div>
            </div>
          )}

          {/* Provider Detail Editor (Full Height Scrollable) */}
          {(!isMobile || mobileAiDetailOpen) &&
            (draft ? (
              <form
                onSubmit={(e) => void handleSaveDraft(e)}
                className={`flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden ${
                  isMobile
                    ? "bg-transparent"
                    : "bg-light-surface dark:bg-dark-background"
                }`}
              >
                {/* Sticky Detail Header (compact status strip on mobile since top bar already shows provider name) */}
                <div
                  className={`px-4 sm:px-8 ${
                    isMobile
                      ? "py-2.5 bg-[var(--uo-mobile-surface)]"
                      : "py-4 bg-light-surface dark:bg-dark-background"
                  } border-b border-light-outline-variant dark:border-dark-outline-variant flex flex-wrap items-center justify-between gap-2.5 shrink-0`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {!isMobile && (
                      <>
                        <h2 className="text-[20px] leading-[26px] font-semibold tracking-[-0.01em] text-light-on-surface dark:text-dark-on-surface truncate">
                          {draft.name.trim() || draft.id}
                        </h2>
                        <button
                          type="button"
                          onClick={handleFocusRename}
                          title={t("settings.ai.renameTooltip")}
                          className="h-[26px] px-2.5 rounded-full border border-[#E2E2E2] dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface-container-low hover:bg-light-surface-container dark:hover:bg-dark-surface-container text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors"
                        >
                          <Pencil className="w-3 h-3 shrink-0" />
                          <span>{t("common.rename")}</span>
                        </button>
                      </>
                    )}
                    <span className="px-2.5 py-0.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container text-[11px] font-mono text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-nowrap shrink-0">
                      {protocolBadgeLabel(draft.protocol, t)}
                    </span>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-nowrap">
                        {draft.enabled
                          ? t("common.enabled")
                          : t("settings.ai.statusDisabled")}
                      </span>
                      <SettingsToggle
                        checked={draft.enabled}
                        onChange={() => void handleToggleEnabled()}
                        ariaLabel={t("settings.ai.toggleAria", { name: draft.name })}
                      />
                    </div>

                    {isCustomSelected &&
                      (confirmDelete ? (
                        <div className="flex items-center gap-1.5">
                          <SettingsPillButton
                            variant="danger"
                            onClick={() => void handleDeleteCurrent()}
                          >
                            {t("settings.ai.confirmDelete")}
                          </SettingsPillButton>
                          <SettingsPillButton onClick={() => setConfirmDelete(false)}>
                            {t("common.cancel")}
                          </SettingsPillButton>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(true)}
                          title={t("settings.ai.deleteCustomTooltip")}
                          className="w-8 h-8 rounded-full flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-error dark:hover:text-dark-error hover:bg-light-error/8 dark:hover:bg-dark-error/12 transition-colors shrink-0"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      ))}
                  </div>
                </div>

                {/* Smoothly Scrollable Form Body */}
                <div
                  ref={detailScrollRef}
                  className={`flex-1 min-h-0 overflow-y-auto px-5 py-6 sm:px-8 lg:px-12 ${
                    isMobile
                      ? "bg-transparent"
                      : "bg-light-surface dark:bg-dark-background"
                  }`}
                >
                  <div className="w-full max-w-[780px] mx-auto flex flex-col pb-8">
                    {/* 0. Basic Info · Provider Display Name */}
                    <section className="pb-6 border-b border-light-outline-variant/85 dark:border-dark-outline-variant/80 flex flex-col gap-2">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor="provider-display-name"
                          className="text-[14px] font-medium text-light-on-surface dark:text-dark-on-surface"
                        >
                          {t("settings.ai.displayNameLabel")}
                        </label>
                        <span className="px-2 py-0.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-nowrap shrink-0">
                          {isCliDraft
                            ? t("settings.ai.cliBadge")
                            : isCustomSelected
                            ? t("settings.ai.displayNameBadgeCustom")
                            : t("settings.ai.displayNameBadgeBuiltin")}
                        </span>
                      </div>
                      <input
                        ref={providerNameInputRef}
                        id="provider-display-name"
                        type="text"
                        required
                        aria-label={t("settings.ai.modalNameLabel")}
                        value={draft.name}
                        onChange={(e) => updateDraft({ name: e.target.value })}
                        placeholder={t("settings.ai.displayNamePlaceholder")}
                        className={inputClass}
                      />
                      <p className="text-[12.5px] leading-[18px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {t("settings.ai.displayNameHint")}
                      </p>
                    </section>

                    {isCliDraft && activeCliCatalog ? (
                      /* CLI Subscription Status & Zero-Credential Privacy Card (Kettu Style) */
                      <section className="py-6 border-b border-light-outline-variant/85 dark:border-dark-outline-variant/80 flex flex-col gap-4">
                        {/* Privacy & Sandbox Notice */}
                        <div className="p-3.5 rounded-xl bg-light-surface-container-low/80 dark:bg-dark-surface-container-low/80 border border-light-outline-variant/80 dark:border-dark-outline-variant/80 flex items-start gap-3">
                          <div className="w-8 h-8 rounded-full bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant text-office-blue dark:text-dark-primary flex items-center justify-center shrink-0 mt-0.5">
                            <ShieldCheck className="w-4 h-4" />
                          </div>
                          <div className="min-w-0 flex-1 flex flex-col gap-1">
                            <div className="flex items-center flex-wrap gap-2">
                              <span className="text-[13.5px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                                {t("settings.ai.cliPrivacyTitle")}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-full text-[11px] font-medium whitespace-nowrap shrink-0 ${
                                  activeCliStatus?.installed && activeCliStatus.loggedIn
                                    ? "bg-light-success/12 text-light-success dark:bg-dark-success/15 dark:text-dark-success"
                                    : activeCliStatus?.installed
                                    ? "bg-amber-500/12 text-amber-700 dark:bg-amber-400/15 dark:text-amber-300"
                                    : "bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant"
                                }`}
                              >
                                {activeCliStatus?.installed && activeCliStatus.loggedIn
                                  ? t("settings.ai.cliStatusLoggedIn")
                                  : activeCliStatus?.installed
                                  ? t("settings.ai.cliStatusNeedsLogin")
                                  : t("settings.ai.cliStatusNotInstalled")}
                              </span>
                            </div>
                            <p className="text-[12.5px] leading-[19px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                              {t("settings.ai.cliPrivacyNotice")}
                            </p>
                          </div>
                        </div>

                        {/* Detected Binary, Version & Auth Metadata */}
                        {activeCliStatus?.installed && (
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-[12px]">
                            <div className="px-3 py-2 rounded-lg bg-light-surface-container-low/60 dark:bg-dark-surface-container-low/60 border border-light-outline-variant/65 dark:border-dark-outline-variant/65 flex flex-col gap-0.5 min-w-0">
                              <span className="text-[11px] text-light-outline dark:text-dark-outline">
                                {t("settings.ai.cliBinaryPathLabel")}
                              </span>
                              <span
                                title={activeCliStatus.binaryPath || ""}
                                className="font-mono text-light-on-surface dark:text-dark-on-surface truncate"
                              >
                                {activeCliStatus.binaryPath || activeCliCatalog.kind}
                              </span>
                            </div>
                            <div className="px-3 py-2 rounded-lg bg-light-surface-container-low/60 dark:bg-dark-surface-container-low/60 border border-light-outline-variant/65 dark:border-dark-outline-variant/65 flex flex-col gap-0.5 min-w-0">
                              <span className="text-[11px] text-light-outline dark:text-dark-outline">
                                {t("settings.ai.cliVersionLabel")}
                              </span>
                              <span className="font-mono text-light-on-surface dark:text-dark-on-surface truncate">
                                {activeCliStatus.version || "—"}
                              </span>
                            </div>
                            <div className="px-3 py-2 rounded-lg bg-light-surface-container-low/60 dark:bg-dark-surface-container-low/60 border border-light-outline-variant/65 dark:border-dark-outline-variant/65 flex flex-col gap-0.5 min-w-0">
                              <span className="text-[11px] text-light-outline dark:text-dark-outline">
                                {t("settings.ai.cliAuthLabel")}
                              </span>
                              <span className="font-mono text-light-on-surface dark:text-dark-on-surface truncate">
                                {activeCliStatus.accountHint ||
                                  activeCliStatus.authMethod ||
                                  (activeCliStatus.loggedIn
                                    ? t("settings.ai.cliStatusLoggedIn")
                                    : t("settings.ai.cliStatusNeedsLogin"))}
                              </span>
                            </div>
                          </div>
                        )}

                        {/* State-Specific Kettu Action Area */}
                        {!activeCliStatus?.installed ? (
                          <div className="p-3.5 rounded-xl border border-light-outline-variant/85 dark:border-dark-outline-variant/80 bg-light-surface dark:bg-dark-surface flex flex-col gap-3">
                            <p className="text-[13px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                              {t("settings.ai.cliInstallHint")}
                            </p>
                            <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant/75 dark:border-dark-outline-variant/75">
                              <Terminal className="w-3.5 h-3.5 text-light-outline dark:text-dark-outline shrink-0" />
                              <code className="flex-1 min-w-0 font-mono text-[12.5px] text-light-on-surface dark:text-dark-on-surface selectable-text truncate">
                                {activeCliStatus?.installCommand ||
                                  activeCliCatalog.installCommand}
                              </code>
                              <button
                                type="button"
                                onClick={() =>
                                  void handleCopyCliCommand(
                                    activeCliStatus?.installCommand ||
                                      activeCliCatalog.installCommand
                                  )
                                }
                                className="h-7 px-2.5 rounded-full border border-[#E2E2E2] dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface text-[12px] text-light-on-surface dark:text-dark-on-surface inline-flex items-center gap-1 hover:bg-light-surface-container dark:hover:bg-dark-surface-container whitespace-nowrap shrink-0 transition-colors"
                              >
                                {copiedCliCmd ===
                                (activeCliStatus?.installCommand ||
                                  activeCliCatalog.installCommand) ? (
                                  <>
                                    <Check className="w-3 h-3 text-light-success dark:text-dark-success" />
                                    <span>{t("common.copied")}</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy className="w-3 h-3" />
                                    <span>{t("common.copy")}</span>
                                  </>
                                )}
                              </button>
                            </div>
                            {activeCliStatus?.note && (
                              <p className="text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                {activeCliStatus.note}
                              </p>
                            )}
                            <div className="flex items-center gap-2">
                              <SettingsPillButton
                                disabled={detectingCli}
                                onClick={() =>
                                  void handleDetectCliProviders(activeCliCatalog.kind)
                                }
                              >
                                {detectingCli ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <RefreshCw className="w-3.5 h-3.5" />
                                )}
                                <span>
                                  {detectingCli
                                    ? t("settings.ai.cliDetectingBtn")
                                    : t("settings.ai.cliRedetectBtn")}
                                </span>
                              </SettingsPillButton>
                            </div>
                          </div>
                        ) : !activeCliStatus.loggedIn ? (
                          <div className="p-3.5 rounded-xl border border-amber-500/35 dark:border-amber-400/35 bg-amber-500/[0.05] dark:bg-amber-400/[0.07] flex flex-col gap-3">
                            <p className="text-[13px] text-light-on-surface dark:text-dark-on-surface">
                              {t("settings.ai.cliLoginHint")}
                            </p>
                            <div className="flex flex-wrap items-center gap-2">
                              <SettingsPillButton
                                variant="primary"
                                disabled={launchingCliLogin}
                                onClick={() =>
                                  void handleLaunchCliLogin(
                                    activeCliCatalog.kind,
                                    draft.baseUrl.startsWith("cli://")
                                      ? undefined
                                      : draft.baseUrl,
                                    draft.proxyUrl.trim() || null,
                                    buildHeadersRecord(draft.headers) ?? null
                                  )
                                }
                              >
                                {launchingCliLogin ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <ExternalLink className="w-3.5 h-3.5" />
                                )}
                                <span>
                                  {launchingCliLogin
                                    ? t("settings.ai.cliLaunchingLoginBtn")
                                    : t("settings.ai.cliLaunchLoginBtn")}
                                </span>
                              </SettingsPillButton>
                              <SettingsPillButton
                                disabled={detectingCli}
                                onClick={() =>
                                  void handleDetectCliProviders(activeCliCatalog.kind)
                                }
                              >
                                {detectingCli ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <RefreshCw className="w-3.5 h-3.5" />
                                )}
                                <span>
                                  {detectingCli
                                    ? t("settings.ai.cliDetectingBtn")
                                    : t("settings.ai.cliRedetectAfterLoginBtn")}
                                </span>
                              </SettingsPillButton>
                            </div>

                            {cliLoginResult?.message && (
                              <p className="text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                {cliLoginResult.message}
                              </p>
                            )}

                            {/* Copyable fallback login command */}
                            <div className="flex flex-col gap-1">
                              <span className="text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                {t("settings.ai.cliFallbackCmdLabel")}
                              </span>
                              <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-light-surface/90 dark:bg-dark-surface/90 border border-light-outline-variant/75 dark:border-dark-outline-variant/75">
                                <Terminal className="w-3.5 h-3.5 text-light-outline dark:text-dark-outline shrink-0" />
                                <code className="flex-1 min-w-0 font-mono text-[12px] text-light-on-surface dark:text-dark-on-surface selectable-text truncate">
                                  {cliLoginResult?.command ||
                                    activeCliStatus.loginCommand ||
                                    activeCliCatalog.loginCommand}
                                </code>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleCopyCliCommand(
                                      cliLoginResult?.command ||
                                        activeCliStatus.loginCommand ||
                                        activeCliCatalog.loginCommand
                                    )
                                  }
                                  className="h-6 px-2 rounded-full border border-[#E2E2E2] dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface text-[11.5px] text-light-on-surface dark:text-dark-on-surface inline-flex items-center gap-1 hover:bg-light-surface-container dark:hover:bg-dark-surface-container whitespace-nowrap shrink-0 transition-colors"
                                >
                                  {copiedCliCmd ===
                                  (cliLoginResult?.command ||
                                    activeCliStatus.loginCommand ||
                                    activeCliCatalog.loginCommand) ? (
                                    <>
                                      <Check className="w-3 h-3 text-light-success dark:text-dark-success" />
                                      <span>{t("common.copied")}</span>
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="w-3 h-3" />
                                      <span>{t("common.copy")}</span>
                                    </>
                                  )}
                                </button>
                              </div>
                            </div>
                          </div>
                        ) : (
                          <div className="p-3.5 rounded-xl border border-light-success/35 dark:border-dark-success/35 bg-light-success/[0.06] dark:bg-dark-success/[0.09] flex flex-wrap items-center justify-between gap-3">
                            <div className="flex items-center gap-2 min-w-0">
                              <CheckCircle2 className="w-4 h-4 text-light-success dark:text-dark-success shrink-0" />
                              <span className="text-[13px] font-medium text-light-success dark:text-dark-success">
                                {t("settings.ai.cliReadySummary")}
                              </span>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              {(!isDraftSavedInDb || !draft.enabled || dirty) && (
                                <SettingsPillButton
                                  variant="primary"
                                  disabled={saving}
                                  onClick={() => void saveDraftInternal(true)}
                                >
                                  {saving ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <Save className="w-3.5 h-3.5" />
                                  )}
                                  <span>{t("settings.ai.cliSaveAndEnableBtn")}</span>
                                </SettingsPillButton>
                              )}
                              <SettingsPillButton
                                disabled={detectingCli}
                                onClick={() =>
                                  void handleDetectCliProviders(activeCliCatalog.kind)
                                }
                              >
                                <RefreshCw
                                  className={`w-3.5 h-3.5 ${
                                    detectingCli ? "animate-spin" : ""
                                  }`}
                                />
                                <span>{t("settings.ai.cliRedetectBtn")}</span>
                              </SettingsPillButton>
                            </div>
                          </div>
                        )}
                      </section>
                    ) : (
                      <>
                        {/* Local Service Live Status Bar (Local Mode on Desktop) */}
                        {draft.mode === "local" && !isAndroid && (
                          <section className="py-5 border-b border-light-outline-variant/85 dark:border-dark-outline-variant/80">
                            {activeLocalDiscovery?.online ? (
                              <div className="p-3.5 rounded-xl border border-light-success/35 dark:border-dark-success/35 bg-light-success/[0.06] dark:bg-dark-success/[0.09] flex flex-wrap items-center justify-between gap-3">
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <span className="w-2.5 h-2.5 rounded-full bg-light-success dark:bg-dark-success shrink-0" />
                                  <div className="min-w-0 flex flex-col">
                                    <div className="flex items-center flex-wrap gap-2">
                                      <span className="text-[13.5px] font-medium text-light-on-surface dark:text-dark-on-surface">
                                        {activeLocalDiscovery.models.length > 0
                                          ? t("settings.ai.localOnlineStatus", {
                                              count: activeLocalDiscovery.models.length,
                                            })
                                          : t("settings.ai.localOnlineNoModels")}
                                      </span>
                                      {activeLocalDiscovery.version && (
                                        <span className="px-2 py-0.5 rounded-full bg-light-surface/85 dark:bg-dark-surface/85 font-mono text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                          v{activeLocalDiscovery.version}
                                        </span>
                                      )}
                                    </div>
                                    <span className="text-[12px] font-mono text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                                      {activeLocalDiscovery.baseUrl}
                                    </span>
                                  </div>
                                </div>

                                <div className="flex items-center gap-2 shrink-0">
                                  {activeLocalDiscovery.models.length > 0 && (
                                    <SettingsPillButton
                                      variant="primary"
                                      disabled={saving}
                                      onClick={() =>
                                        void handleImportLocalModels(activeLocalDiscovery)
                                      }
                                    >
                                      {saving ? (
                                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                      ) : (
                                        <Download className="w-3.5 h-3.5" />
                                      )}
                                      <span>{t("settings.ai.localImportBtn")}</span>
                                    </SettingsPillButton>
                                  )}
                                  <SettingsPillButton
                                    disabled={discoveringLocal}
                                    onClick={() => void handleScanLocalProviders()}
                                  >
                                    <RefreshCw
                                      className={`w-3.5 h-3.5 ${
                                        discoveringLocal ? "animate-spin" : ""
                                      }`}
                                    />
                                    <span>{t("settings.ai.scanLocalShort")}</span>
                                  </SettingsPillButton>
                                </div>
                              </div>
                            ) : (
                              <div className="p-3.5 rounded-xl border border-light-outline-variant/80 dark:border-dark-outline-variant/80 bg-light-surface-container-low/65 dark:bg-dark-surface-container-low/65 flex flex-wrap items-center justify-between gap-3">
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <span className="w-2 h-2 rounded-full bg-light-outline-variant dark:bg-dark-outline-variant shrink-0" />
                                  <span className="text-[13px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                    {t("settings.ai.localOfflineStatus", {
                                      name: draft.name || draft.id,
                                    })}
                                  </span>
                                </div>
                                <SettingsPillButton
                                  disabled={discoveringLocal}
                                  onClick={() => void handleScanLocalProviders()}
                                >
                                  {discoveringLocal ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <RefreshCw className="w-3.5 h-3.5" />
                                  )}
                                  <span>
                                    {discoveringLocal
                                      ? t("settings.ai.scanningLocal")
                                      : t("settings.ai.scanLocalBtn")}
                                  </span>
                                </SettingsPillButton>
                              </div>
                            )}
                          </section>
                        )}

                        {/* 1. API Key */}
                        <section className="py-6 border-b border-light-outline-variant/85 dark:border-dark-outline-variant/80 flex flex-col gap-2">
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <label className="text-[14px] font-medium text-light-on-surface dark:text-dark-on-surface">
                              {t("settings.ai.apiKeyLabel")}
                            </label>
                            <div className="flex items-center gap-2.5 shrink-0">
                              {draft.mode === "local" ? (
                                <span className="text-[12px] text-light-success dark:text-dark-success whitespace-nowrap">
                                  {t("settings.ai.localNoKeyHint")}
                                </span>
                              ) : draft.hasExistingKey && !draft.clearApiKey ? (
                                <span className="text-[12px] text-light-success dark:text-dark-success whitespace-nowrap">
                                  {draft.existingKeyStorage === "memory"
                                    ? t("settings.ai.keySavedMemory")
                                    : draft.existingKeyStorage === "android-vault"
                                    ? t("settings.ai.keySavedAndroidVault")
                                    : t("settings.ai.keySavedKeyring")}
                                </span>
                              ) : null}
                              {draft.hasExistingKey && draft.mode === "cloud" && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateDraft({
                                      clearApiKey: !draft.clearApiKey,
                                      apiKey: "",
                                    })
                                  }
                                  className={`text-[12px] font-medium hover:underline whitespace-nowrap shrink-0 ${
                                    draft.clearApiKey
                                      ? "text-office-blue dark:text-dark-primary"
                                      : "text-light-error dark:text-dark-error"
                                  }`}
                                >
                                  {draft.clearApiKey
                                    ? t("settings.ai.undoClearKey")
                                    : t("settings.ai.clearKey")}
                                </button>
                              )}
                            </div>
                          </div>

                          {draft.clearApiKey ? (
                            <div className="px-3.5 py-2.5 rounded-xl bg-light-error-container/40 dark:bg-dark-error-container/30 border border-light-error/30 text-[13px] text-light-error dark:text-dark-error">
                              {t("settings.ai.clearKeyNotice")}
                            </div>
                          ) : (
                            <div className="relative">
                              <input
                                type={showApiKey ? "text" : "password"}
                                value={draft.apiKey}
                                onChange={(e) => updateDraft({ apiKey: e.target.value })}
                                placeholder={
                                  draft.hasExistingKey
                                    ? t("settings.ai.apiKeyPlaceholderSaved")
                                    : draft.mode === "local"
                                    ? t("settings.ai.apiKeyPlaceholderLocal")
                                    : t("settings.ai.apiKeyPlaceholderNew")
                                }
                                autoComplete="off"
                                className={`w-full pr-10 font-mono ${inputClass}`}
                              />
                              <button
                                type="button"
                                onClick={() => setShowApiKey((v) => !v)}
                                aria-label={
                                  showApiKey
                                    ? t("settings.ai.hideApiKey")
                                    : t("settings.ai.showApiKey")
                                }
                                className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors"
                              >
                                {showApiKey ? (
                                  <EyeOff className="w-4 h-4" />
                                ) : (
                                  <Eye className="w-4 h-4" />
                                )}
                              </button>
                            </div>
                          )}
                        </section>

                        {/* 2. Base URL */}
                        <section className="py-6 border-b border-light-outline-variant/85 dark:border-dark-outline-variant/80 flex flex-col gap-2">
                          <div className="flex items-center justify-between gap-2">
                            <label className="text-[14px] font-medium text-light-on-surface dark:text-dark-on-surface">
                              {t("settings.ai.baseUrlLabel")}
                            </label>
                            {endpointPreview.verbatim && (
                              <span className="px-2 py-0.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container text-office-blue dark:text-dark-primary text-[11px] font-mono whitespace-nowrap shrink-0">
                                {t("settings.ai.verbatimBadge")}
                              </span>
                            )}
                          </div>
                          <input
                            type="text"
                            required
                            value={draft.baseUrl}
                            onChange={(e) => updateDraft({ baseUrl: e.target.value })}
                            placeholder="https://api.deepseek.com/v1"
                            className={`font-mono ${inputClass}`}
                          />
                          {endpointPreview.chatUrl && (
                            <div className="text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant flex flex-col gap-0.5 mt-0.5">
                              <div className="truncate font-mono">
                                <span className="opacity-70 mr-1">
                                  {t("settings.ai.actualEndpoint")}
                                </span>
                                <span>{endpointPreview.chatUrl}</span>
                              </div>
                              <div className="text-[12px] opacity-80">
                                {t("settings.ai.baseUrlHint")}
                              </div>
                            </div>
                          )}
                        </section>
                      </>
                    )}

                    {/* 3. Models Management (Bounded scrollable chips so Advanced Settings always reachable) */}
                    <section className="py-6 border-b border-light-outline-variant/85 dark:border-dark-outline-variant/80 flex flex-col gap-3">
                      <div className="flex items-center justify-between gap-3 flex-wrap">
                        <div>
                          <div className="text-[14px] font-medium text-light-on-surface dark:text-dark-on-surface">
                            {t("settings.ai.modelsTitle", { count: draft.models.length })}
                          </div>
                          <div className="text-[12.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant mt-0.5">
                            {t("settings.ai.modelsHint")}
                          </div>
                        </div>
                        {isCliDraft && activeCliCatalog ? (
                          <SettingsPillButton
                            onClick={() => {
                              const rec =
                                activeCliStatus?.defaultModels &&
                                activeCliStatus.defaultModels.length > 0
                                  ? [...activeCliStatus.defaultModels]
                                  : [...activeCliCatalog.defaultModels];
                              updateDraft({
                                models: rec,
                                defaultModel: rec[0] || "",
                              });
                            }}
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>{t("settings.ai.cliResetModelsBtn")}</span>
                          </SettingsPillButton>
                        ) : (
                          <SettingsPillButton
                            disabled={fetchingModels}
                            onClick={() => void handleFetchModels()}
                          >
                            {fetchingModels ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Download className="w-3.5 h-3.5" />
                            )}
                            <span>
                              {fetchingModels
                                ? t("settings.ai.fetchingModels")
                                : t("settings.ai.fetchModelsBtn")}
                            </span>
                          </SettingsPillButton>
                        )}
                      </div>

                      {fetchError && (
                        <div className="px-3 py-2.5 rounded-xl bg-light-error-container/45 dark:bg-dark-error-container/35 text-[12.5px] text-light-error dark:text-dark-error flex items-start gap-2">
                          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                          <span className="break-words">{fetchError}</span>
                        </div>
                      )}

                      {/* Bounded Model Chips Area */}
                      {draft.models.length > 0 && (
                        <div className="max-h-36 overflow-y-auto p-2.5 rounded-xl bg-light-surface-container-low/75 dark:bg-dark-surface-container-low/75 border border-light-outline-variant/75 dark:border-dark-outline-variant/75 flex flex-wrap gap-1.5">
                          {draft.models.map((m) => {
                            const isDef = draft.defaultModel === m;
                            return (
                              <span
                                key={m}
                                className={`inline-flex items-center gap-1 pl-2.5 pr-1.5 py-1 rounded-full border font-mono text-[12px] transition-colors ${
                                  isDef
                                    ? "bg-light-surface-container-high dark:bg-dark-surface-container-high border-office-blue/45 dark:border-dark-primary/50 text-office-blue dark:text-dark-primary font-medium"
                                    : "bg-light-surface dark:bg-dark-surface border-[#E2E2E2] dark:border-dark-outline-variant text-light-on-surface dark:text-dark-on-surface"
                                }`}
                              >
                                <button
                                  type="button"
                                  onClick={() => updateDraft({ defaultModel: m })}
                                  title={
                                    isDef
                                      ? t("settings.ai.currentDefaultModel")
                                      : t("settings.ai.setAsDefaultModel")
                                  }
                                  className="flex items-center gap-1"
                                >
                                  <Star
                                    className={`w-3 h-3 ${
                                      isDef ? "fill-current" : "opacity-35 hover:opacity-100"
                                    }`}
                                  />
                                  <span>{m}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleRemoveModelTag(m)}
                                  aria-label={t("settings.ai.removeModelAria", { model: m })}
                                  className="w-4 h-4 rounded-full flex items-center justify-center opacity-55 hover:opacity-100 hover:text-light-error transition-opacity"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </span>
                            );
                          })}
                        </div>
                      )}

                      {/* Quick Add Model Input */}
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={newModelInput}
                          onChange={(e) => setNewModelInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              handleAddModelTag();
                            }
                          }}
                          placeholder={t("settings.ai.addModelPlaceholder")}
                          className={`flex-1 font-mono text-[13px] ${inputClass}`}
                        />
                        <SettingsPillButton
                          onClick={handleAddModelTag}
                          disabled={!newModelInput.trim()}
                        >
                          {t("common.add")}
                        </SettingsPillButton>
                      </div>
                    </section>

                    {/* 4. Connectivity Test */}
                    <section className="py-6 border-b border-light-outline-variant/85 dark:border-dark-outline-variant/80 flex flex-col gap-3">
                      <div className="flex items-center justify-between gap-3 flex-wrap">
                        <div className="flex flex-col gap-1">
                          <span className="text-[14px] font-medium text-light-on-surface dark:text-dark-on-surface">
                            {t("settings.ai.connectivityTitle")}
                          </span>
                          {!isCliDraft && (
                            <label className="inline-flex items-center gap-2 text-[12.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={checkTools}
                                onChange={(e) => setCheckTools(e.target.checked)}
                                className="rounded accent-office-blue"
                              />
                              <span>{t("settings.ai.checkToolsLabel")}</span>
                            </label>
                          )}
                        </div>
                        <SettingsPillButton
                          disabled={testing}
                          onClick={() => void handleTestConnection()}
                        >
                          {testing ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-office-blue dark:text-dark-primary" />
                          ) : (
                            <PlugZap className="w-3.5 h-3.5 text-office-blue dark:text-dark-primary" />
                          )}
                          <span>
                            {testing
                              ? t("settings.ai.testingBtn")
                              : t("settings.ai.testDefaultModelBtn")}
                          </span>
                        </SettingsPillButton>
                      </div>

                      {testResult && (
                        <div
                          className={`p-3 rounded-xl border text-[13px] flex flex-col gap-1 ${
                            testResult.ok
                              ? "bg-light-success/8 border-light-success/30 text-light-success dark:text-dark-success"
                              : "bg-light-error-container/40 dark:bg-dark-error-container/30 border-light-error/30 text-light-error dark:text-dark-error"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 font-medium">
                            <span className="flex items-center gap-1.5">
                              {testResult.ok ? (
                                <CheckCircle2 className="w-4 h-4 shrink-0" />
                              ) : (
                                <AlertCircle className="w-4 h-4 shrink-0" />
                              )}
                              <span>
                                {testResult.ok
                                  ? t("settings.ai.testPassed")
                                  : `${t("settings.ai.testFailed")}${
                                      testResult.statusCode
                                        ? ` (HTTP ${testResult.statusCode})`
                                        : ""
                                    }`}
                              </span>
                            </span>
                            <div className="flex items-center gap-2 font-mono text-[11.5px] tabular-nums shrink-0">
                              {testResult.supportsTools !== null &&
                                testResult.supportsTools !== undefined && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-light-surface/80 dark:bg-dark-surface/80 whitespace-nowrap shrink-0">
                                    <Wrench className="w-3 h-3" />
                                    {testResult.supportsTools
                                      ? t("settings.ai.supportsTools")
                                      : t("settings.ai.noToolsSupport")}
                                  </span>
                                )}
                              {testResult.latencyMs > 0 && (
                                <span>{testResult.latencyMs} ms</span>
                              )}
                            </div>
                          </div>
                          <div className="text-[12px] opacity-90 break-words">
                            {testResult.message}
                            {testResult.replyPreview
                              ? t("settings.ai.replyPreview", {
                                  preview: testResult.replyPreview,
                                })
                              : ""}
                          </div>
                        </div>
                      )}
                    </section>

                    {/* 5. Collapsible Advanced Network & Protocol Settings */}
                    <div ref={advancedSectionRef}>
                      <SettingsDisclosure
                        label={
                          isCliDraft
                            ? t("settings.ai.cliAdvancedToggle")
                            : t("settings.ai.advancedToggle")
                        }
                        open={advancedOpen}
                        onToggle={handleToggleAdvanced}
                      >
                        <div className="pt-4 flex flex-col gap-4">
                          {isCliDraft && activeCliCatalog ? (
                            <div className="flex flex-col gap-1.5">
                              <label className="text-[12.5px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                {t("settings.ai.cliCustomBinaryLabel")}
                              </label>
                              <input
                                type="text"
                                value={
                                  draft.baseUrl.startsWith("cli://") ? "" : draft.baseUrl
                                }
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  updateDraft({
                                    baseUrl: raw.trim()
                                      ? raw
                                      : activeCliCatalog.defaultBaseUrl,
                                  });
                                }}
                                placeholder={t("settings.ai.cliCustomBinaryPlaceholder", {
                                  path:
                                    activeCliStatus?.binaryPath ||
                                    activeCliCatalog.defaultBaseUrl,
                                })}
                                className={`font-mono ${inputClass}`}
                              />
                            </div>
                          ) : (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                              <div className="flex flex-col gap-1.5 min-w-0">
                                <label className="text-[12.5px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                  {t("settings.ai.protocolLabel")}
                                </label>
                                <SettingsPillSelect<AiProtocol>
                                  value={draft.protocol}
                                  ariaLabel={t("settings.ai.protocolLabel")}
                                  fullWidth={isMobile}
                                  minWidth={200}
                                  onChange={(nextProtocol) =>
                                    updateDraft({ protocol: nextProtocol })
                                  }
                                  options={[
                                    {
                                      value: "openai_compatible",
                                      label: t("settings.ai.protocolOpenai"),
                                    },
                                    {
                                      value: "anthropic",
                                      label: t("settings.ai.protocolAnthropic"),
                                    },
                                    {
                                      value: "google",
                                      label: t("settings.ai.protocolGoogle"),
                                    },
                                  ]}
                                />
                              </div>
                              <div className="flex flex-col gap-1.5 min-w-0">
                                <label className="text-[12.5px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                  {t("settings.ai.modeLabel")}
                                </label>
                                <SettingsPillSelect<"cloud" | "local">
                                  value={draft.mode === "local" ? "local" : "cloud"}
                                  ariaLabel={t("settings.ai.modeLabel")}
                                  fullWidth={isMobile}
                                  minWidth={200}
                                  onChange={(nextMode) => updateDraft({ mode: nextMode })}
                                  options={[
                                    {
                                      value: "cloud",
                                      label: t("settings.ai.modeCloud"),
                                    },
                                    {
                                      value: "local",
                                      label: t("settings.ai.modeLocal"),
                                    },
                                  ]}
                                />
                              </div>
                            </div>
                          )}

                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                            <div className="sm:col-span-2 flex flex-col gap-1.5">
                              <label className="text-[12.5px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                {isCliDraft
                                  ? t("settings.ai.cliProxyHint")
                                  : t("settings.ai.proxyLabel")}
                              </label>
                              <input
                                type="text"
                                value={draft.proxyUrl}
                                onChange={(e) => updateDraft({ proxyUrl: e.target.value })}
                                placeholder="http://127.0.0.1:7890"
                                className={`font-mono ${inputClass}`}
                              />
                            </div>
                            <div className="flex flex-col gap-1.5">
                              <label className="text-[12.5px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                {t("settings.ai.timeoutLabel")}
                              </label>
                              <input
                                type="number"
                                min={5}
                                max={600}
                                value={draft.timeoutSecs}
                                onChange={(e) => updateDraft({ timeoutSecs: e.target.value })}
                                placeholder="60"
                                className={`font-mono ${inputClass}`}
                              />
                            </div>
                          </div>

                          <div className="flex flex-col gap-2">
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              <span className="text-[12.5px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                {isCliDraft
                                  ? t("settings.ai.cliEnvVarsLabel")
                                  : t("settings.ai.headersLabel")}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  updateDraft({
                                    headers: [
                                      ...draft.headers,
                                      {
                                        id: `hdr-${Date.now().toString(36)}-${Math.random()
                                          .toString(36)
                                          .slice(2, 5)}`,
                                        key:
                                          isCliDraft && activeCliCatalog
                                            ? activeCliCatalog.configDirEnvVar
                                            : "",
                                        value: "",
                                      },
                                    ],
                                  })
                                }
                                className="text-[12px] font-medium text-office-blue dark:text-dark-primary hover:underline flex items-center gap-0.5 whitespace-nowrap shrink-0"
                              >
                                <Plus className="w-3.5 h-3.5" />
                                <span>
                                  {isCliDraft && activeCliCatalog
                                    ? t("settings.ai.cliAddEnvVarBtn", {
                                        envVar: activeCliCatalog.configDirEnvVar,
                                      })
                                    : t("settings.ai.addHeaderBtn")}
                                </span>
                              </button>
                            </div>

                            {isCliDraft && activeCliCatalog && (
                              <p className="text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                {t("settings.ai.cliEnvVarsHint", {
                                  envVar: activeCliCatalog.configDirEnvVar,
                                })}
                              </p>
                            )}

                            {draft.headers.length > 0 && (
                              <div className="flex flex-col gap-2">
                                {draft.headers.map((row) => (
                                  <div key={row.id} className="flex items-center gap-2 min-w-0">
                                    <input
                                      type="text"
                                      value={row.key}
                                      onChange={(e) =>
                                        updateDraft({
                                          headers: draft.headers.map((h) =>
                                            h.id === row.id ? { ...h, key: e.target.value } : h
                                          ),
                                        })
                                      }
                                      placeholder={
                                        isCliDraft && activeCliCatalog
                                          ? activeCliCatalog.configDirEnvVar
                                          : "Header Name"
                                      }
                                      className={`w-[38%] min-w-0 font-mono text-[12.5px] ${inputClass}`}
                                    />
                                    <input
                                      type="text"
                                      value={row.value}
                                      onChange={(e) =>
                                        updateDraft({
                                          headers: draft.headers.map((h) =>
                                            h.id === row.id ? { ...h, value: e.target.value } : h
                                          ),
                                        })
                                      }
                                      placeholder={
                                        isCliDraft
                                          ? "/path/to/profile-dir"
                                          : "Header Value"
                                      }
                                      className={`flex-1 min-w-0 font-mono text-[12.5px] ${inputClass}`}
                                    />
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateDraft({
                                          headers: draft.headers.filter((h) => h.id !== row.id),
                                        })
                                      }
                                      aria-label={t("settings.ai.deleteHeaderAria")}
                                      className="w-8 h-8 rounded-full flex items-center justify-center text-light-on-surface-variant hover:text-light-error hover:bg-light-error/8 transition-colors shrink-0"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      </SettingsDisclosure>
                    </div>
                  </div>
                </div>

                {/* Sticky Footer Action Bar */}
                <div
                  className={`px-5 sm:px-8 border-t border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-3 shrink-0 ${
                    isMobile
                      ? "pt-3.5 uo-mobile-dock-pad bg-[var(--uo-mobile-surface)]"
                      : "py-3.5 bg-light-surface dark:bg-dark-background"
                  }`}
                >
                  <span className="text-[13px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {dirty ? t("settings.ai.unsavedChanges") : t("settings.ai.configSynced")}
                  </span>
                  <SettingsPillButton type="submit" variant="primary" disabled={saving}>
                    {saving ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Save className="w-3.5 h-3.5" />
                    )}
                    <span>{saving ? t("common.saving") : t("settings.ai.saveConfigBtn")}</span>
                  </SettingsPillButton>
                </div>
              </form>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center gap-3 p-8 text-center">
                <p className="text-[14px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {t("settings.ai.emptyProviders")}
                </p>
                <SettingsPillButton variant="primary" onClick={() => setAddModalOpen(true)}>
                  {t("settings.ai.addCustomBtn")}
                </SettingsPillButton>
              </div>
            ))}
        </div>
      ) : (
        <div
          className={`flex-1 min-w-0 overflow-y-auto ${
            isMobile
              ? "px-4 py-4 bg-transparent uo-mobile-dock-pad"
              : "px-5 sm:px-8 lg:px-14 py-6 sm:py-9 bg-light-surface dark:bg-dark-background"
          }`}
        >
          <div className="w-full max-w-[780px] mx-auto pb-12">
            {section === "general" && <GeneralSettingsSection isActive={isActive} />}

            {section === "appearance" && <AppearanceSettingsSection isActive={isActive} />}

            {section === "shortcuts" && <ShortcutsSettingsSection isActive={isActive} />}

            {section === "sync" && <SyncSettingsSection isActive={isActive} />}

            {section === "feedback" && <FeedbackSettingsSection />}

            {section === "privacy" && (
              <div>
                <SettingsPageHeader title={t("settings.privacy.title")} />

                <SettingsGroupHeading
                  first
                  title={locale === "en-US" ? "Safety & Sandbox" : "安全与沙箱策略"}
                />

                <SettingsRow
                  title={t("settings.privacy.writeConfirmTitle")}
                  description={t("settings.privacy.writeConfirmDesc")}
                >
                  <SettingsToggle
                    checked={requireWriteConfirmation}
                    ariaLabel={t("settings.privacy.writeConfirmTitle")}
                    onChange={(next) => {
                      setRequireWriteConfirmation(next);
                      addToast(
                        next
                          ? t("settings.privacy.writeConfirmOnToast")
                          : t("settings.privacy.writeConfirmOffToast"),
                        next ? "success" : "warning"
                      );
                    }}
                  />
                </SettingsRow>

                <SettingsRow
                  title={t("settings.privacy.offlineDemoTitle")}
                  description={t("settings.privacy.offlineDemoDesc")}
                  borderless
                >
                  <SettingsToggle
                    checked={allowOfflineDemoMode}
                    ariaLabel={t("settings.privacy.offlineDemoTitle")}
                    onChange={(next) => {
                      setAllowOfflineDemoMode(next);
                      addToast(
                        next
                          ? t("settings.privacy.offlineDemoOnToast")
                          : t("settings.privacy.offlineDemoOffToast"),
                        "info"
                      );
                    }}
                  />
                </SettingsRow>

                <SettingsGroupHeading
                  title={t("settings.privacy.permissionsCardTitle")}
                  action={
                    <SettingsPillButton
                      variant={showTechCodes ? "primary" : "default"}
                      onClick={() => setShowTechCodes((v) => !v)}
                    >
                      <Code2 className="w-3.5 h-3.5 shrink-0" />
                      <span>{t("settings.privacy.showTechCodes")}</span>
                    </SettingsPillButton>
                  }
                />

                <p className="mt-2.5 text-[13px] leading-[20px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {t("settings.privacy.permissionsCardDesc")}
                </p>

                <div className="mt-3 divide-y divide-light-outline-variant/85 dark:divide-dark-outline-variant/80">
                  {installedPlugins.map((p) => (
                    <div key={p.id} className="py-4 first:pt-2 flex flex-col gap-2.5">
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-[14px] font-medium text-light-on-surface dark:text-dark-on-surface truncate">
                            {p.name}
                          </span>
                          {!p.enabled && (
                            <span className="px-2 py-0.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-nowrap shrink-0">
                              {t("common.disabled")}
                            </span>
                          )}
                        </div>
                        <span className="font-mono text-[12px] text-light-outline dark:text-dark-outline shrink-0">
                          {showTechCodes ? `${p.id} · v${p.version}` : `v${p.version}`}
                        </span>
                      </div>

                      {p.permissions.length === 0 ? (
                        <div className="text-[13px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                          {t("settings.privacy.noExtraPermissions")}
                        </div>
                      ) : (
                        <div className="rounded-xl bg-light-surface-container-low/70 dark:bg-dark-surface-container-low/70 divide-y divide-light-outline-variant/65 dark:divide-dark-outline-variant/60">
                          {p.permissions.map((perm) => {
                            const info = describePermission(perm, locale);
                            return (
                              <div
                                key={perm}
                                className="px-3.5 py-2.5 flex items-start gap-2.5"
                              >
                                <span
                                  className={`mt-0.5 px-2 py-0.5 rounded-full border text-[11px] font-medium whitespace-nowrap shrink-0 ${getPermissionBadgeClasses(
                                    info
                                  )}`}
                                >
                                  {info.riskLabel}
                                </span>
                                <div className="min-w-0 flex-1 flex flex-col gap-0.5">
                                  <div className="flex items-center flex-wrap gap-1.5">
                                    <span className="text-[13px] font-medium text-light-on-surface dark:text-dark-on-surface">
                                      {info.title}
                                    </span>
                                    {showTechCodes && (
                                      <code className="px-1.5 py-0.5 rounded bg-light-surface-container dark:bg-dark-surface-container font-mono text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                        {info.raw}
                                      </code>
                                    )}
                                  </div>
                                  <p className="text-[12.5px] leading-[19px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                    {info.detail}
                                  </p>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {section === "storage" && (
              <div>
                <SettingsPageHeader title={t("settings.storage.title")} />

                {/* Pending Restart Banner (Desktop only) */}
                {!isAndroid && systemInfo.pendingDataDir && (
                  <div className="mt-6 p-4 rounded-xl border border-light-warning/40 dark:border-dark-warning/40 bg-light-warning/8 dark:bg-dark-warning/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex flex-col gap-1 min-w-0">
                      <div className="text-[14px] font-medium text-light-warning dark:text-dark-warning flex items-center gap-1.5">
                        <AlertCircle className="w-4 h-4 shrink-0" />
                        <span>{t("settings.storage.pendingTitle")}</span>
                      </div>
                      <div className="text-[13px] text-light-on-surface dark:text-dark-on-surface break-all">
                        {t("settings.storage.pendingNextDir")}
                        <code className="ml-1.5 px-2 py-0.5 rounded bg-light-surface/85 dark:bg-dark-surface/85 font-mono text-[12px]">
                          {systemInfo.pendingDataDir}
                        </code>
                      </div>
                      {lastDirMessage && (
                        <div className="text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                          {lastDirMessage}
                        </div>
                      )}
                    </div>
                    <SettingsPillButton
                      variant="primary"
                      disabled={restartingApp}
                      onClick={() => void handleRestartApp()}
                    >
                      {restartingApp ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {restartingApp
                          ? t("settings.storage.restartingBtn")
                          : t("settings.storage.restartNowBtn")}
                      </span>
                    </SettingsPillButton>
                  </div>
                )}

                {/* Current Paths */}
                <SettingsGroupHeading
                  first
                  title={locale === "en-US" ? "Current Locations" : "当前存储路径"}
                />

                <SettingsRow
                  align="start"
                  title={t("settings.storage.currentDirTitle")}
                  badge={
                    <span
                      className={`px-2 py-0.5 rounded-full border text-[11px] font-medium whitespace-nowrap shrink-0 ${
                        systemInfo.isCustomDataDir
                          ? "bg-light-surface-container dark:bg-dark-surface-container border-office-blue/35 text-office-blue dark:text-dark-primary"
                          : "bg-light-success/10 dark:bg-dark-success/15 border-light-success/25 dark:border-dark-success/25 text-light-success dark:text-dark-success"
                      }`}
                    >
                      {systemInfo.isCustomDataDir
                        ? t("settings.storage.badgeCustom")
                        : t("settings.storage.badgeDefault")}
                    </span>
                  }
                  description={
                    <code className="mt-1.5 inline-block px-2.5 py-1.5 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low font-mono text-[12.5px] text-light-on-surface dark:text-dark-on-surface selectable-text break-all">
                      {systemInfo.dataDir || systemInfo.vaultPath}
                    </code>
                  }
                >
                  {!isAndroid && (
                    <SettingsPillButton onClick={() => void handleOpenDataDir()}>
                      <FolderOpen className="w-3.5 h-3.5 shrink-0" />
                      <span>{t("settings.storage.openDirBtn")}</span>
                    </SettingsPillButton>
                  )}
                  <SettingsPillButton onClick={() => void handleCopyDataDir()}>
                    {copiedPath ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-light-success dark:text-dark-success shrink-0" />
                        <span>{t("common.copied")}</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 shrink-0" />
                        <span>{t("settings.storage.copyPathBtn")}</span>
                      </>
                    )}
                  </SettingsPillButton>
                </SettingsRow>

                <SettingsRow
                  align="start"
                  title={t("settings.storage.pluginsDirLabel")}
                  description={
                    <code className="mt-1.5 inline-block px-2.5 py-1.5 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low font-mono text-[12.5px] text-light-on-surface dark:text-dark-on-surface selectable-text break-all">
                      {systemInfo.pluginsDir}
                    </code>
                  }
                />

                <div className="pt-3.5 flex flex-wrap items-center justify-between gap-2 text-[12px] text-light-outline dark:text-dark-outline font-mono">
                  <span>
                    {t("settings.storage.runtimeLabel", {
                      runtime: isCompatShellRuntime()
                        ? locale === "en-US"
                          ? "Compat Desktop Shell"
                          : "兼容桌面壳"
                        : systemInfo.runtime === "tauri"
                        ? "Tauri 2 Native"
                        : "Web Preview",
                    })}
                  </span>
                  <span>
                    {t("settings.storage.platformLabel", {
                      platform: systemInfo.platform,
                      version: systemInfo.appVersion,
                    })}
                  </span>
                </div>

                {/* Android Sandbox Info OR Desktop Change Storage Location */}
                {isAndroid ? (
                  <>
                    <SettingsGroupHeading
                      title={t("settings.storage.androidSandboxTitle")}
                    />
                    <div className="mt-4 p-4 rounded-xl bg-light-surface-container-low/75 dark:bg-dark-surface-container-low/75 flex items-start gap-3">
                      <div className="w-8 h-8 rounded-full bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant text-office-blue dark:text-dark-primary flex items-center justify-center shrink-0 mt-0.5">
                        <ShieldCheck className="w-4 h-4" />
                      </div>
                      <p className="text-[13px] leading-[20px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {t("settings.storage.androidSandboxDesc")}
                      </p>
                    </div>
                  </>
                ) : (
                  <>
                    <SettingsGroupHeading title={t("settings.storage.changeTitle")} />

                    <p className="mt-2.5 text-[13px] leading-[20px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {t("settings.storage.changeDesc")}
                    </p>

                    <div className="mt-4 flex flex-col gap-3.5">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <input
                          type="text"
                          value={newDirInput}
                          onChange={(e) => setNewDirInput(e.target.value)}
                          placeholder={t("settings.storage.newDirPlaceholder")}
                          className={`flex-1 min-w-0 font-mono text-[13px] ${inputClass}`}
                        />
                        <SettingsPillButton onClick={() => void handlePickDataDir()}>
                          <FolderOpen className="w-3.5 h-3.5 shrink-0" />
                          <span>{t("settings.storage.browseFolderBtn")}</span>
                        </SettingsPillButton>
                      </div>

                      <label className="inline-flex items-center gap-2 text-[13px] text-light-on-surface dark:text-dark-on-surface cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={migrateData}
                          onChange={(e) => setMigrateData(e.target.checked)}
                          className="rounded accent-office-blue"
                        />
                        <span>{t("settings.storage.migrateLabel")}</span>
                      </label>

                      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                        <div className="flex items-center gap-2">
                          <SettingsPillButton
                            variant="primary"
                            disabled={!newDirInput.trim() || applyingDataDir || resettingDataDir}
                            onClick={() => void handleApplyDataDir()}
                          >
                            {applyingDataDir && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                            <span>
                              {applyingDataDir
                                ? t("settings.storage.applyingBtn")
                                : t("settings.storage.applyNewDirBtn")}
                            </span>
                          </SettingsPillButton>

                          {systemInfo.isCustomDataDir && (
                            <SettingsPillButton
                              disabled={applyingDataDir || resettingDataDir}
                              onClick={() => void handleResetDataDir()}
                            >
                              {resettingDataDir ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <RotateCcw className="w-3.5 h-3.5" />
                              )}
                              <span>{t("settings.storage.resetDefaultDirBtn")}</span>
                            </SettingsPillButton>
                          )}
                        </div>

                        {systemInfo.isCustomDataDir && systemInfo.defaultDataDir && (
                          <span className="text-[12px] font-mono text-light-outline dark:text-dark-outline truncate max-w-full">
                            {t("settings.storage.defaultPathPrefix", {
                              path: systemInfo.defaultDataDir,
                            })}
                          </span>
                        )}
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Lightweight Add Custom Provider Dialog (Portal Bottom Sheet on Mobile) */}
      {addModalOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="uo-add-provider-title"
            onClick={() => setAddModalOpen(false)}
            className="fixed inset-0 z-[75] bg-black/40 backdrop-blur-[1px] flex items-end sm:items-center justify-center sm:px-4"
          >
            <form
              onClick={(e) => e.stopPropagation()}
              onSubmit={(e) => void handleCreateCustomProvider(e)}
              style={{ backgroundColor: "var(--uo-bg-surface)" }}
              className="w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl border-t sm:border border-light-outline-variant dark:border-dark-outline-variant shadow-xl px-5 pt-2.5 sm:p-6 pb-[max(20px,env(safe-area-inset-bottom,0px))] sm:pb-6 max-h-[88dvh] overflow-y-auto flex flex-col gap-4 animate-fade-slide"
            >
              <div className="sm:hidden pb-0.5 flex justify-center shrink-0">
                <span
                  aria-hidden="true"
                  className="w-9 h-1 rounded-full bg-light-outline-variant dark:bg-dark-outline-variant"
                />
              </div>

              <div className="flex items-center justify-between gap-3">
                <h3
                  id="uo-add-provider-title"
                  className="text-[17px] font-semibold text-light-on-surface dark:text-dark-on-surface"
                >
                  {t("settings.ai.modalTitle")}
                </h3>
                <button
                  type="button"
                  onClick={() => setAddModalOpen(false)}
                  aria-label={t("common.close")}
                  className="w-8 h-8 rounded-full flex items-center justify-center text-light-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container transition-colors shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex flex-col gap-1.5 min-w-0">
                <label className="text-[13px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {t("settings.ai.modalNameLabel")}
                </label>
                <input
                  autoFocus={!isMobile}
                  type="text"
                  required
                  value={addForm.name}
                  onChange={(e) => setAddForm({ ...addForm, name: e.target.value })}
                  placeholder={t("settings.ai.modalNamePlaceholder")}
                  className={`w-full min-w-0 ${inputClass}`}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="flex flex-col gap-1.5 min-w-0">
                  <label className="text-[13px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {t("settings.ai.modalProtocolLabel")}
                  </label>
                  <SettingsPillSelect<AiProtocol>
                    value={addForm.protocol}
                    ariaLabel={t("settings.ai.modalProtocolLabel")}
                    fullWidth
                    onChange={(nextProtocol) =>
                      setAddForm({ ...addForm, protocol: nextProtocol })
                    }
                    options={[
                      {
                        value: "openai_compatible",
                        label: t("settings.ai.protocolOpenai"),
                      },
                      {
                        value: "anthropic",
                        label: t("settings.ai.protocolAnthropic"),
                      },
                      {
                        value: "google",
                        label: t("settings.ai.protocolGoogle"),
                      },
                    ]}
                  />
                </div>
                <div className="flex flex-col gap-1.5 min-w-0">
                  <label className="text-[13px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {t("settings.ai.modeLabel")}
                  </label>
                  <SettingsPillSelect<"cloud" | "local">
                    value={addForm.mode}
                    ariaLabel={t("settings.ai.modeLabel")}
                    fullWidth
                    onChange={(mode) => {
                      setAddForm({
                        ...addForm,
                        mode,
                        baseUrl:
                          mode === "local" && addForm.baseUrl === "https://api.openai.com/v1"
                            ? "http://localhost:1234/v1"
                            : addForm.baseUrl,
                      });
                    }}
                    options={[
                      {
                        value: "cloud",
                        label: t("settings.ai.modeCloud"),
                      },
                      {
                        value: "local",
                        label: t("settings.ai.modeLocalShort"),
                      },
                    ]}
                  />
                </div>
              </div>

              <div className="flex flex-col gap-1.5 min-w-0">
                <label className="text-[13px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Base URL
                </label>
                <input
                  type="text"
                  required
                  value={addForm.baseUrl}
                  onChange={(e) => setAddForm({ ...addForm, baseUrl: e.target.value })}
                  placeholder="https://api.example.com/v1"
                  className={`w-full min-w-0 font-mono ${inputClass}`}
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <SettingsPillButton onClick={() => setAddModalOpen(false)}>
                  {t("common.cancel")}
                </SettingsPillButton>
                <SettingsPillButton
                  type="submit"
                  variant="primary"
                  disabled={creatingCustom}
                >
                  {creatingCustom
                    ? t("settings.ai.modalCreating")
                    : t("settings.ai.modalCreateBtn")}
                </SettingsPillButton>
              </div>
            </form>
          </div>,
          document.body
        )}

      {/* Remote Model Picker Modal */}
      {draft && (
        <ModelPickerModal
          open={pickerState.open}
          providerName={draft.name}
          source={pickerState.source}
          fetchedModels={pickerState.models}
          selectedModels={draft.models}
          defaultModel={draft.defaultModel}
          onClose={() => setPickerState((prev) => ({ ...prev, open: false }))}
          onConfirm={(selectedModels, defaultModel) => {
            updateDraft({
              models: selectedModels,
              defaultModel: defaultModel || selectedModels[0] || draft.defaultModel,
            });
            setPickerState((prev) => ({ ...prev, open: false }));
            addToast(
              t("settings.ai.toastModelsSelected", { count: selectedModels.length }),
              "success"
            );
          }}
        />
      )}
    </div>
  );
}
