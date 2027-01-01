import { Channel, invoke as tauriInvoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type {
  LocalReminderInput,
  NotificationPermissionStatus,
  NotificationSyncResult,
  OpenedFileHandle,
  Platform,
  PluginManifest,
} from "@uoffice/plugin-sdk";
import { detectIsAndroid, detectIsMobileLayout } from "@/runtime/layoutDetect";
import { resolveEndpointUrl } from "@/runtime/providerPresets";
import {
  compatInvoke,
  compatStreamAi,
  isCompatShellRuntime,
  isNativeTauriRuntime,
  shutdownCompatEventStream,
} from "@/services/compatTransport";

// ============================================================================
// Runtime Detection
// ============================================================================

export { isCompatShellRuntime, isNativeTauriRuntime };

export function isTauriRuntime(): boolean {
  return isNativeTauriRuntime() || isCompatShellRuntime();
}

async function callBackend<T>(
  cmd: string,
  args?: Record<string, unknown>
): Promise<T> {
  if (isNativeTauriRuntime()) {
    return tauriInvoke<T>(cmd, args);
  }
  if (isCompatShellRuntime()) {
    return compatInvoke<T>(cmd, args);
  }
  throw new Error(
    `Backend command "${cmd}" requires native Tauri or compat-shell runtime.`
  );
}

export function detectClientPlatform(): Platform {
  if (typeof window !== "undefined" && isCompatShellRuntime()) {
    const compatPlatform = (
      window as unknown as Record<string, unknown>
    ).__UOFFICE_COMPAT_PLATFORM__;
    if (compatPlatform === "linux") return "linux" as unknown as Platform;
    if (compatPlatform === "windows") return "windows";
    if (compatPlatform === "macos") return "macos";
    if (compatPlatform === "android") return "android";
  }
  if (typeof navigator === "undefined") return "windows";
  const ua = navigator.userAgent.toLowerCase();
  if (ua.includes("android")) return "android";
  if (ua.includes("mac")) return "macos";
  return "windows";
}

// ============================================================================
// IPC Domain Types (aligned with docs/backend-design.md)
// ============================================================================

export interface NotificationLaunchTarget {
  pluginId: string;
  viewId?: string | null;
  params?: Record<string, string> | null;
}

export interface PluginRecord {
  pluginId: string;
  version: string;
  isBuiltin: boolean;
  enabled: boolean;
  installPath: string;
  manifest: PluginManifest;
  sha256?: string;
  sortOrder: number;
  installedAt: number;
  updatedAt: number;
  grantedPermissions?: string[];
}

export interface PluginInstallPreview {
  stagingId: string;
  manifest: PluginManifest;
  sha256: string;
  sizeBytes?: number;
  fileSizeBytes?: number;
  permissions?: string[];
  skills?: SkillIndexItem[];
  alreadyInstalledVersion?: string | null;
  warnings?: string[];
  sourceLabel?: string | null;
}

export interface RemoteRegistryAuthor {
  name: string;
  github?: string;
  url?: string;
  verified?: boolean;
}

export interface RemoteRegistryPlugin {
  id: string;
  name: string;
  nameEn?: string;
  tagline?: string;
  description: string;
  category?: string;
  tags?: string[];
  kind?: "plugin" | "skill" | "theme";
  status?: "active" | "deprecated" | "yanked";
  yankedReason?: string;
  deprecatedReason?: string;
  author?: RemoteRegistryAuthor;
  trustTier?: "official" | "community" | "local";
  icon?: string;
  iconUrl?: string;
  previewSwatches?: string[];
  screenshots?: string[];
  latestVersion: string;
  minHostVersion?: string;
  releasedAt?: string;
  changelog?: string;
  platforms?: Platform[];
  permissions?: string[];
  hasAiTools?: boolean;
  hasAiSkills?: boolean;
  sizeBytes?: number;
  sizeLabel?: string;
  downloadUrl: string;
  sha256?: string;
  signature?: string;
  repoUrl?: string;
  issuesUrl?: string;
  license?: string;
  sourceId?: string;
  sourceName?: string;
  downloads?: number;
  ratingAvg?: number | null;
  ratingCount?: number;
  ratingDist?: [number, number, number, number, number];
  topTags?: Record<string, number>;
  githubStars?: number;
  healthStatus?: "healthy" | "degraded" | "broken" | "yanked";
}

export interface RegistryFetchResult {
  registryVersion: number;
  registryName: string;
  updatedAt?: string | null;
  plugins: RemoteRegistryPlugin[];
  yankedPlugins?: Record<string, { reason?: string; updatedAt?: number }>;
  sourceUrl: string;
  fromCache: boolean;
  fetchedAt: number;
  error?: string | null;
}

export interface DevMountInfo {
  pluginId: string;
  dirPath: string;
  manifest: PluginManifest;
  autoReload: boolean;
  mountedAt: number;
}

export interface PublishPreflightCheck {
  id: string;
  label: string;
  status: "pass" | "warn" | "fail";
  detail: string;
}

export interface PreparedPublishPackage {
  stagingId: string;
  sourceKind: "dir" | "uop" | "skill-draft" | "theme-draft";
  kind?: "plugin" | "skill" | "theme";
  sourcePath: string;
  fileName: string;
  manifest: Record<string, unknown>;
  pluginId: string;
  name: string;
  version: string;
  description: string;
  category: string;
  minHostVersion: string;
  platforms: string[];
  permissions: string[];
  hasAiTools: boolean;
  hasAiSkills: boolean;
  authorName: string;
  authorUrl?: string | null;
  icon: string;
  iconAssetRelPath?: string | null;
  iconDataUrl?: string | null;
  sizeBytes: number;
  sha256: string;
  checks: PublishPreflightCheck[];
  ready: boolean;
}

export interface PublishMetadataInput {
  stagingId: string;
  name: string;
  nameEn?: string;
  tagline: string;
  description: string;
  category: string;
  tags: string[];
  changelog: string;
  authorName: string;
  authorUrl?: string;
  authorGithub?: string;
  repoUrl?: string;
  issuesUrl?: string;
  license?: string;
}

export interface PublishSubmitResult {
  channel: "gateway" | "github";
  submissionId: string;
  prUrl?: string | null;
  branchName?: string | null;
  pluginId: string;
  version: string;
  sha256: string;
  message: string;
  manageTokenSaved?: boolean;
}

export interface GithubTokenStatus {
  hasToken: boolean;
  login?: string | null;
  avatarUrl?: string | null;
}

export interface SkillDraftInput {
  id: string;
  name: string;
  version: string;
  description: string;
  category: string;
  authorName?: string;
  skillName: string;
  skillDescription: string;
  skillMarkdown: string;
  icon?: string;
}

export interface ThemeDraftAsset {
  path: string;
  contentBase64: string;
}

export interface ThemeDraftInput {
  id: string;
  name: string;
  nameEn?: string;
  version: string;
  description: string;
  category: string;
  authorName?: string;
  lightPaletteJson?: string;
  darkPaletteJson?: string;
  previewSwatches?: string[];
  iconSvg?: string;
  assets?: ThemeDraftAsset[];
}

export interface ManagedPublishedPlugin {
  pluginId: string;
  name?: string;
  version?: string;
  kind?: string;
  publishedAt: number;
  gatewayUrl?: string;
  channel?: "gateway" | "github" | string;
  prUrl?: string;
  hasManageToken: boolean;
}

export interface UnpublishResult {
  ok: boolean;
  pluginId: string;
  status: string;
  prUrl?: string;
  message: string;
}

export interface ExternalNoteFileInfo {
  path: string;
  isSyncedFile: boolean;
  mtimeMs: number;
  sha256: string;
}

export interface ExternalNoteCheckResult {
  exists: boolean;
  changed: boolean;
  content?: string;
  mtimeMs?: number;
  sha256?: string;
}

export interface SubmissionStatusItem {
  pluginId: string;
  status: string; // "pending_review" | "changes_requested" | "published" | "yanked" | "withdrawn" | "deleted"
  prNumber?: number | null;
  prUrl?: string | null;
  feedback?: string | null;
  healthStatus?: string | null;
  updatedAt?: number | null;
}

export interface WithdrawSubmissionResult {
  ok: boolean;
  pluginId: string;
  status: string;
  message: string;
}

export interface AdminTokenStatus {
  configured: boolean;
}

export interface AdminQueueItem {
  pluginId: string;
  name?: string | null;
  version?: string | null;
  kind?: string | null;
  author?: string | null;
  status: string;
  prNumber?: number | null;
  prUrl?: string | null;
  feedback?: string | null;
  updatedAt?: number | null;
}

export interface AdminModerationQueue {
  pending: AdminQueueItem[];
  yanked: AdminQueueItem[];
}

export interface AdminModerateResult {
  ok: boolean;
  pluginId: string;
  action: string;
  status: string;
  message: string;
}

export interface SkillIndexItem {
  pluginId: string;
  skillId: string;
  name: string;
  description: string;
  skillPath: string;
}

export interface SearchHit {
  pluginId: string;
  docId: string;
  title: string;
  snippet: string;
  tags: string[];
  score?: number;
  updatedAt?: number;
}

export type AiProtocol =
  | "openai_compatible"
  | "anthropic"
  | "google"
  | "cli_claude"
  | "cli_codex"
  | "cli_gemini";

export interface AiProviderConfig {
  id: string;
  name: string;
  protocol: AiProtocol;
  baseUrl: string;
  models: string[];
  defaultModel: string;
  enabled: boolean;
  mode?: "cloud" | "local" | "cli";
  headers?: Record<string, string>;
  timeoutSecs?: number | null;
  proxyUrl?: string | null;
}

export interface AiProviderView extends AiProviderConfig {
  hasApiKey: boolean;
  keyStorage?: "keyring" | "android-vault" | "memory" | "none";
  updatedAt?: number;
}

export interface LocalProviderDiscovery {
  kind: "ollama" | "lmstudio" | string;
  name: string;
  baseUrl: string;
  online: boolean;
  version?: string | null;
  models: FetchedModelInfo[];
  error?: string | null;
}

export interface CliProviderStatus {
  kind: "claude" | "codex" | "gemini" | string;
  protocol: "cli_claude" | "cli_codex" | "cli_gemini" | string;
  name: string;
  installed: boolean;
  binaryPath?: string | null;
  version?: string | null;
  loggedIn: boolean;
  authMethod?: "oauth" | "api_key" | "cli_session" | string | null;
  accountHint?: string | null;
  defaultModels: string[];
  installCommand: string;
  loginCommand: string;
  note?: string | null;
}

export interface CliLoginLaunchResult {
  ok: boolean;
  launched: boolean;
  command: string;
  message: string;
}

export interface FetchModelsRequest {
  providerId?: string | null;
  protocol: AiProtocol;
  baseUrl: string;
  apiKey?: string | null;
  headers?: Record<string, string> | null;
  proxyUrl?: string | null;
  timeoutSecs?: number | null;
}

export interface FetchedModelInfo {
  id: string;
  name?: string | null;
  ownedBy?: string | null;
  contextWindow?: number | null;
  sizeLabel?: string | null;
}

export interface FetchModelsResult {
  models: FetchedModelInfo[];
  source: string;
}

export interface TestConnectionRequest {
  providerId?: string | null;
  protocol: AiProtocol;
  baseUrl: string;
  modelId: string;
  apiKey?: string | null;
  headers?: Record<string, string> | null;
  proxyUrl?: string | null;
  timeoutSecs?: number | null;
  checkTools?: boolean | null;
}

export interface TestConnectionResult {
  ok: boolean;
  latencyMs: number;
  statusCode?: number | null;
  message: string;
  replyPreview?: string | null;
  supportsTools?: boolean | null;
}

export interface AiSessionRecord {
  id: string;
  title: string;
  providerId?: string | null;
  modelId?: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface AiMessageRecord {
  id: string;
  sessionId: string;
  role: string;
  payloadJson: string;
  createdAt: number;
}

export interface AiStreamEvent {
  type?: string;
  event?: string;
  data?: string;
  chunk?: string;
  delta?: string;
  message?: string;
  error?: string;
  status?: number;
}

export interface NetProxyResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
  finalUrl?: string;
  bodyBase64?: string;
}

export interface OverlayWindowMeta {
  label: string;
  pluginId: string;
  overlayId: string;
  viewId: string;
  title: string;
  alwaysOnTop: boolean;
  clickThrough: boolean;
  params: Record<string, unknown>;
}

export interface OverlayHitRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface OverlayOpenRequest {
  pluginId: string;
  id: string;
  viewId: string;
  title?: string;
  width: number;
  height: number;
  x?: number;
  y?: number;
  alwaysOnTop?: boolean;
  clickThrough?: boolean;
  selectiveClickThrough?: boolean;
  hitRegions?: OverlayHitRegion[];
  skipTaskbar?: boolean;
  focusable?: boolean;
  params?: Record<string, unknown>;
}

export interface OverlayBoundsInput {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}

export interface PluginWindowOpenRequest {
  pluginId: string;
  viewId?: string;
  title?: string;
  icon?: string;
  params?: Record<string, unknown>;
  backgroundColor?: string;
}

export interface PluginWindowMeta {
  label: string;
  pluginId: string;
  viewId: string;
  title: string;
  icon?: string | null;
  alwaysOnTop: boolean;
  params: Record<string, unknown>;
}

export interface SystemInfo {
  appVersion: string;
  platform: Platform;
  arch?: string;
  vaultPath: string;
  dataDir: string;
  pluginsDir: string;
  runtime: "tauri" | "browser";
  defaultDataDir?: string;
  isCustomDataDir?: boolean;
  pendingDataDir?: string | null;
}

export interface DataDirChangeResult {
  ok: boolean;
  targetDir: string;
  migrated: boolean;
  requiresRestart: boolean;
  message: string;
}

export type SyncProviderKind = "none" | "webdav" | "s3" | "local_folder";

export interface WebDavSyncConfig {
  url: string;
  username: string;
  remotePath: string;
  concurrency: number;
}

export interface S3SyncConfig {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  prefix: string;
  forcePathStyle: boolean;
}

export interface LocalFolderSyncConfig {
  path: string;
  exportReadableMarkdown: boolean;
}

export interface SyncScopeConfig {
  workspaceExtensions: boolean;
  workspaceAppearance: boolean;
  workspaceShortcuts: boolean;
  aiProviders: boolean;
  aiSecretsE2ee: boolean;
  enabledPluginDataIds: string[];
  disabledPluginDataIds: string[];
}

export interface SyncPluginStorageStat {
  pluginId: string;
  keyCount: number;
  totalBytes: number;
  syncMode: "fine_grained" | "generic_kv" | "local_only" | string;
  oversizedWarning: boolean;
}

export interface SyncWorkspaceExtensionEntry {
  id: string;
  kind: "plugin" | "skill" | "theme" | string;
  name: string;
  version: string;
  enabled: boolean;
  sourceUrl?: string | null;
  platforms: string[];
  localOnly: boolean;
}

export interface SyncRemotePluginDataSummary {
  pluginId: string;
  keyCount: number;
  totalBytes: number;
  updatedAt: number;
}

export interface SyncReconcileSummary {
  remoteDeviceName?: string | null;
  updatedAt?: number | null;
  missingExtensions: SyncWorkspaceExtensionEntry[];
  remoteOnlyPluginData: SyncRemotePluginDataSummary[];
}

export interface SyncConfigView {
  enabled: boolean;
  provider: SyncProviderKind;
  autoSync: boolean;
  syncOnChange: boolean;
  intervalMins: number;
  e2eeEnabled: boolean;
  hasWebdavPassword: boolean;
  hasS3Secret: boolean;
  hasE2eePassphrase: boolean;
  deviceId: string;
  deviceName: string;
  webdav: WebDavSyncConfig;
  s3: S3SyncConfig;
  localFolder: LocalFolderSyncConfig;
  scope: SyncScopeConfig;
}

export interface SyncConfigInput {
  enabled: boolean;
  provider: SyncProviderKind;
  autoSync: boolean;
  syncOnChange?: boolean;
  intervalMins: number;
  e2eeEnabled: boolean;
  deviceName?: string | null;
  webdav: WebDavSyncConfig;
  s3: S3SyncConfig;
  localFolder: LocalFolderSyncConfig;
  scope?: SyncScopeConfig;
  webdavPassword?: string | null;
  clearWebdavPassword?: boolean;
  s3SecretKey?: string | null;
  clearS3SecretKey?: boolean;
  e2eePassphrase?: string | null;
  clearE2eePassphrase?: boolean;
}

export interface SyncTestResult {
  ok: boolean;
  latencyMs: number;
  message: string;
}

export interface SyncRunResult {
  ok: boolean;
  provider: string;
  uploaded: number;
  downloaded: number;
  deleted: number;
  conflicts: number;
  skipped: number;
  durationMs: number;
  timestamp: number;
  message: string;
  conflictTitles: string[];
  localChanged?: boolean;
  changedPluginIds?: string[];
  profileChanged?: boolean;
  aiProvidersChanged?: boolean;
  reconcile?: SyncReconcileSummary | null;
}

export interface SyncStatusView {
  syncing: boolean;
  lastSyncAt?: number | null;
  lastResult?: SyncRunResult | null;
  history: SyncRunResult[];
}

export interface LocalContextAttachment {
  kind: "local_file" | "local_folder";
  path: string;
  name: string;
  sizeBytes: number;
  sizeLabel: string;
  fileCount?: number | null;
  truncated: boolean;
  content: string;
}

export interface LocalImageFile {
  path: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  dataUrl: string;
}

export interface LocalTextFile {
  path: string;
  name: string;
  extension: string;
  sizeBytes: number;
  content: string;
}

export interface AutostartState {
  supported: boolean;
  enabled: boolean;
  minimized: boolean;
  executablePath: string;
  repaired: boolean;
}

export interface SystemFontInfo {
  family: string;
  isMono: boolean;
  isCjk: boolean;
}

export type CloseBehavior = "exit" | "tray";

export type UpdateChannel = "stable" | "prerelease";
export type UpdateNotifyMode = "modal" | "badge";
export type CompatInstallKind =
  | "windows_win7_portable"
  | "linux_compat_portable";
export type InstallKind =
  | "windows_portable"
  | "windows_installer"
  | "macos_dmg"
  | "linux_app_image"
  | "linux_package"
  | "android_apk"
  | "unknown"
  | CompatInstallKind;

export interface UpdateAssetInfo {
  name: string;
  downloadUrl: string;
  size: number;
  sha256?: string | null;
}

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  tagName: string;
  hasUpdate: boolean;
  prerelease: boolean;
  publishedAt: string;
  releaseNotes: string;
  releaseUrl: string;
  source: string;
  installKind: InstallKind;
  recommendedAsset?: UpdateAssetInfo | null;
  canInAppApply: boolean;
  checkedAt: number;
}

export interface UpdateDownloadProgress {
  downloadId: string;
  phase: "downloading" | "verifying" | "ready" | "error" | "cancelled";
  downloadedBytes: number;
  totalBytes: number;
  speedBps: number;
  message?: string | null;
}

export interface UpdateDownloadResult {
  downloadId: string;
  filePath: string;
  fileName: string;
  bytes: number;
  sha256Actual: string;
  sha256Expected?: string | null;
  sha256Verified: boolean;
  installKind: InstallKind;
}

export interface UpdateApplyResult {
  ok: boolean;
  mode: string;
  shouldExit: boolean;
  message: string;
}

export type FeedbackCategory = "bug" | "feature" | "plugin" | "ai_sync" | "developer";

export interface FeedbackScreenshotInput {
  name: string;
  mimeType: string;
  dataUrl: string;
  sizeBytes: number;
}

export interface FeedbackEnvironmentInput {
  appVersion: string;
  os: string;
  arch: string;
  installKind: string;
  layoutMode: "desktop" | "mobile";
  locale: string;
  theme: string;
  enabledPlugins: string[];
}

export interface DiagnosticLogsBundle {
  lines: string[];
  text: string;
  lineCount: number;
  byteSize: number;
  redactionCount: number;
  logDir: string;
}

export interface SubmitFeedbackRequest {
  gatewayUrl?: string;
  category: FeedbackCategory;
  title: string;
  description: string;
  pluginId?: string;
  sdkRef?: string;
  contact?: string;
  deviceHash: string;
  environment?: FeedbackEnvironmentInput;
  diagnosticLogs?: string;
  screenshots?: FeedbackScreenshotInput[];
}

export interface SubmitFeedbackResult {
  ok: boolean;
  ticketId: string;
  issueNumber?: number | null;
  issueUrl?: string | null;
  githubSynced: boolean;
  createdAt: number;
}

// ============================================================================
// Browser Fallback Storage & State
// ============================================================================

const LS_PREFIX = "uoffice:";
const KV_PREFIX = `${LS_PREFIX}kv:`;
const SEARCH_INDEX_KEY = `${LS_PREFIX}search_index_v1`;
const PROVIDERS_KEY = `${LS_PREFIX}ai_providers_v1`;
const PROVIDER_KEYS_PREFIX = `${LS_PREFIX}ai_key_web_v1:`;
const AI_SESSIONS_KEY = `${LS_PREFIX}ai_sessions_v1`;
const AI_MESSAGES_PREFIX = `${LS_PREFIX}ai_messages_v1:`;
const PLUGIN_STATE_KEY = `${LS_PREFIX}plugin_state_v1`;
const BROWSER_DATA_DIR_KEY = `${LS_PREFIX}browser_data_dir_v1`;
const SYNC_CONFIG_KEY = `${LS_PREFIX}sync_config_v1`;
const SYNC_STATUS_KEY = `${LS_PREFIX}sync_status_v1`;
const CLOSE_BEHAVIOR_KEY = `${LS_PREFIX}close_behavior_v1`;

const DEFAULT_BROWSER_AUTOSTART: AutostartState = {
  supported: false,
  enabled: false,
  minimized: false,
  executablePath: "",
  repaired: false,
};

const BROWSER_FALLBACK_FONTS: SystemFontInfo[] = [
  { family: "PingFang SC", isMono: false, isCjk: true },
  { family: "Microsoft YaHei", isMono: false, isCjk: true },
  { family: "Microsoft YaHei UI", isMono: false, isCjk: true },
  { family: "Noto Sans SC", isMono: false, isCjk: true },
  { family: "Source Han Sans SC", isMono: false, isCjk: true },
  { family: "HarmonyOS Sans SC", isMono: false, isCjk: true },
  { family: "MiSans", isMono: false, isCjk: true },
  { family: "LXGW WenKai", isMono: false, isCjk: true },
  { family: "Noto Serif SC", isMono: false, isCjk: true },
  { family: "SimSun", isMono: false, isCjk: true },
  { family: "KaiTi", isMono: false, isCjk: true },
  { family: "Segoe UI", isMono: false, isCjk: false },
  { family: "Inter", isMono: false, isCjk: false },
  { family: "SF Pro Text", isMono: false, isCjk: false },
  { family: "Roboto", isMono: false, isCjk: false },
  { family: "Arial", isMono: false, isCjk: false },
  { family: "Georgia", isMono: false, isCjk: false },
  { family: "JetBrains Mono", isMono: true, isCjk: false },
  { family: "Cascadia Code", isMono: true, isCjk: false },
  { family: "Cascadia Mono", isMono: true, isCjk: false },
  { family: "Fira Code", isMono: true, isCjk: false },
  { family: "Consolas", isMono: true, isCjk: false },
  { family: "SF Mono", isMono: true, isCjk: false },
  { family: "Menlo", isMono: true, isCjk: false },
  { family: "Monaco", isMono: true, isCjk: false },
  { family: "Source Code Pro", isMono: true, isCjk: false },
  { family: "Courier New", isMono: true, isCjk: false },
  { family: "Sarasa Mono SC", isMono: true, isCjk: true },
];

interface SimulatedDataDirState {
  activeDataDir?: string;
  pendingDataDir?: string | null;
}

function getBrowserDefaultDataDir(platform: Platform): string {
  if ((platform as string) === "linux") {
    return "~/.local/share/com.uoffice.desktop";
  }
  return platform === "macos"
    ? "~/Library/Application Support/universal-office"
    : "%APPDATA%\\universal-office";
}

interface StoredSearchDoc {
  pluginId: string;
  docId: string;
  title: string;
  content: string;
  tags: string[];
  updatedAt: number;
}

interface StoredPluginMeta {
  enabled: boolean;
  sortOrder: number;
}

const memoryFileHandles = new Map<string, { handle: OpenedFileHandle; data: Uint8Array }>();

function safeLsGet<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeLsSet(key: string, value: unknown): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore quota errors in browser fallback
  }
}

function safeLsDel(key: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Ignore
  }
}

function getSearchDocs(): StoredSearchDoc[] {
  return safeLsGet<StoredSearchDoc[]>(SEARCH_INDEX_KEY, []);
}

function saveSearchDocs(docs: StoredSearchDoc[]): void {
  safeLsSet(SEARCH_INDEX_KEY, docs);
}

function getDefaultProviders(): AiProviderView[] {
  return [
    {
      id: "deepseek",
      name: "DeepSeek",
      protocol: "openai_compatible",
      baseUrl: "https://api.deepseek.com/v1",
      models: ["deepseek-chat", "deepseek-reasoner"],
      defaultModel: "deepseek-chat",
      enabled: false,
      mode: "cloud",
      hasApiKey: false,
    },
    {
      id: "openai",
      name: "OpenAI",
      protocol: "openai_compatible",
      baseUrl: "https://api.openai.com/v1",
      models: ["gpt-4.1-mini", "gpt-4.1", "o4-mini", "gpt-4o-mini"],
      defaultModel: "gpt-4.1-mini",
      enabled: false,
      mode: "cloud",
      hasApiKey: false,
    },
    {
      id: "anthropic",
      name: "Anthropic",
      protocol: "anthropic",
      baseUrl: "https://api.anthropic.com/v1",
      models: ["claude-sonnet-4-5", "claude-sonnet-4-20250514", "claude-haiku-4-5"],
      defaultModel: "claude-sonnet-4-5",
      enabled: false,
      mode: "cloud",
      hasApiKey: false,
    },
    {
      id: "google",
      name: "Google Gemini",
      protocol: "google",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
      models: ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.5-flash-lite"],
      defaultModel: "gemini-2.5-flash",
      enabled: false,
      mode: "cloud",
      hasApiKey: false,
    },
    {
      id: "ollama",
      name: "Ollama 本地模型",
      protocol: "openai_compatible",
      baseUrl: "http://localhost:11434/v1",
      models: ["qwen3:14b", "qwen3:8b", "qwen2.5:14b", "llama3.1:8b"],
      defaultModel: "qwen3:14b",
      enabled: false,
      mode: "local",
      hasApiKey: true,
    },
  ];
}

export function getWebFallbackApiKey(providerId: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(`${PROVIDER_KEYS_PREFIX}${providerId}`);
  } catch {
    return null;
  }
}

function setWebFallbackApiKey(providerId: string, apiKey: string): void {
  if (typeof window === "undefined") return;
  try {
    if (apiKey.trim()) {
      window.localStorage.setItem(`${PROVIDER_KEYS_PREFIX}${providerId}`, apiKey.trim());
    }
  } catch {
    // Ignore
  }
}

function deleteWebFallbackApiKey(providerId: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(`${PROVIDER_KEYS_PREFIX}${providerId}`);
  } catch {
    // Ignore
  }
}

function triggerBrowserDownload(defaultName: string, data: Uint8Array): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  const blob = new Blob([copy.buffer], { type: "application/octet-stream" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = defaultName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function openBrowserFilePicker(options: {
  extensions: string[];
  multiple?: boolean;
}): Promise<OpenedFileHandle[]> {
  return new Promise((resolve) => {
    if (typeof document === "undefined") {
      resolve([]);
      return;
    }
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = Boolean(options.multiple);
    if (options.extensions.length > 0) {
      input.accept = options.extensions
        .map((ext) => (ext.startsWith(".") ? ext : `.${ext}`))
        .join(",");
    }
    input.onchange = async () => {
      const files = Array.from(input.files ?? []);
      const handles: OpenedFileHandle[] = [];
      for (const file of files) {
        const buffer = await file.arrayBuffer();
        const ext = file.name.includes(".")
          ? `.${file.name.split(".").pop()?.toLowerCase() ?? ""}`
          : "";
        const handle: OpenedFileHandle = {
          handleId: `web-file-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          name: file.name,
          extension: ext,
        };
        memoryFileHandles.set(handle.handleId, {
          handle,
          data: new Uint8Array(buffer),
        });
        handles.push(handle);
      }
      resolve(handles);
    };
    input.oncancel = () => resolve([]);
    input.click();
  });
}

function isOllamaUrl(baseUrl: string): boolean {
  const lower = baseUrl.trim().toLowerCase();
  return lower.includes(":11434") || lower.includes("ollama");
}

function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  const mb = bytes / (1024 * 1024);
  return `${Math.round(mb)} MB`;
}

function diagnoseBrowserHttpError(status: number, body: string): string {
  const preview = body.trim().slice(0, 220);
  if (status === 401) {
    return `认证失败 (HTTP 401)：API Key 无效、已过期或格式不正确。${preview ? `详情：${preview}` : ""}`;
  }
  if (status === 403) {
    return `权限不足 (HTTP 403)：当前密钥无权访问该模型或接口。${preview ? `详情：${preview}` : ""}`;
  }
  if (status === 404) {
    return `接口或模型不存在 (HTTP 404)：请检查 Base URL（如末尾 /v1）或模型 ID 是否正确。${preview ? `详情：${preview}` : ""}`;
  }
  if (status === 429) {
    return `请求超限或余额不足 (HTTP 429)：触发速率限制或账户配额耗尽。${preview ? `详情：${preview}` : ""}`;
  }
  if (status >= 500) {
    return `上游服务端异常 (HTTP ${status})：模型服务暂时不可用，请稍后重试。${preview ? `详情：${preview}` : ""}`;
  }
  return `请求失败 (HTTP ${status})${preview ? `：${preview}` : ""}`;
}

function diagnoseBrowserNetworkError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (/abort|timeout/i.test(raw)) {
    return "请求超时：请检查网络连接、代理设置或适当调大超时时间。";
  }
  if (/failed to fetch|networkerror|cors|load failed/i.test(raw)) {
    return `网络请求受阻（可能是浏览器预览 CORS 跨域限制或目标服务未启动）：${raw}`;
  }
  return `连接失败：${raw}`;
}

function buildBrowserProtocolHeaders(
  protocol: AiProtocol,
  apiKey: string | null | undefined,
  extraHeaders?: Record<string, string> | null
): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/json",
  };
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      if (k.trim() && v !== undefined && v !== null) {
        headers[k.trim()] = String(v);
      }
    }
  }
  const key = apiKey?.trim();
  if (protocol === "anthropic") {
    headers["anthropic-version"] = headers["anthropic-version"] ?? "2023-06-01";
    headers["anthropic-dangerous-direct-browser-access"] = "true";
    if (key) headers["x-api-key"] = key;
  } else if (protocol === "google") {
    if (key) headers["x-goog-api-key"] = key;
  } else if (key) {
    headers["Authorization"] = `Bearer ${key}`;
  }
  return headers;
}

function dedupeAndSortModels(models: FetchedModelInfo[]): FetchedModelInfo[] {
  const byId = new Map<string, FetchedModelInfo>();
  for (const m of models) {
    const id = m.id.trim();
    if (!id) continue;
    if (!byId.has(id)) {
      byId.set(id, { ...m, id });
    }
  }
  return Array.from(byId.values()).sort((a, b) => a.id.localeCompare(b.id));
}

function withAbortTimeout(timeoutSecs?: number | null): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const ms = Math.max(3, Math.min(timeoutSecs ?? 30, 180)) * 1000;
  const timer = setTimeout(() => controller.abort(), ms);
  return {
    signal: controller.signal,
    cleanup: () => clearTimeout(timer),
  };
}

function extractReplyPreview(protocol: AiProtocol, json: Record<string, any>): string | null {
  if (protocol === "anthropic") {
    const blocks = Array.isArray(json.content) ? json.content : [];
    const text = blocks
      .filter((b: any) => b?.type === "text" && typeof b.text === "string")
      .map((b: any) => b.text)
      .join("")
      .trim();
    return text ? text.slice(0, 120) : null;
  }
  if (protocol === "google") {
    const parts = json.candidates?.[0]?.content?.parts;
    if (Array.isArray(parts)) {
      const text = parts
        .filter((p: any) => typeof p?.text === "string")
        .map((p: any) => p.text)
        .join("")
        .trim();
      return text ? text.slice(0, 120) : null;
    }
    return null;
  }
  const content = json.choices?.[0]?.message?.content;
  if (typeof content === "string" && content.trim()) {
    return content.trim().slice(0, 120);
  }
  return null;
}

async function browserFetchModels(request: FetchModelsRequest): Promise<FetchModelsResult> {
  const storedProviders =
    safeLsGet<AiProviderView[] | null>(PROVIDERS_KEY, null) ?? getDefaultProviders();
  const stored = request.providerId
    ? storedProviders.find((p) => p.id === request.providerId)
    : undefined;
  const apiKey =
    request.apiKey?.trim() ||
    (request.providerId ? getWebFallbackApiKey(request.providerId) : null) ||
    undefined;
  const effectiveHeaders = request.headers ?? stored?.headers ?? null;
  const { signal, cleanup } = withAbortTimeout(request.timeoutSecs ?? stored?.timeoutSecs ?? 30);

  try {
    if (request.protocol.startsWith("cli_")) {
      throw new Error("本机 CLI 订阅模式仅支持在桌面客户端内使用，当前浏览器预览模式不可用");
    }
    if (request.protocol === "openai_compatible") {
      if (isOllamaUrl(request.baseUrl)) {
        try {
          const parsedUrl = new URL(request.baseUrl.replace(/#$/, ""));
          const tagsUrl = `${parsedUrl.origin}/api/tags`;
          const resp = await fetch(tagsUrl, {
            method: "GET",
            headers: buildBrowserProtocolHeaders("openai_compatible", undefined, effectiveHeaders),
            signal,
          });
          if (resp.ok) {
            const data = (await resp.json()) as {
              models?: Array<{ name?: string; model?: string; size?: number }>;
            };
            const ollamaModels: FetchedModelInfo[] = (data.models ?? [])
              .map((m) => ({
                id: String(m.name ?? m.model ?? "").trim(),
                ownedBy: "ollama",
                sizeLabel: typeof m.size === "number" ? formatByteSize(m.size) : null,
              }))
              .filter((m) => Boolean(m.id));
            if (ollamaModels.length > 0) {
              return { models: dedupeAndSortModels(ollamaModels), source: "ollama_tags" };
            }
          }
        } catch {
          // Fall through to standard /models endpoint
        }
      }

      const url = resolveEndpointUrl(request.baseUrl, "/models");
      const resp = await fetch(url, {
        method: "GET",
        headers: buildBrowserProtocolHeaders("openai_compatible", apiKey, effectiveHeaders),
        signal,
      });
      const text = await resp.text().catch(() => "");
      if (!resp.ok) {
        throw new Error(diagnoseBrowserHttpError(resp.status, text));
      }
      const json = JSON.parse(text) as Record<string, any>;
      const list = Array.isArray(json.data)
        ? json.data
        : Array.isArray(json.models)
        ? json.models
        : [];
      const models: FetchedModelInfo[] = list
        .map((item: any) => ({
          id: String(item?.id ?? item?.name ?? "").trim(),
          name: typeof item?.name === "string" ? item.name : null,
          ownedBy: typeof item?.owned_by === "string" ? item.owned_by : null,
          contextWindow:
            typeof item?.context_length === "number"
              ? item.context_length
              : typeof item?.context_window === "number"
              ? item.context_window
              : null,
        }))
        .filter((m: FetchedModelInfo) => Boolean(m.id));
      return { models: dedupeAndSortModels(models), source: "openai_models" };
    }

    if (request.protocol === "google") {
      const base = resolveEndpointUrl(request.baseUrl, "/models");
      const sep = base.includes("?") ? "&" : "?";
      const keyParam = apiKey ? `&key=${encodeURIComponent(apiKey)}` : "";
      const url = `${base}${sep}pageSize=200${keyParam}`;
      const resp = await fetch(url, {
        method: "GET",
        headers: buildBrowserProtocolHeaders("google", undefined, effectiveHeaders),
        signal,
      });
      const text = await resp.text().catch(() => "");
      if (!resp.ok) {
        throw new Error(diagnoseBrowserHttpError(resp.status, text));
      }
      const json = JSON.parse(text) as { models?: Array<Record<string, any>> };
      const models: FetchedModelInfo[] = (json.models ?? [])
        .filter((item) => {
          const methods = item.supportedGenerationMethods;
          if (!Array.isArray(methods)) return true;
          return methods.includes("generateContent") || methods.includes("streamGenerateContent");
        })
        .map((item) => {
          const rawName = String(item.name ?? "").replace(/^models\//, "").trim();
          return {
            id: rawName,
            name: typeof item.displayName === "string" ? item.displayName : null,
            ownedBy: "google",
            contextWindow:
              typeof item.inputTokenLimit === "number" ? item.inputTokenLimit : null,
          };
        })
        .filter((m) => Boolean(m.id));
      return { models: dedupeAndSortModels(models), source: "google_models" };
    }

    // Anthropic
    const url = resolveEndpointUrl(request.baseUrl, "/models");
    const resp = await fetch(url, {
      method: "GET",
      headers: buildBrowserProtocolHeaders("anthropic", apiKey, effectiveHeaders),
      signal,
    });
    const text = await resp.text().catch(() => "");
    if (!resp.ok) {
      throw new Error(diagnoseBrowserHttpError(resp.status, text));
    }
    const json = JSON.parse(text) as { data?: Array<Record<string, any>> };
    const models: FetchedModelInfo[] = (json.data ?? [])
      .map((item) => ({
        id: String(item.id ?? "").trim(),
        name: typeof item.display_name === "string" ? item.display_name : null,
        ownedBy: "anthropic",
      }))
      .filter((m) => Boolean(m.id));
    return { models: dedupeAndSortModels(models), source: "anthropic_models" };
  } catch (err) {
    if (err instanceof Error && /HTTP \d{3}/.test(err.message)) {
      throw err;
    }
    throw new Error(diagnoseBrowserNetworkError(err));
  } finally {
    cleanup();
  }
}

async function browserTestConnection(
  request: TestConnectionRequest
): Promise<TestConnectionResult> {
  const storedProviders =
    safeLsGet<AiProviderView[] | null>(PROVIDERS_KEY, null) ?? getDefaultProviders();
  const stored = request.providerId
    ? storedProviders.find((p) => p.id === request.providerId)
    : undefined;
  const apiKey =
    request.apiKey?.trim() ||
    (request.providerId ? getWebFallbackApiKey(request.providerId) : null) ||
    undefined;
  const effectiveHeaders = request.headers ?? stored?.headers ?? null;
  const modelId = request.modelId.trim();
  const { signal, cleanup } = withAbortTimeout(request.timeoutSecs ?? stored?.timeoutSecs ?? 30);
  const started = performance.now();

  try {
    if (request.protocol.startsWith("cli_")) {
      return {
        ok: false,
        latencyMs: 0,
        statusCode: null,
        message: "本机 CLI 订阅模式仅支持在桌面客户端内使用，当前浏览器预览模式不可用",
        replyPreview: null,
        supportsTools: null,
      };
    }
    const cleanModel = modelId.replace(/^models\//, "");
    const headers: Record<string, string> = {
      ...buildBrowserProtocolHeaders(
        request.protocol,
        request.protocol === "google" ? undefined : apiKey,
        effectiveHeaders
      ),
      "Content-Type": "application/json",
    };

    let url = "";
    let body: Record<string, unknown> = {};
    if (request.protocol === "anthropic") {
      url = resolveEndpointUrl(request.baseUrl, "/messages");
      body = {
        model: modelId,
        max_tokens: 8,
        messages: [{ role: "user", content: "Reply with OK" }],
      };
    } else if (request.protocol === "google") {
      const base = resolveEndpointUrl(
        request.baseUrl,
        `/models/${encodeURIComponent(cleanModel)}:generateContent`
      );
      url = apiKey
        ? `${base}${base.includes("?") ? "&" : "?"}key=${encodeURIComponent(apiKey)}`
        : base;
      body = {
        contents: [{ role: "user", parts: [{ text: "Reply with OK" }] }],
        generationConfig: { maxOutputTokens: 8 },
      };
    } else {
      url = resolveEndpointUrl(request.baseUrl, "/chat/completions");
      body = {
        model: modelId,
        messages: [{ role: "user", content: "Reply with OK" }],
        max_tokens: 8,
        stream: false,
      };
    }

    let resp = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal,
    });
    let respText = await resp.text().catch(() => "");

    if (
      request.protocol === "openai_compatible" &&
      resp.status === 400 &&
      respText.includes("max_completion_tokens")
    ) {
      resp = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model: modelId,
          messages: [{ role: "user", content: "Reply with OK" }],
          max_completion_tokens: 16,
          stream: false,
        }),
        signal,
      });
      respText = await resp.text().catch(() => "");
    }

    const latencyMs = Math.max(1, Math.round(performance.now() - started));
    if (!resp.ok) {
      return {
        ok: false,
        latencyMs,
        statusCode: resp.status,
        message: diagnoseBrowserHttpError(resp.status, respText),
        replyPreview: null,
        supportsTools: null,
      };
    }

    let parsed: Record<string, any> = {};
    try {
      parsed = JSON.parse(respText);
    } catch {
      // Ignore non-JSON body
    }
    const replyPreview = extractReplyPreview(request.protocol, parsed);

    let supportsTools: boolean | null = null;
    if (request.checkTools) {
      try {
        const toolBody =
          request.protocol === "anthropic"
            ? {
                model: modelId,
                max_tokens: 32,
                messages: [{ role: "user", content: "Call ping tool now" }],
                tools: [
                  {
                    name: "ping",
                    description: "Ping connectivity check",
                    input_schema: { type: "object", properties: {} },
                  },
                ],
              }
            : request.protocol === "google"
            ? {
                contents: [{ role: "user", parts: [{ text: "Call ping tool now" }] }],
                tools: [
                  {
                    functionDeclarations: [
                      {
                        name: "ping",
                        description: "Ping connectivity check",
                        parameters: { type: "object", properties: {} },
                      },
                    ],
                  },
                ],
                generationConfig: { maxOutputTokens: 32 },
              }
            : {
                model: modelId,
                messages: [{ role: "user", content: "Call ping tool now" }],
                max_tokens: 32,
                stream: false,
                tools: [
                  {
                    type: "function",
                    function: {
                      name: "ping",
                      description: "Ping connectivity check",
                      parameters: { type: "object", properties: {} },
                    },
                  },
                ],
              };
        const toolResp = await fetch(url, {
          method: "POST",
          headers,
          body: JSON.stringify(toolBody),
          signal,
        });
        supportsTools = toolResp.ok;
      } catch {
        supportsTools = false;
      }
    }

    return {
      ok: true,
      latencyMs,
      statusCode: resp.status,
      message: "连接测试成功，模型响应正常。",
      replyPreview,
      supportsTools,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Math.max(1, Math.round(performance.now() - started)),
      statusCode: null,
      message: diagnoseBrowserNetworkError(err),
      replyPreview: null,
      supportsTools: null,
    };
  } finally {
    cleanup();
  }
}

function getDefaultSyncScope(): SyncScopeConfig {
  return {
    workspaceExtensions: true,
    workspaceAppearance: true,
    workspaceShortcuts: true,
    aiProviders: true,
    aiSecretsE2ee: true,
    enabledPluginDataIds: ["com.uoffice.notes", "com.uoffice.ledger", "com.uoffice.todo"],
    disabledPluginDataIds: [],
  };
}

function getDefaultSyncConfig(): SyncConfigView {
  return {
    enabled: false,
    provider: "none",
    autoSync: false,
    syncOnChange: true,
    intervalMins: 10,
    e2eeEnabled: false,
    hasWebdavPassword: false,
    hasS3Secret: false,
    hasE2eePassphrase: false,
    deviceId: `web-${Math.random().toString(36).slice(2, 10)}`,
    deviceName: "浏览器预览端",
    webdav: {
      url: "",
      username: "",
      remotePath: "/UniversalOffice/",
      concurrency: 2,
    },
    s3: {
      endpoint: "",
      region: "auto",
      bucket: "",
      accessKeyId: "",
      prefix: "universal-office/",
      forcePathStyle: true,
    },
    localFolder: {
      path: "",
      exportReadableMarkdown: true,
    },
    scope: getDefaultSyncScope(),
  };
}

function loadBrowserSyncConfig(): SyncConfigView {
  const defaults = getDefaultSyncConfig();
  const stored = safeLsGet<Partial<SyncConfigView> | null>(SYNC_CONFIG_KEY, null);
  if (!stored) {
    safeLsSet(SYNC_CONFIG_KEY, defaults);
    return defaults;
  }
  const storedScope = stored.scope;
  return {
    ...defaults,
    ...stored,
    deviceId: stored.deviceId?.trim() || defaults.deviceId,
    deviceName: stored.deviceName?.trim() || defaults.deviceName,
    intervalMins:
      typeof stored.intervalMins === "number" && Number.isFinite(stored.intervalMins)
        ? Math.max(1, Math.round(stored.intervalMins))
        : defaults.intervalMins,
    webdav: {
      ...defaults.webdav,
      ...(stored.webdav ?? {}),
    },
    s3: {
      ...defaults.s3,
      ...(stored.s3 ?? {}),
    },
    localFolder: {
      ...defaults.localFolder,
      ...(stored.localFolder ?? {}),
    },
    scope: {
      ...defaults.scope,
      ...(storedScope ?? {}),
      enabledPluginDataIds: Array.isArray(storedScope?.enabledPluginDataIds)
        ? storedScope.enabledPluginDataIds.filter(
            (x): x is string => typeof x === "string" && x.trim().length > 0
          )
        : defaults.scope.enabledPluginDataIds,
      disabledPluginDataIds: Array.isArray(storedScope?.disabledPluginDataIds)
        ? storedScope.disabledPluginDataIds.filter(
            (x): x is string => typeof x === "string" && x.trim().length > 0
          )
        : defaults.scope.disabledPluginDataIds,
    },
  };
}

const SYNCED_HOST_KV_KEYS = new Set([
  "preferences.v1",
  "rail.order.v1",
  "marketplace.sources.v1",
  "marketplace.disabled_skills.v1",
]);

function isLocalTransientKvKey(key: string): boolean {
  return (
    key.includes(".ui.") ||
    key.includes(".snapshots.") ||
    key.includes(".cache.") ||
    key.includes(".tmp.") ||
    key.includes(".legacy_") ||
    key.includes(".sync-conflict-") ||
    key.endsWith(".ui") ||
    key.endsWith(".cache") ||
    key.endsWith(".tmp")
  );
}

function emitHostKvMutated(namespace: string, key: string): void {
  if (namespace === "com.uoffice.host" && !SYNCED_HOST_KV_KEYS.has(key)) {
    return;
  }
  if (isLocalTransientKvKey(key)) {
    return;
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("host:kv-mutated", {
        detail: { namespace, key },
      })
    );
  }
}

function emitHostProfileMutated(
  section: "profile.ai_providers" | "profile.extensions"
): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("host:kv-mutated", {
        detail: { namespace: "com.uoffice.host", key: section },
      })
    );
  }
}

function listBrowserPluginStorageStats(): SyncPluginStorageStat[] {
  if (typeof window === "undefined") return [];
  const buckets = new Map<string, { keyCount: number; totalBytes: number }>();
  try {
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const fullKey = window.localStorage.key(i);
      if (!fullKey || !fullKey.startsWith(KV_PREFIX)) continue;
      const rest = fullKey.slice(KV_PREFIX.length);
      const sepIdx = rest.indexOf(":");
      if (sepIdx <= 0) continue;
      const pluginId = rest.slice(0, sepIdx);
      if (pluginId === "com.uoffice.host") continue;
      const val = window.localStorage.getItem(fullKey) ?? "";
      const bytes = new Blob([val]).size;
      const cur = buckets.get(pluginId) ?? { keyCount: 0, totalBytes: 0 };
      cur.keyCount += 1;
      cur.totalBytes += bytes;
      buckets.set(pluginId, cur);
    }
  } catch {
    // Ignore storage enumeration errors
  }
  return Array.from(buckets.entries()).map(([pluginId, stat]) => ({
    pluginId,
    keyCount: stat.keyCount,
    totalBytes: stat.totalBytes,
    syncMode: pluginId === "com.uoffice.notes" ? "fine_grained" : "generic_kv",
    oversizedWarning: stat.totalBytes > 5 * 1024 * 1024,
  }));
}

function loadBrowserSyncStatus(): SyncStatusView {
  const stored = safeLsGet<Partial<SyncStatusView> | null>(SYNC_STATUS_KEY, null);
  if (!stored) {
    return {
      syncing: false,
      lastSyncAt: null,
      lastResult: null,
      history: [],
    };
  }
  return {
    syncing: false,
    lastSyncAt: stored.lastSyncAt ?? null,
    lastResult: stored.lastResult ?? null,
    history: Array.isArray(stored.history) ? stored.history : [],
  };
}

function formatContextByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(2)} MB`;
}

const IGNORED_FOLDER_SEGMENTS = new Set([
  "node_modules",
  ".git",
  ".svn",
  ".hg",
  "dist",
  "build",
  "target",
  ".next",
  ".turbo",
  "__pycache__",
  ".venv",
]);

const TEXT_FILE_EXTENSIONS = new Set([
  ".md",
  ".markdown",
  ".txt",
  ".json",
  ".yaml",
  ".yml",
  ".toml",
  ".xml",
  ".csv",
  ".tsv",
  ".ini",
  ".cfg",
  ".conf",
  ".env",
  ".log",
  ".html",
  ".htm",
  ".css",
  ".scss",
  ".less",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".ts",
  ".tsx",
  ".rs",
  ".py",
  ".go",
  ".java",
  ".kt",
  ".c",
  ".cpp",
  ".h",
  ".hpp",
  ".cs",
  ".sh",
  ".bash",
  ".zsh",
  ".ps1",
  ".sql",
  ".graphql",
  ".vue",
  ".svelte",
]);

function isLikelyTextFile(file: File): boolean {
  if (file.type && (file.type.startsWith("text/") || /json|xml|javascript|typescript|yaml|toml/.test(file.type))) {
    return true;
  }
  const lower = file.name.toLowerCase();
  const dotIdx = lower.lastIndexOf(".");
  if (dotIdx < 0) {
    return file.size <= 256 * 1024;
  }
  const ext = lower.slice(dotIdx);
  return TEXT_FILE_EXTENSIONS.has(ext);
}

function openBrowserContextFilePicker(maxChars = 24_000): Promise<LocalContextAttachment[]> {
  return new Promise((resolve) => {
    if (typeof document === "undefined") {
      resolve([]);
      return;
    }
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    let settled = false;
    const finish = (items: LocalContextAttachment[]) => {
      if (settled) return;
      settled = true;
      resolve(items);
    };

    input.onchange = async () => {
      const files = Array.from(input.files ?? []);
      const limit = Math.max(500, Math.round(maxChars));
      const results: LocalContextAttachment[] = [];
      for (const file of files) {
        let content = "";
        let truncated = false;
        if (isLikelyTextFile(file)) {
          try {
            const raw = await file.text();
            truncated = raw.length > limit;
            content = truncated ? raw.slice(0, limit) : raw;
          } catch {
            content = `[无法以文本形式读取文件 ${file.name}]`;
          }
        } else {
          content = `[二进制或非纯文本文件：${file.name}（${formatContextByteSize(file.size)}），已跳过正文读取]`;
        }
        results.push({
          kind: "local_file",
          path: file.name,
          name: file.name,
          sizeBytes: file.size,
          sizeLabel: formatContextByteSize(file.size),
          fileCount: null,
          truncated,
          content,
        });
      }
      finish(results);
    };
    input.oncancel = () => finish([]);
    input.click();
  });
}

function openBrowserContextFolderPicker(
  maxFiles = 30,
  maxChars = 24_000
): Promise<LocalContextAttachment | null> {
  return new Promise((resolve) => {
    if (typeof document === "undefined") {
      resolve(null);
      return;
    }
    const input = document.createElement("input") as HTMLInputElement & {
      webkitdirectory?: boolean;
    };
    input.type = "file";
    input.multiple = true;
    input.webkitdirectory = true;
    input.setAttribute("webkitdirectory", "");
    let settled = false;
    const finish = (item: LocalContextAttachment | null) => {
      if (settled) return;
      settled = true;
      resolve(item);
    };

    input.onchange = async () => {
      const allFiles = Array.from(input.files ?? []);
      if (allFiles.length === 0) {
        finish(null);
        return;
      }

      const fileLimit = Math.max(1, Math.round(maxFiles));
      const charLimit = Math.max(1000, Math.round(maxChars));

      const filtered = allFiles
        .filter((f) => {
          const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
          const segments = rel.split(/[\\/]/);
          if (segments.some((seg) => IGNORED_FOLDER_SEGMENTS.has(seg))) return false;
          if (f.name === ".DS_Store" || f.name === "Thumbs.db") return false;
          return true;
        })
        .sort((a, b) => {
          const ra = (a as File & { webkitRelativePath?: string }).webkitRelativePath || a.name;
          const rb = (b as File & { webkitRelativePath?: string }).webkitRelativePath || b.name;
          return ra.localeCompare(rb);
        });

      const firstRel =
        (allFiles[0] as File & { webkitRelativePath?: string }).webkitRelativePath || allFiles[0].name;
      const folderName = firstRel.split(/[\\/]/)[0] || "已选文件夹";
      const totalBytes = filtered.reduce((acc, f) => acc + f.size, 0);
      const selected = filtered.slice(0, fileLimit);
      let truncated = filtered.length > selected.length;

      const treeLines = selected.map((f) => {
        const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
        return `- ${rel} (${formatContextByteSize(f.size)})`;
      });

      const sections: string[] = [
        `# 目录结构：${folderName}`,
        `共扫描 ${filtered.length} 个文件（展示前 ${selected.length} 个）：`,
        ...treeLines,
        "",
        "## 文本文件摘录",
      ];

      let usedChars = sections.join("\n").length;
      const perFileBudget = Math.max(400, Math.floor(charLimit / Math.max(1, Math.min(selected.length, 10))));

      for (const file of selected) {
        if (usedChars >= charLimit) {
          truncated = true;
          break;
        }
        if (!isLikelyTextFile(file)) continue;
        const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
        try {
          const raw = await file.text();
          const remaining = charLimit - usedChars;
          const sliceBudget = Math.min(perFileBudget, remaining);
          if (sliceBudget < 80) {
            truncated = true;
            break;
          }
          const excerpt = raw.slice(0, sliceBudget);
          if (raw.length > sliceBudget) {
            truncated = true;
          }
          const block = `\n### ${rel}\n${excerpt}${raw.length > sliceBudget ? "\n...(已截断)" : ""}`;
          sections.push(block);
          usedChars += block.length;
        } catch {
          // Skip unreadable files
        }
      }

      const fullContent = sections.join("\n");
      const finalContent =
        fullContent.length > charLimit ? fullContent.slice(0, charLimit) : fullContent;
      if (fullContent.length > charLimit) {
        truncated = true;
      }

      finish({
        kind: "local_folder",
        path: folderName,
        name: folderName,
        sizeBytes: totalBytes,
        sizeLabel: formatContextByteSize(totalBytes),
        fileCount: filtered.length,
        truncated,
        content: finalContent,
      });
    };
    input.oncancel = () => finish(null);
    input.click();
  });
}

// ============================================================================
// Helper: Safe Tauri invoke with browser fallback
// ============================================================================

async function invokeOrFallback<T>(
  cmd: string,
  args: Record<string, unknown> | undefined,
  fallback: () => T | Promise<T>
): Promise<T> {
  if (!isTauriRuntime()) {
    return await fallback();
  }
  try {
    return await callBackend<T>(cmd, args);
  } catch (err) {
    console.warn(`[tauriBridge] invoke("${cmd}") failed, falling back:`, err);
    return await fallback();
  }
}

// ============================================================================
// Strongly-Typed Tauri Bridge API
// ============================================================================

function uint8ArrayToBase64(bytes: Uint8Array): string {
  const CHUNK_SIZE = 0x8000;
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += CHUNK_SIZE) {
    const slice = bytes.subarray(i, Math.min(i + CHUNK_SIZE, bytes.length));
    chunks.push(String.fromCharCode(...slice));
  }
  return btoa(chunks.join(""));
}

export const tauriBridge = {
  isTauri: isTauriRuntime,

  // --------------------------------------------------------------------------
  // 1. Plugin Management Domain
  // --------------------------------------------------------------------------

  async pluginList(): Promise<PluginRecord[]> {
    return invokeOrFallback<PluginRecord[]>("plugin_list", undefined, () => []);
  },

  async pluginPickUopFile(): Promise<string | null> {
    if (isTauriRuntime()) {
      return callBackend<string | null>("plugin_pick_uop_file");
    }
    const handles = await openBrowserFilePicker({ extensions: [".uop"], multiple: false });
    return handles[0]?.name ?? null;
  },

  async pluginInstallLocal(filePath: string): Promise<PluginInstallPreview> {
    if (!isTauriRuntime()) {
      const filename = filePath.split(/[\\/]/).pop() ?? "custom-plugin.uop";
      const slug = filename.replace(/\.uop$/i, "").replace(/[^a-z0-9-]/gi, "-").toLowerCase();
      return {
        stagingId: `staging-${Date.now()}`,
        sha256: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
        sizeBytes: 128_000,
        manifest: {
          schemaVersion: 1,
          id: `com.uoffice.${slug || "local"}`,
          name: slug ? `本地插件 (${slug})` : "本地导入插件",
          version: "1.0.0",
          minHostVersion: "0.1.0",
          description: `从本地包 ${filename} 解析的 Universal Office 插件包（浏览器预览模拟）。`,
          category: "其他",
          sizeLabel: "125 KB",
          platforms: ["windows", "macos", "android"],
          entry: { module: "ui/index.js" },
          permissions: ["storage:self", "ai:register-tools"],
        },
        sourceLabel: "local-uop",
        warnings: ["当前运行在浏览器预览模式，仅模拟 .uop 清单解析与权限确认流程（真实安装请在客户端执行）。"],
      };
    }
    return callBackend<PluginInstallPreview>("plugin_install_local", { filePath });
  },

  async pluginInstallLocalBytes(
    fileName: string,
    bytes: Uint8Array
  ): Promise<PluginInstallPreview> {
    if (!isTauriRuntime()) {
      return this.pluginInstallLocal(fileName);
    }
    const base64Data = uint8ArrayToBase64(bytes);
    return callBackend<PluginInstallPreview>("plugin_install_local_bytes", {
      fileName,
      base64Data,
    });
  },

  async pluginInstallDirPreview(dirPath: string): Promise<PluginInstallPreview> {
    if (!isTauriRuntime()) {
      throw new Error("浏览器预览模式不支持读取本地插件目录，请在桌面客户端中使用此功能。");
    }
    return callBackend<PluginInstallPreview>("plugin_install_dir_preview", { dirPath });
  },

  async pluginDevMountDir(dirPath: string): Promise<DevMountInfo> {
    if (!isTauriRuntime()) {
      throw new Error("浏览器预览模式不支持挂载本地插件目录，请在桌面客户端中调试。");
    }
    return callBackend<DevMountInfo>("plugin_dev_mount_dir", { dirPath });
  },

  async pluginDevUnmountDir(pluginId: string): Promise<boolean> {
    if (!isTauriRuntime()) return false;
    return callBackend<boolean>("plugin_dev_unmount_dir", { pluginId });
  },

  async pluginDevListMounts(): Promise<DevMountInfo[]> {
    if (!isTauriRuntime()) return [];
    return callBackend<DevMountInfo[]>("plugin_dev_list_mounts");
  },

  async pluginDevRefreshManifest(pluginId: string): Promise<DevMountInfo> {
    if (!isTauriRuntime()) {
      throw new Error("浏览器预览模式不支持刷新本地插件清单。");
    }
    return callBackend<DevMountInfo>("plugin_dev_refresh_manifest", { pluginId });
  },

  async pluginDevSetAutoReload(
    pluginId: string,
    autoReload: boolean
  ): Promise<DevMountInfo> {
    if (!isTauriRuntime()) {
      throw new Error("浏览器预览模式不支持切换本地目录自动热重载。");
    }
    return callBackend<DevMountInfo>("plugin_dev_set_auto_reload", {
      pluginId,
      autoReload,
    });
  },

  async pluginFetchRegistry(url: string): Promise<RegistryFetchResult> {
    if (isTauriRuntime()) {
      return callBackend<RegistryFetchResult>("plugin_fetch_registry", { url });
    }
    const cacheKey = `${LS_PREFIX}registry_cache:${url}`;
    try {
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = (await res.json()) as {
        registryVersion?: number;
        registryName?: string;
        updatedAt?: string;
        plugins?: RemoteRegistryPlugin[];
        yankedPlugins?: Record<string, { reason?: string; updatedAt?: number }>;
      };
      if (!Array.isArray(data.plugins)) {
        throw new Error("市场索引缺少 plugins 数组");
      }
      const result: RegistryFetchResult = {
        registryVersion: data.registryVersion ?? 1,
        registryName: data.registryName ?? "Universal Office Registry",
        updatedAt: data.updatedAt ?? null,
        plugins: data.plugins,
        yankedPlugins: data.yankedPlugins,
        sourceUrl: url,
        fromCache: false,
        fetchedAt: Date.now(),
        error: null,
      };
      safeLsSet(cacheKey, result);
      return result;
    } catch (err) {
      const cached = safeLsGet<RegistryFetchResult | null>(cacheKey, null);
      if (cached) {
        return {
          ...cached,
          fromCache: true,
          error: err instanceof Error ? err.message : String(err),
        };
      }
      throw err;
    }
  },

  async pluginDownloadAndPreview(
    url: string,
    expectedSha256?: string | null,
    sourceLabel?: string | null
  ): Promise<PluginInstallPreview> {
    if (!isTauriRuntime()) {
      throw new Error("浏览器预览模式不支持远程下载安装 .uop 插件包，请在桌面端或 Android 客户端中操作。");
    }
    return callBackend<PluginInstallPreview>("plugin_download_and_preview", {
      url,
      expectedSha256: expectedSha256 ?? null,
      sourceLabel: sourceLabel ?? null,
    });
  },

  async pluginCancelStaging(stagingId: string): Promise<void> {
    if (!isTauriRuntime()) return;
    try {
      await callBackend<void>("plugin_cancel_staging", { stagingId });
    } catch {
      // Ignore cleanup race
    }
  },

  async pluginConfirmInstall(
    stagingId: string,
    grantedPermissions: string[]
  ): Promise<PluginRecord | null> {
    const record = await invokeOrFallback<PluginRecord | null>(
      "plugin_confirm_install",
      { stagingId, grantedPermissions },
      () => null
    );
    emitHostProfileMutated("profile.extensions");
    return record;
  },

  async pluginSetEnabled(pluginId: string, enabled: boolean): Promise<void> {
    await invokeOrFallback<void>("plugin_set_enabled", { pluginId, enabled }, () => {
      const state = safeLsGet<Record<string, StoredPluginMeta>>(PLUGIN_STATE_KEY, {});
      state[pluginId] = {
        enabled,
        sortOrder: state[pluginId]?.sortOrder ?? 100,
      };
      safeLsSet(PLUGIN_STATE_KEY, state);
    });
    emitHostProfileMutated("profile.extensions");
  },

  async pluginUninstall(pluginId: string, purgeData = false): Promise<void> {
    await invokeOrFallback<void>("plugin_uninstall", { pluginId, purgeData }, () => {
      const state = safeLsGet<Record<string, StoredPluginMeta>>(PLUGIN_STATE_KEY, {});
      delete state[pluginId];
      safeLsSet(PLUGIN_STATE_KEY, state);
      if (purgeData && typeof window !== "undefined") {
        const prefix = `${KV_PREFIX}${pluginId}:`;
        const keysToRemove: string[] = [];
        for (let i = 0; i < window.localStorage.length; i += 1) {
          const k = window.localStorage.key(i);
          if (k && k.startsWith(prefix)) keysToRemove.push(k);
        }
        keysToRemove.forEach((k) => window.localStorage.removeItem(k));
      }
    });
    emitHostProfileMutated("profile.extensions");
  },

  async pluginReorder(orderedIds: string[]): Promise<void> {
    await invokeOrFallback<void>("plugin_reorder", { orderedIds }, () => {
      const state = safeLsGet<Record<string, StoredPluginMeta>>(PLUGIN_STATE_KEY, {});
      orderedIds.forEach((id, idx) => {
        state[id] = {
          enabled: state[id]?.enabled ?? true,
          sortOrder: idx,
        };
      });
      safeLsSet(PLUGIN_STATE_KEY, state);
    });
  },

  getBrowserPluginState(): Record<string, StoredPluginMeta> {
    return safeLsGet<Record<string, StoredPluginMeta>>(PLUGIN_STATE_KEY, {});
  },

  async pluginListSkills(): Promise<SkillIndexItem[]> {
    const raw = await invokeOrFallback<
      Array<Partial<SkillIndexItem> & { path?: string }>
    >("plugin_list_skills", undefined, () => []);
    return raw.map((item) => ({
      pluginId: item.pluginId ?? "",
      skillId: item.skillId ?? "",
      name: item.name ?? item.skillId ?? "",
      description: item.description ?? "",
      skillPath: item.skillPath ?? item.path ?? "",
    }));
  },

  async pluginReadSkill(pluginId: string, skillPath: string): Promise<string> {
    return invokeOrFallback<string>("plugin_read_skill", { pluginId, skillPath }, () => "");
  },

  async pluginReadThemePalette(pluginId: string, palettePath: string): Promise<string> {
    return invokeOrFallback<string>(
      "plugin_read_theme_palette",
      { pluginId, palettePath },
      () => ""
    );
  },

  async pluginPickDir(): Promise<string | null> {
    if (!isTauriRuntime()) return null;
    return callBackend<string | null>("plugin_pick_dir");
  },

  async pluginPublishPrepare(
    sourcePath: string,
    isDir: boolean
  ): Promise<PreparedPublishPackage> {
    if (!isTauriRuntime()) {
      throw new Error("请在桌面客户端中使用一键打包与发布功能。");
    }
    return callBackend<PreparedPublishPackage>("plugin_publish_prepare", {
      sourcePath,
      isDir,
    });
  },

  async pluginPublishExportUop(stagingId: string): Promise<string | null> {
    if (!isTauriRuntime()) return null;
    return callBackend<string | null>("plugin_publish_export_uop", { stagingId });
  },

  async pluginPublishGithubTokenStatus(verify = false): Promise<GithubTokenStatus> {
    if (!isTauriRuntime()) {
      return { hasToken: false, login: null, avatarUrl: null };
    }
    return callBackend<GithubTokenStatus>("plugin_publish_github_token_status", { verify });
  },

  async pluginPublishSetGithubToken(token: string): Promise<GithubTokenStatus> {
    if (!isTauriRuntime()) {
      throw new Error("请在桌面客户端中保存 GitHub Token。");
    }
    return callBackend<GithubTokenStatus>("plugin_publish_set_github_token", { token });
  },

  async pluginPublishViaGateway(
    gatewayUrl: string,
    meta: PublishMetadataInput
  ): Promise<PublishSubmitResult> {
    if (!isTauriRuntime()) {
      throw new Error("请在桌面客户端中提交发布。");
    }
    return callBackend<PublishSubmitResult>("plugin_publish_via_gateway", {
      gatewayUrl,
      meta,
    });
  },

  async pluginPublishViaGithub(
    meta: PublishMetadataInput,
    targetRepo?: string
  ): Promise<PublishSubmitResult> {
    if (!isTauriRuntime()) {
      throw new Error("请在桌面客户端中提交发布。");
    }
    return callBackend<PublishSubmitResult>("plugin_publish_via_github", {
      meta,
      targetRepo: targetRepo ?? null,
    });
  },

  async pluginPickSkillMdFile(): Promise<string | null> {
    if (isTauriRuntime()) {
      return callBackend<string | null>("plugin_pick_skill_md_file");
    }
    const handles = await openBrowserFilePicker({ extensions: [".md"], multiple: false });
    return handles[0]?.name ?? null;
  },

  async pluginInstallSkillMd(filePath: string): Promise<PluginInstallPreview> {
    if (!isTauriRuntime()) {
      throw new Error("浏览器预览模式不支持直接导入 SKILL.md 文件，请在客户端中操作。");
    }
    return callBackend<PluginInstallPreview>("plugin_install_skill_md", { filePath });
  },

  async pluginInstallSkillMdBytes(
    fileName: string,
    bytes: Uint8Array
  ): Promise<PluginInstallPreview> {
    if (!isTauriRuntime()) {
      const slug =
        fileName
          .replace(/\.(md|markdown)$/i, "")
          .replace(/[^a-z0-9-]/gi, "-")
          .toLowerCase() || "local-skill";
      return {
        stagingId: `staging-skill-${Date.now()}`,
        sha256: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
        sizeBytes: bytes.byteLength,
        manifest: {
          schemaVersion: 1,
          kind: "skill",
          id: `com.local.skill.${slug}`,
          name: fileName.replace(/\.(md|markdown)$/i, "") || "本地技能",
          version: "1.0.0",
          minHostVersion: "0.1.0",
          description: `从本地文件 ${fileName} 导入的 AI 技能规范（浏览器预览模拟）。`,
          category: "通用效率",
          platforms: ["windows", "macos", "android"],
          permissions: ["ai:register-skills"],
        },
        sourceLabel: "local-skill-md",
        warnings: ["当前运行在浏览器预览模式，仅模拟 SKILL.md 导入预览。"],
      };
    }
    const base64Data = uint8ArrayToBase64(bytes);
    return callBackend<PluginInstallPreview>("plugin_install_skill_md_bytes", {
      fileName,
      base64Data,
    });
  },

  async pluginPublishPrepareSkill(
    draft: SkillDraftInput
  ): Promise<PreparedPublishPackage> {
    if (!isTauriRuntime()) {
      throw new Error("请在桌面客户端中创建并发布 AI Skill 包。");
    }
    return callBackend<PreparedPublishPackage>("plugin_publish_prepare_skill", { draft });
  },

  async pluginPublishPrepareTheme(
    draft: ThemeDraftInput
  ): Promise<PreparedPublishPackage> {
    if (!isTauriRuntime()) {
      throw new Error("请在桌面客户端中创建并发布外观主题包。");
    }
    return callBackend<PreparedPublishPackage>("plugin_publish_prepare_theme", { draft });
  },

  async pluginPublishListManaged(): Promise<ManagedPublishedPlugin[]> {
    if (!isTauriRuntime()) {
      return [];
    }
    return callBackend<ManagedPublishedPlugin[]>("plugin_publish_list_managed");
  },

  async pluginPublishUnpublish(
    gatewayUrl: string,
    pluginId: string,
    reason: string
  ): Promise<UnpublishResult> {
    if (!isTauriRuntime()) {
      throw new Error("请在桌面客户端中执行下架操作。");
    }
    return callBackend<UnpublishResult>("plugin_publish_unpublish", {
      gatewayUrl,
      pluginId,
      reason,
    });
  },

  async pluginPublishFetchStatuses(gatewayUrl: string): Promise<SubmissionStatusItem[]> {
    if (!isTauriRuntime()) {
      return [];
    }
    return callBackend<SubmissionStatusItem[]>("plugin_publish_fetch_statuses", {
      gatewayUrl,
    });
  },

  async pluginPublishWithdraw(
    gatewayUrl: string,
    pluginId: string
  ): Promise<WithdrawSubmissionResult> {
    if (!isTauriRuntime()) {
      throw new Error("此功能仅在桌面客户端可用");
    }
    return callBackend<WithdrawSubmissionResult>("plugin_publish_withdraw", {
      gatewayUrl,
      pluginId,
    });
  },

  async pluginAdminStatus(): Promise<AdminTokenStatus> {
    if (!isTauriRuntime()) {
      return { configured: false };
    }
    return callBackend<AdminTokenStatus>("plugin_admin_status");
  },

  async pluginAdminSetToken(
    gatewayUrl: string,
    token: string
  ): Promise<AdminTokenStatus> {
    if (!isTauriRuntime()) {
      throw new Error("此功能仅在桌面客户端可用");
    }
    return callBackend<AdminTokenStatus>("plugin_admin_set_token", {
      gatewayUrl,
      token,
    });
  },

  async pluginAdminClearToken(): Promise<AdminTokenStatus> {
    if (!isTauriRuntime()) {
      throw new Error("此功能仅在桌面客户端可用");
    }
    return callBackend<AdminTokenStatus>("plugin_admin_clear_token");
  },

  async pluginAdminListQueue(gatewayUrl: string): Promise<AdminModerationQueue> {
    if (!isTauriRuntime()) {
      throw new Error("此功能仅在桌面客户端可用");
    }
    return callBackend<AdminModerationQueue>("plugin_admin_list_queue", {
      gatewayUrl,
    });
  },

  async pluginAdminModerate(
    gatewayUrl: string,
    pluginId: string,
    action: "approve" | "request_changes" | "yank" | "restore" | "delete",
    reason?: string,
    prNumber?: number
  ): Promise<AdminModerateResult> {
    if (!isTauriRuntime()) {
      throw new Error("此功能仅在桌面客户端可用");
    }
    return callBackend<AdminModerateResult>("plugin_admin_moderate", {
      gatewayUrl,
      pluginId,
      action,
      reason: reason ?? null,
      prNumber: prNumber ?? null,
    });
  },

  async pluginMarketApi<T = Record<string, unknown>>(
    gatewayBaseUrl: string,
    path: string,
    method: "GET" | "POST",
    payload?: Record<string, unknown>
  ): Promise<T> {
    if (isTauriRuntime()) {
      return callBackend<T>("plugin_market_api", {
        gatewayBaseUrl,
        path,
        method,
        payload: payload ?? null,
      });
    }
    const base = gatewayBaseUrl.trim().replace(/\/+$/, "");
    const normalizedPath = path.startsWith("/") ? path : `/${path}`;
    const res = await fetch(`${base}${normalizedPath}`, {
      method,
      headers: method === "POST" ? { "Content-Type": "application/json" } : undefined,
      body: method === "POST" ? JSON.stringify(payload ?? {}) : undefined,
      cache: "no-store",
    });
    const text = await res.text();
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
    }
    if (!res.ok) {
      const obj = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
      const msg =
        (typeof obj?.error === "string" && obj.error) ||
        (typeof obj?.message === "string" && obj.message) ||
        `HTTP ${res.status}`;
      throw new Error(msg);
    }
    return (parsed ?? {}) as T;
  },

  // --------------------------------------------------------------------------
  // 2. Storage & Global Search Domain
  // --------------------------------------------------------------------------

  async storageKvGet<T = unknown>(pluginId: string, key: string): Promise<T | null> {
    return invokeOrFallback<T | null>("storage_kv_get", { pluginId, key }, () =>
      safeLsGet<T | null>(`${KV_PREFIX}${pluginId}:${key}`, null)
    );
  },

  async storageKvSet<T = unknown>(pluginId: string, key: string, value: T): Promise<void> {
    await invokeOrFallback<void>("storage_kv_set", { pluginId, key, value }, () => {
      safeLsSet(`${KV_PREFIX}${pluginId}:${key}`, value);
    });
    emitHostKvMutated(pluginId, key);
  },

  async storageKvDel(pluginId: string, key: string): Promise<void> {
    await invokeOrFallback<void>("storage_kv_del", { pluginId, key }, () => {
      safeLsDel(`${KV_PREFIX}${pluginId}:${key}`);
    });
    emitHostKvMutated(pluginId, key);
  },

  async storageSqlMigrate(
    pluginId: string,
    version: number,
    statements: string[]
  ): Promise<void> {
    await invokeOrFallback<void>(
      "storage_sql_migrate",
      { pluginId, version, statements },
      () => undefined
    );
  },

  async storageSqlQuery<T = Record<string, unknown>>(
    pluginId: string,
    sql: string,
    params: unknown[] = []
  ): Promise<T[]> {
    return invokeOrFallback<T[]>("storage_sql_query", { pluginId, sql, params }, () => []);
  },

  async storageSqlExecute(
    pluginId: string,
    sql: string,
    params: unknown[] = []
  ): Promise<{ rowsAffected: number; lastInsertId?: number }> {
    return invokeOrFallback<{ rowsAffected: number; lastInsertId?: number }>(
      "storage_sql_execute",
      { pluginId, sql, params },
      () => ({ rowsAffected: 0 })
    );
  },

  async searchUpsertDoc(doc: {
    pluginId: string;
    docId: string;
    title: string;
    content: string;
    tags?: string[];
    updatedAt?: number;
  }): Promise<void> {
    await invokeOrFallback<void>(
      "search_upsert_doc",
      {
        pluginId: doc.pluginId,
        docId: doc.docId,
        title: doc.title,
        content: doc.content,
        tags: doc.tags ?? [],
      },
      () => {
        const docs = getSearchDocs();
        const next: StoredSearchDoc = {
          pluginId: doc.pluginId,
          docId: doc.docId,
          title: doc.title,
          content: doc.content,
          tags: doc.tags ?? [],
          updatedAt: doc.updatedAt ?? Date.now(),
        };
        const idx = docs.findIndex(
          (d) => d.pluginId === doc.pluginId && d.docId === doc.docId
        );
        if (idx >= 0) {
          docs[idx] = next;
        } else {
          docs.unshift(next);
        }
        saveSearchDocs(docs);
      }
    );
  },

  async searchRemoveDoc(pluginId: string, docId: string): Promise<void> {
    await invokeOrFallback<void>("search_remove_doc", { pluginId, docId }, () => {
      const docs = getSearchDocs().filter(
        (d) => !(d.pluginId === pluginId && d.docId === docId)
      );
      saveSearchDocs(docs);
    });
  },

  async searchQuery(
    query: string,
    pluginIds?: string[],
    limit = 20
  ): Promise<SearchHit[]> {
    return invokeOrFallback<SearchHit[]>(
      "search_query",
      { query, pluginIds, limit },
      () => {
        const q = query.trim().toLowerCase();
        const docs = getSearchDocs().filter((d) =>
          pluginIds && pluginIds.length > 0 ? pluginIds.includes(d.pluginId) : true
        );
        if (!q) {
          return docs.slice(0, limit).map((d) => ({
            pluginId: d.pluginId,
            docId: d.docId,
            title: d.title,
            snippet: d.content.slice(0, 120),
            tags: d.tags,
            updatedAt: d.updatedAt,
          }));
        }
        const matched: Array<{ doc: StoredSearchDoc; score: number }> = [];
        for (const d of docs) {
          const titleLower = d.title.toLowerCase();
          const contentLower = d.content.toLowerCase();
          const tagsLower = d.tags.join(" ").toLowerCase();
          let score = 0;
          if (titleLower.includes(q)) score += 10;
          if (tagsLower.includes(q)) score += 5;
          if (contentLower.includes(q)) score += 3;
          if (score > 0) {
            matched.push({ doc: d, score });
          }
        }
        matched.sort((a, b) => b.score - a.score || b.doc.updatedAt - a.doc.updatedAt);
        return matched.slice(0, limit).map(({ doc, score }) => {
          const idx = doc.content.toLowerCase().indexOf(q);
          const start = Math.max(0, idx - 30);
          const snippet =
            idx >= 0
              ? `${start > 0 ? "…" : ""}${doc.content.slice(start, start + 140)}`
              : doc.content.slice(0, 140);
          return {
            pluginId: doc.pluginId,
            docId: doc.docId,
            title: doc.title,
            snippet,
            tags: doc.tags,
            score,
            updatedAt: doc.updatedAt,
          };
        });
      }
    );
  },

  // --------------------------------------------------------------------------
  // 3. AI Provider, Sessions & Streaming Proxy Domain
  // --------------------------------------------------------------------------

  async aiProviderList(): Promise<AiProviderView[]> {
    const fromBackend = await invokeOrFallback<AiProviderView[]>(
      "ai_provider_list",
      undefined,
      () => {
        const saved = safeLsGet<AiProviderView[] | null>(PROVIDERS_KEY, null);
        const list = saved && saved.length > 0 ? saved : getDefaultProviders();
        return list.map((p) => {
          const isCli = p.mode === "cli" || p.protocol.startsWith("cli_");
          const isLocal =
            !isCli &&
            (p.mode === "local" ||
              p.id === "ollama" ||
              p.baseUrl.includes("localhost") ||
              p.baseUrl.includes("127.0.0.1"));
          const noKeyRequired = isLocal || isCli;
          const hasStoredWebKey = Boolean(getWebFallbackApiKey(p.id));
          return {
            ...p,
            mode: p.mode ?? (isCli ? "cli" : isLocal ? "local" : "cloud"),
            hasApiKey: noKeyRequired ? true : Boolean(hasStoredWebKey || p.hasApiKey),
            keyStorage: noKeyRequired ? "none" : hasStoredWebKey ? "memory" : "none",
          };
        });
      }
    );
    if (isTauriRuntime() && fromBackend.length === 0) {
      return getDefaultProviders();
    }
    return fromBackend.map((p) => ({
      ...p,
      mode:
        p.mode ??
        (p.protocol.startsWith("cli_")
          ? "cli"
          : p.id === "ollama" ||
            p.baseUrl.includes("localhost") ||
            p.baseUrl.includes("127.0.0.1")
          ? "local"
          : "cloud"),
    }));
  },

  async aiProviderSave(
    provider: AiProviderConfig,
    apiKey?: string,
    clearApiKey?: boolean
  ): Promise<void> {
    await invokeOrFallback<void>(
      "ai_provider_save",
      {
        provider,
        apiKey: apiKey?.trim() ? apiKey.trim() : undefined,
        clearApiKey: clearApiKey ? true : undefined,
      },
      () => {
        const list =
          safeLsGet<AiProviderView[] | null>(PROVIDERS_KEY, null) ?? getDefaultProviders();
        if (clearApiKey) {
          deleteWebFallbackApiKey(provider.id);
        } else if (apiKey && apiKey.trim()) {
          setWebFallbackApiKey(provider.id, apiKey);
        }
        const existingIdx = list.findIndex((p) => p.id === provider.id);
        const existing = existingIdx >= 0 ? list[existingIdx] : undefined;
        const isCli = provider.mode === "cli" || provider.protocol.startsWith("cli_");
        const isLocal =
          !isCli &&
          (provider.mode === "local" ||
            provider.id === "ollama" ||
            provider.baseUrl.includes("localhost") ||
            provider.baseUrl.includes("127.0.0.1"));
        const noKeyRequired = isLocal || isCli;
        const hasKeyNow = clearApiKey
          ? noKeyRequired
          : noKeyRequired ||
            Boolean(apiKey?.trim()) ||
            Boolean(getWebFallbackApiKey(provider.id)) ||
            Boolean(existing?.hasApiKey);
        const nextView: AiProviderView = {
          ...provider,
          mode: provider.mode ?? (isCli ? "cli" : isLocal ? "local" : "cloud"),
          hasApiKey: hasKeyNow,
          keyStorage: noKeyRequired ? "none" : hasKeyNow ? "memory" : "none",
          updatedAt: Date.now(),
        };
        if (existingIdx >= 0) {
          list[existingIdx] = nextView;
        } else {
          list.push(nextView);
        }
        safeLsSet(PROVIDERS_KEY, list);
      }
    );
    emitHostProfileMutated("profile.ai_providers");
  },

  async aiProviderDelete(providerId: string): Promise<void> {
    await invokeOrFallback<void>("ai_provider_delete", { providerId }, () => {
      const list = (
        safeLsGet<AiProviderView[] | null>(PROVIDERS_KEY, null) ?? getDefaultProviders()
      ).filter((p) => p.id !== providerId);
      deleteWebFallbackApiKey(providerId);
      safeLsSet(PROVIDERS_KEY, list);
    });
    emitHostProfileMutated("profile.ai_providers");
  },

  async aiProviderFetchModels(request: FetchModelsRequest): Promise<FetchModelsResult> {
    if (isTauriRuntime()) {
      return callBackend<FetchModelsResult>("ai_provider_fetch_models", { request });
    }
    return browserFetchModels(request);
  },

  async aiProviderTestConnection(
    request: TestConnectionRequest
  ): Promise<TestConnectionResult> {
    if (isTauriRuntime()) {
      return callBackend<TestConnectionResult>("ai_provider_test_connection", { request });
    }
    return browserTestConnection(request);
  },

  async aiDiscoverLocalProviders(): Promise<LocalProviderDiscovery[]> {
    return invokeOrFallback<LocalProviderDiscovery[]>(
      "ai_discover_local_providers",
      undefined,
      () => [
        {
          kind: "ollama",
          name: "Ollama 本地模型",
          baseUrl: "http://127.0.0.1:11434/v1",
          online: false,
          version: null,
          models: [],
          error: "浏览器预览模式不支持自动探测本机模型服务，请在桌面端使用",
        },
        {
          kind: "lmstudio",
          name: "LM Studio 本地模型",
          baseUrl: "http://127.0.0.1:1234/v1",
          online: false,
          version: null,
          models: [],
          error: "浏览器预览模式不支持自动探测本机模型服务，请在桌面端使用",
        },
      ]
    );
  },

  async aiDetectCliProviders(): Promise<CliProviderStatus[]> {
    return invokeOrFallback<CliProviderStatus[]>(
      "ai_detect_cli_providers",
      undefined,
      () => [
        {
          kind: "claude",
          protocol: "cli_claude",
          name: "Claude Code",
          installed: false,
          binaryPath: null,
          version: null,
          loggedIn: false,
          authMethod: null,
          accountHint: null,
          defaultModels: ["sonnet", "opus", "haiku"],
          installCommand: "npm install -g @anthropic-ai/claude-code",
          loginCommand: "claude auth login",
          note: "浏览器预览模式不支持检测本机 CLI，请在桌面客户端内使用",
        },
        {
          kind: "codex",
          protocol: "cli_codex",
          name: "OpenAI Codex",
          installed: false,
          binaryPath: null,
          version: null,
          loggedIn: false,
          authMethod: null,
          accountHint: null,
          defaultModels: ["gpt-5.3-codex", "gpt-5.2-codex", "o4-mini"],
          installCommand: "npm install -g @openai/codex",
          loginCommand: "codex login",
          note: "浏览器预览模式不支持检测本机 CLI，请在桌面客户端内使用",
        },
        {
          kind: "gemini",
          protocol: "cli_gemini",
          name: "Gemini CLI",
          installed: false,
          binaryPath: null,
          version: null,
          loggedIn: false,
          authMethod: null,
          accountHint: null,
          defaultModels: ["gemini-2.5-pro", "gemini-2.5-flash"],
          installCommand: "npm install -g @google/gemini-cli",
          loginCommand: "gemini",
          note: "浏览器预览模式不支持检测本机 CLI，请在桌面客户端内使用",
        },
      ]
    );
  },

  async aiCliLaunchLogin(
    cliKind: "claude" | "codex" | "gemini",
    customBinary?: string | null,
    proxyUrl?: string | null,
    headers?: Record<string, string> | null
  ): Promise<CliLoginLaunchResult> {
    const fallbackCmd =
      cliKind === "claude"
        ? "claude auth login"
        : cliKind === "codex"
        ? "codex login"
        : "gemini";
    return invokeOrFallback<CliLoginLaunchResult>(
      "ai_cli_launch_login",
      {
        cliKind,
        customBinary: customBinary?.trim() ? customBinary.trim() : undefined,
        proxyUrl: proxyUrl?.trim() ? proxyUrl.trim() : undefined,
        headers: headers && Object.keys(headers).length > 0 ? headers : undefined,
      },
      () => ({
        ok: false,
        launched: false,
        command: fallbackCmd,
        message: "浏览器预览模式无法拉起本机终端，请在桌面客户端内使用或手动在终端执行该命令",
      })
    );
  },

  async aiSessionList(): Promise<AiSessionRecord[]> {
    return invokeOrFallback<AiSessionRecord[]>("ai_session_list", undefined, () => {
      const sessions = safeLsGet<AiSessionRecord[]>(AI_SESSIONS_KEY, []);
      return [...sessions].sort((a, b) => b.updatedAt - a.updatedAt);
    });
  },

  async aiSessionSave(session: AiSessionRecord): Promise<void> {
    await invokeOrFallback<void>("ai_session_save", { session }, () => {
      const sessions = safeLsGet<AiSessionRecord[]>(AI_SESSIONS_KEY, []);
      const idx = sessions.findIndex((s) => s.id === session.id);
      if (idx >= 0) {
        sessions[idx] = session;
      } else {
        sessions.unshift(session);
      }
      sessions.sort((a, b) => b.updatedAt - a.updatedAt);
      safeLsSet(AI_SESSIONS_KEY, sessions);
    });
  },

  async aiSessionDelete(sessionId: string): Promise<void> {
    await invokeOrFallback<void>("ai_session_delete", { sessionId }, () => {
      const sessions = safeLsGet<AiSessionRecord[]>(AI_SESSIONS_KEY, []).filter(
        (s) => s.id !== sessionId
      );
      safeLsSet(AI_SESSIONS_KEY, sessions);
      safeLsDel(`${AI_MESSAGES_PREFIX}${sessionId}`);
    });
  },

  async aiMessageList(sessionId: string): Promise<AiMessageRecord[]> {
    return invokeOrFallback<AiMessageRecord[]>("ai_message_list", { sessionId }, () => {
      const msgs = safeLsGet<AiMessageRecord[]>(`${AI_MESSAGES_PREFIX}${sessionId}`, []);
      return [...msgs].sort((a, b) => a.createdAt - b.createdAt);
    });
  },

  async aiMessageSave(message: AiMessageRecord): Promise<void> {
    await invokeOrFallback<void>("ai_message_save", { message }, () => {
      const key = `${AI_MESSAGES_PREFIX}${message.sessionId}`;
      const msgs = safeLsGet<AiMessageRecord[]>(key, []);
      const idx = msgs.findIndex((m) => m.id === message.id);
      if (idx >= 0) {
        msgs[idx] = message;
      } else {
        msgs.push(message);
      }
      msgs.sort((a, b) => a.createdAt - b.createdAt);
      safeLsSet(key, msgs);
    });
  },

  async aiStreamRequest(
    args: {
      requestId: string;
      providerId: string;
      endpointPath: string;
      body: Record<string, unknown>;
    },
    onChunk: (event: AiStreamEvent) => void,
    signal?: AbortSignal
  ): Promise<void> {
    if (isCompatShellRuntime()) {
      await compatStreamAi(args, onChunk, signal);
      return;
    }
    if (!isNativeTauriRuntime()) {
      throw new Error("ai_stream_request requires Tauri runtime; use browser fetch transport.");
    }
    const channel = new Channel<AiStreamEvent>();
    channel.onmessage = (msg) => {
      onChunk(msg);
    };
    await tauriInvoke<void>("ai_stream_request", {
      requestId: args.requestId,
      providerId: args.providerId,
      endpointPath: args.endpointPath,
      body: args.body,
      onChunk: channel,
    });
  },

  async aiAbortRequest(requestId: string): Promise<void> {
    if (!isTauriRuntime()) return;
    try {
      await callBackend<void>("ai_abort_request", { requestId });
    } catch {
      // Ignore abort race
    }
  },

  // --------------------------------------------------------------------------
  // 4. File & Proxied Network Domain
  // --------------------------------------------------------------------------

  async filePickAndRegister(
    pluginId: string,
    extensions: string[],
    multiple = false
  ): Promise<OpenedFileHandle[]> {
    // Android WebView uses standard <input type="file"> because rfd desktop dialogs are unsupported on mobile
    if (!isTauriRuntime() || detectIsAndroid()) {
      return openBrowserFilePicker({ extensions, multiple });
    }
    return callBackend<OpenedFileHandle[]>("file_pick_and_register", {
      pluginId,
      extensions,
      multiple,
    });
  },

  async fileReadBinary(pluginId: string, handleId: string): Promise<Uint8Array> {
    if (!isTauriRuntime() || handleId.startsWith("web-file-")) {
      const entry = memoryFileHandles.get(handleId);
      if (!entry) {
        throw new Error(`File handle not found: ${handleId}`);
      }
      return entry.data;
    }
    return callBackend<Uint8Array | number[]>("file_read_binary", {
      pluginId,
      handleId,
    }).then((res) => (res instanceof Uint8Array ? res : new Uint8Array(res)));
  },

  async fileWriteBinary(
    pluginId: string,
    handleId: string,
    data: Uint8Array
  ): Promise<void> {
    await invokeOrFallback<void>(
      "file_write_binary",
      { pluginId, handleId, data: Array.from(data) },
      () => {
        const entry = memoryFileHandles.get(handleId);
        if (entry) {
          entry.data = data;
          triggerBrowserDownload(entry.handle.name, data);
        }
      }
    );
  },

  async fileSaveAs(
    pluginId: string,
    defaultName: string,
    data: Uint8Array
  ): Promise<OpenedFileHandle | null> {
    if (isTauriRuntime() && !detectIsAndroid()) {
      return callBackend<OpenedFileHandle | null>("file_save_as", {
        pluginId,
        defaultName,
        data: Array.from(data),
      });
    }
    triggerBrowserDownload(defaultName, data);
    const ext = defaultName.includes(".")
      ? `.${defaultName.split(".").pop()?.toLowerCase() ?? ""}`
      : "";
    return {
      handleId: `web-saved-${Date.now()}`,
      name: defaultName,
      extension: ext,
    };
  },

  async fileReadImageDataUrl(path: string, maxBytes?: number): Promise<LocalImageFile> {
    if (isTauriRuntime()) {
      return callBackend<LocalImageFile>("file_read_image_data_url", {
        path,
        maxBytes: maxBytes ?? null,
      });
    }
    throw new Error(
      "浏览器预览模式无法直接按本地路径读取图片，请在桌面端拖入图片或通过插入图片按钮选择文件。"
    );
  },

  async fileReadDroppedText(
    path: string,
    extensions?: string[],
    maxBytes?: number
  ): Promise<LocalTextFile> {
    if (isTauriRuntime()) {
      return callBackend<LocalTextFile>("file_read_dropped_text", {
        path,
        extensions: extensions ?? null,
        maxBytes: maxBytes ?? null,
      });
    }
    throw new Error(
      "浏览器预览模式无法直接按本地路径读取文本文件，请通过页面拖拽或导入按钮选择文件。"
    );
  },

  async notesPrepareExternalFile(
    noteId: string,
    title: string,
    content: string,
    isPrivate: boolean
  ): Promise<ExternalNoteFileInfo> {
    if (!isTauriRuntime()) {
      throw new Error("此功能仅在桌面客户端可用");
    }
    return callBackend<ExternalNoteFileInfo>("notes_prepare_external_file", {
      noteId,
      title,
      content,
      isPrivate,
    });
  },

  async notesCheckExternalFile(
    path: string,
    expectedSha256: string
  ): Promise<ExternalNoteCheckResult> {
    if (!isTauriRuntime()) {
      throw new Error("此功能仅在桌面客户端可用");
    }
    return callBackend<ExternalNoteCheckResult>("notes_check_external_file", {
      path,
      expectedSha256,
    });
  },

  async fileRevealInExplorer(path: string): Promise<void> {
    if (!isTauriRuntime()) {
      throw new Error("此功能仅在桌面客户端可用");
    }
    return callBackend<void>("file_reveal_in_explorer", { path });
  },

  async fileOpenDefault(path: string): Promise<void> {
    if (!isTauriRuntime()) {
      throw new Error("此功能仅在桌面客户端可用");
    }
    return callBackend<void>("file_open_default", { path });
  },

  async systemOpenExternalUrl(url: string): Promise<void> {
    const trimmed = url.trim();
    if (!/^https?:\/\//i.test(trimmed)) {
      throw new Error("仅支持打开 http:// 或 https:// 外部链接");
    }
    if (isTauriRuntime()) {
      return callBackend<void>("system_open_external_url", { url: trimmed });
    }
    if (typeof window !== "undefined") {
      window.open(trimmed, "_blank", "noopener,noreferrer");
    }
  },

  async systemSetAndroidBars(backgroundColor: string, isDark: boolean): Promise<void> {
    if (!isNativeTauriRuntime()) return;
    try {
      await callBackend<void>("system_set_android_bars", {
        backgroundColor,
        isDark,
      });
    } catch {
      // Non-fatal on desktop or older native shells
    }
  },

  async netProxyFetch(
    pluginId: string,
    url: string,
    init?: {
      method?: string;
      headers?: Record<string, string>;
      body?: string;
      bodyBase64?: string;
      followRedirects?: boolean;
      timeoutMs?: number;
      returnBytes?: boolean;
    }
  ): Promise<NetProxyResponse> {
    return invokeOrFallback<NetProxyResponse>(
      "net_proxy_fetch",
      {
        pluginId,
        url,
        method: init?.method ?? "GET",
        headers: init?.headers ?? {},
        body: init?.body,
        bodyBase64: init?.bodyBase64,
        followRedirects: init?.followRedirects,
        timeoutMs: init?.timeoutMs,
        returnBytes: init?.returnBytes,
      },
      async () => {
        const target = new URL(url);
        const isLoopback =
          target.hostname === "127.0.0.1" ||
          target.hostname === "localhost" ||
          target.hostname === "[::1]";
        if (target.pathname === "/v1/lan" && isLoopback) {
          throw new Error("Native loopback control required");
        }
        const hasAuthHeader = Object.keys(init?.headers ?? {}).some((k) => {
          const lower = k.toLowerCase();
          return lower === "authorization" || lower === "proxy-authorization";
        });
        let reqBody: BodyInit | undefined = init?.body;
        if (init?.bodyBase64) {
          const bin = atob(init.bodyBase64);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
          reqBody = bytes;
        }
        const resp = await fetch(url, {
          ...(hasAuthHeader || target.pathname === "/v1"
            ? { redirect: "error" as const, credentials: "omit" as const }
            : { redirect: init?.followRedirects ? ("follow" as const) : ("manual" as const) }),
          method: init?.method ?? "GET",
          headers: init?.headers,
          body: reqBody,
        });
        const headers: Record<string, string> = {};
        resp.headers.forEach((v, k) => {
          headers[k] = v;
        });
        const buf = await resp.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let body: string;
        let isValidUtf8 = true;
        try {
          body = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        } catch {
          isValidUtf8 = false;
          body = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
        }
        let bodyBase64: string | undefined;
        if (init?.returnBytes || !isValidUtf8) {
          let bin = "";
          const chunkSize = 0x8000;
          for (let i = 0; i < bytes.length; i += chunkSize) {
            bin += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
          }
          bodyBase64 = btoa(bin);
        }
        return {
          status: resp.status,
          headers,
          body,
          finalUrl: resp.url || url,
          bodyBase64,
        };
      }
    );
  },

  // --------------------------------------------------------------------------
  // 5. System Info & Desktop Window Controls
  // --------------------------------------------------------------------------

  async systemGetInfo(): Promise<SystemInfo> {
    const fallbackPlatform = detectClientPlatform();
    const fallbackDefaultDir = getBrowserDefaultDataDir(fallbackPlatform);
    const fallbackSep =
      fallbackPlatform === "macos" || (fallbackPlatform as string) === "linux"
        ? "/"
        : "\\";
    const simState = safeLsGet<SimulatedDataDirState>(BROWSER_DATA_DIR_KEY, {});
    const simActiveDir = simState.activeDataDir?.trim() || fallbackDefaultDir;
    const simIsCustom = simActiveDir !== fallbackDefaultDir;

    const raw = await invokeOrFallback<
      Partial<SystemInfo> & { appName?: string; arch?: string }
    >("system_get_info", undefined, () => ({
      appVersion: "0.3.7",
      platform: fallbackPlatform,
      vaultPath: `${simActiveDir}${fallbackSep}data`,
      dataDir: simActiveDir,
      pluginsDir: `${simActiveDir}${fallbackSep}plugins`,
      runtime: "browser",
      defaultDataDir: fallbackDefaultDir,
      isCustomDataDir: simIsCustom,
      pendingDataDir: simState.pendingDataDir ?? null,
    }));
    const sep = (raw.dataDir ?? "").includes("\\") ? "\\" : "/";
    const baseDir = raw.dataDir ?? simActiveDir;
    return {
      appVersion: raw.appVersion ?? "0.3.7",
      platform: (raw.platform as Platform) ?? fallbackPlatform,
      arch: typeof raw.arch === "string" && raw.arch.trim() ? raw.arch.trim() : undefined,
      dataDir: baseDir,
      vaultPath: raw.vaultPath ?? `${baseDir}${sep}data`,
      pluginsDir: raw.pluginsDir ?? `${baseDir}${sep}plugins`,
      runtime: isTauriRuntime() ? "tauri" : raw.runtime ?? "browser",
      defaultDataDir: raw.defaultDataDir ?? fallbackDefaultDir,
      isCustomDataDir: Boolean(raw.isCustomDataDir),
      pendingDataDir: raw.pendingDataDir ?? null,
    };
  },

  async systemOpenDataDir(): Promise<void> {
    if (!isTauriRuntime()) {
      return;
    }
    await callBackend<void>("system_open_data_dir");
  },

  async systemPickDirectory(): Promise<string | null> {
    if (!isTauriRuntime()) {
      return null;
    }
    return callBackend<string | null>("system_pick_directory");
  },

  async systemSetDataDir(
    newDir: string,
    migrateData: boolean
  ): Promise<DataDirChangeResult> {
    const trimmed = newDir.trim();
    if (!isTauriRuntime()) {
      const prev = safeLsGet<SimulatedDataDirState>(BROWSER_DATA_DIR_KEY, {});
      safeLsSet(BROWSER_DATA_DIR_KEY, {
        ...prev,
        pendingDataDir: trimmed,
      });
      return {
        ok: true,
        targetDir: trimmed,
        migrated: migrateData,
        requiresRestart: true,
        message: "浏览器预览模式已记录目标路径（桌面端将执行真实数据迁移并重启生效）",
      };
    }
    return callBackend<DataDirChangeResult>("system_set_data_dir", {
      newDir: trimmed,
      migrateData,
    });
  },

  async systemResetDataDir(migrateData: boolean): Promise<DataDirChangeResult> {
    if (!isTauriRuntime()) {
      const defaultDir = getBrowserDefaultDataDir(detectClientPlatform());
      const prev = safeLsGet<SimulatedDataDirState>(BROWSER_DATA_DIR_KEY, {});
      safeLsSet(BROWSER_DATA_DIR_KEY, {
        ...prev,
        pendingDataDir: defaultDir,
      });
      return {
        ok: true,
        targetDir: defaultDir,
        migrated: migrateData,
        requiresRestart: true,
        message: "浏览器预览模式已记录恢复默认目录（桌面端将执行真实数据迁移并重启生效）",
      };
    }
    return callBackend<DataDirChangeResult>("system_reset_data_dir", {
      migrateData,
    });
  },

  async systemRestartApp(): Promise<void> {
    if (!isTauriRuntime()) {
      const defaultDir = getBrowserDefaultDataDir(detectClientPlatform());
      const prev = safeLsGet<SimulatedDataDirState>(BROWSER_DATA_DIR_KEY, {});
      if (prev.pendingDataDir) {
        safeLsSet(BROWSER_DATA_DIR_KEY, {
          activeDataDir:
            prev.pendingDataDir === defaultDir ? undefined : prev.pendingDataDir,
          pendingDataDir: null,
        });
      }
      if (typeof window !== "undefined") {
        window.location.reload();
      }
      return;
    }
    await callBackend<void>("system_restart_app");
    if (isCompatShellRuntime()) {
      shutdownCompatEventStream();
      if (typeof window !== "undefined") {
        try {
          window.close();
        } catch {
          // Browser may block script-initiated window.close(); UI provides fallback hint
        }
      }
    }
  },

  async windowMinimize(): Promise<void> {
    if (!isNativeTauriRuntime()) return;
    try {
      await getCurrentWindow().minimize();
    } catch {
      // Ignore outside Tauri
    }
  },

  async windowToggleMaximize(): Promise<boolean> {
    if (!isNativeTauriRuntime()) return false;
    try {
      return await callBackend<boolean>("system_toggle_maximize");
    } catch {
      try {
        const win = getCurrentWindow();
        await win.toggleMaximize();
        return await win.isMaximized();
      } catch {
        return false;
      }
    }
  },

  async windowIsMaximized(): Promise<boolean> {
    if (!isNativeTauriRuntime()) return false;
    try {
      return await getCurrentWindow().isMaximized();
    } catch {
      return false;
    }
  },

  async windowClose(): Promise<void> {
    if (isNativeTauriRuntime()) {
      try {
        await getCurrentWindow().close();
      } catch {
        // Ignore outside Tauri
      }
      return;
    }
    if (isCompatShellRuntime() && typeof window !== "undefined") {
      try {
        window.close();
      } catch {
        // Ignore if browser blocks window.close()
      }
    }
  },

  async systemGetAutostart(): Promise<AutostartState> {
    return invokeOrFallback<AutostartState>(
      "system_get_autostart",
      undefined,
      () => ({ ...DEFAULT_BROWSER_AUTOSTART })
    );
  },

  async systemSetAutostart(enabled: boolean, minimized: boolean): Promise<AutostartState> {
    if (!isTauriRuntime()) {
      return { ...DEFAULT_BROWSER_AUTOSTART };
    }
    return callBackend<AutostartState>("system_set_autostart", { enabled, minimized });
  },

  async systemListFonts(): Promise<SystemFontInfo[]> {
    return invokeOrFallback<SystemFontInfo[]>(
      "system_list_fonts",
      undefined,
      () => BROWSER_FALLBACK_FONTS.map((f) => ({ ...f }))
    );
  },

  async systemResetWindowState(): Promise<void> {
    if (!isTauriRuntime()) return;
    await callBackend<void>("system_reset_window_state");
  },

  async systemShowMainWindow(): Promise<void> {
    if (!isNativeTauriRuntime()) return;
    try {
      await callBackend<void>("system_show_main_window");
    } catch {
      // Ignore if backend command is unavailable
    }
  },

  async systemFocusMainWindow(): Promise<void> {
    if (!isTauriRuntime()) return;
    try {
      await callBackend<void>("system_focus_main_window");
    } catch {
      // Ignore if backend command is unavailable
    }
  },

  async systemSetCloseBehavior(behavior: CloseBehavior): Promise<void> {
    if (!isTauriRuntime()) {
      if (typeof window !== "undefined") {
        try {
          window.localStorage.setItem(CLOSE_BEHAVIOR_KEY, behavior);
        } catch {
          // Ignore storage quota errors
        }
      }
      return;
    }
    try {
      await callBackend<void>("system_set_close_behavior", { behavior });
    } catch {
      // Ignore if backend command is unavailable
    }
  },

  async systemUpdateTrayLabels(labels: {
    showLabel: string;
    settingsLabel: string;
    quitLabel: string;
  }): Promise<void> {
    if (!isTauriRuntime()) return;
    try {
      await callBackend<void>("system_update_tray_labels", {
        showLabel: labels.showLabel,
        settingsLabel: labels.settingsLabel,
        quitLabel: labels.quitLabel,
      });
    } catch {
      // Ignore if tray is unavailable on current platform
    }
  },

  async windowSetZoom(factor: number): Promise<void> {
    if (detectIsAndroid() || detectIsMobileLayout()) {
      return;
    }
    const safeFactor = Number.isFinite(factor)
      ? Math.max(0.5, Math.min(2.0, factor))
      : 1;
    if (isNativeTauriRuntime()) {
      try {
        const { getCurrentWebview } = await import("@tauri-apps/api/webview");
        await getCurrentWebview().setZoom(safeFactor);
        if (typeof document !== "undefined") {
          const rootStyle = document.documentElement.style as CSSStyleDeclaration & { zoom: string };
          rootStyle.zoom = "";
          rootStyle.width = "";
          rootStyle.height = "";
        }
        return;
      } catch {
        // Fallback to CSS zoom below
      }
    }
    if (typeof document !== "undefined") {
      const rootStyle = document.documentElement.style as CSSStyleDeclaration & { zoom: string };
      if (safeFactor === 1) {
        rootStyle.zoom = "";
        rootStyle.width = "";
        rootStyle.height = "";
      } else {
        rootStyle.zoom = String(safeFactor);
        rootStyle.width = `calc(100vw / ${safeFactor})`;
        rootStyle.height = `calc(100vh / ${safeFactor})`;
      }
    }
  },

  // --------------------------------------------------------------------------
  // 6. Cloud Sync & Local AI Context Domain
  // --------------------------------------------------------------------------

  async syncGetConfig(): Promise<SyncConfigView> {
    return invokeOrFallback<SyncConfigView>("sync_get_config", undefined, () =>
      loadBrowserSyncConfig()
    );
  },

  async syncSaveConfig(config: SyncConfigInput): Promise<SyncConfigView> {
    if (isTauriRuntime()) {
      return callBackend<SyncConfigView>("sync_save_config", { config });
    }
    const prev = loadBrowserSyncConfig();
    const hasWebdavPassword = config.clearWebdavPassword
      ? false
      : Boolean(config.webdavPassword?.trim()) || prev.hasWebdavPassword;
    const hasS3Secret = config.clearS3SecretKey
      ? false
      : Boolean(config.s3SecretKey?.trim()) || prev.hasS3Secret;
    const hasE2eePassphrase = config.clearE2eePassphrase
      ? false
      : Boolean(config.e2eePassphrase?.trim()) || prev.hasE2eePassphrase;

    const next: SyncConfigView = {
      enabled: Boolean(config.enabled),
      provider: config.provider,
      autoSync: Boolean(config.autoSync),
      syncOnChange:
        typeof config.syncOnChange === "boolean"
          ? config.syncOnChange
          : prev.syncOnChange ?? true,
      intervalMins: Math.max(1, Math.round(config.intervalMins || 10)),
      e2eeEnabled: Boolean(config.e2eeEnabled),
      hasWebdavPassword,
      hasS3Secret,
      hasE2eePassphrase,
      deviceId: prev.deviceId,
      deviceName: config.deviceName?.trim() || prev.deviceName,
      webdav: {
        url: config.webdav.url.trim(),
        username: config.webdav.username.trim(),
        remotePath: config.webdav.remotePath.trim() || "/UniversalOffice/",
        concurrency: Math.max(1, Math.min(8, Math.round(config.webdav.concurrency || 2))),
      },
      s3: {
        endpoint: config.s3.endpoint.trim(),
        region: config.s3.region.trim() || "auto",
        bucket: config.s3.bucket.trim(),
        accessKeyId: config.s3.accessKeyId.trim(),
        prefix: config.s3.prefix.trim() || "universal-office/",
        forcePathStyle: Boolean(config.s3.forcePathStyle),
      },
      localFolder: {
        path: config.localFolder.path.trim(),
        exportReadableMarkdown: Boolean(config.localFolder.exportReadableMarkdown),
      },
      scope: config.scope
        ? {
            workspaceExtensions: Boolean(config.scope.workspaceExtensions),
            workspaceAppearance: Boolean(config.scope.workspaceAppearance),
            workspaceShortcuts: Boolean(config.scope.workspaceShortcuts),
            aiProviders: Boolean(config.scope.aiProviders),
            aiSecretsE2ee: Boolean(config.scope.aiSecretsE2ee),
            enabledPluginDataIds: Array.isArray(config.scope.enabledPluginDataIds)
              ? Array.from(
                  new Set(
                    config.scope.enabledPluginDataIds
                      .filter((x): x is string => typeof x === "string")
                      .map((x) => x.trim())
                      .filter(Boolean)
                  )
                )
              : prev.scope.enabledPluginDataIds,
            disabledPluginDataIds: Array.isArray(config.scope.disabledPluginDataIds)
              ? Array.from(
                  new Set(
                    config.scope.disabledPluginDataIds
                      .filter((x): x is string => typeof x === "string")
                      .map((x) => x.trim())
                      .filter(Boolean)
                  )
                )
              : prev.scope.disabledPluginDataIds,
          }
        : prev.scope,
    };
    safeLsSet(SYNC_CONFIG_KEY, next);
    return next;
  },

  async syncTestConnection(config?: SyncConfigInput): Promise<SyncTestResult> {
    if (isTauriRuntime()) {
      return callBackend<SyncTestResult>("sync_test_connection", { config: config ?? null });
    }
    const stored = loadBrowserSyncConfig();
    const provider = config?.provider ?? stored.provider;
    const e2eeEnabled = config?.e2eeEnabled ?? stored.e2eeEnabled;
    const webdav = config?.webdav ?? stored.webdav;
    const s3 = config?.s3 ?? stored.s3;
    const localFolder = config?.localFolder ?? stored.localFolder;

    const hasWebdavPwd = config?.clearWebdavPassword
      ? false
      : Boolean(config?.webdavPassword?.trim()) || stored.hasWebdavPassword;
    const hasS3Sec = config?.clearS3SecretKey
      ? false
      : Boolean(config?.s3SecretKey?.trim()) || stored.hasS3Secret;
    const hasE2eePwd = config?.clearE2eePassphrase
      ? false
      : Boolean(config?.e2eePassphrase?.trim()) || stored.hasE2eePassphrase;

    if (provider === "none") {
      return {
        ok: false,
        latencyMs: 1,
        message: "请先选择同步方式（WebDAV、S3 对象存储或本地同步目录）。",
      };
    }

    if (provider === "webdav") {
      if (!webdav.url.trim()) {
        return { ok: false, latencyMs: 1, message: "请填写 WebDAV 服务器地址（URL）。" };
      }
      try {
        const parsed = new URL(webdav.url.trim());
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
          return { ok: false, latencyMs: 1, message: "WebDAV 地址必须以 http:// 或 https:// 开头。" };
        }
      } catch {
        return { ok: false, latencyMs: 1, message: "WebDAV 服务器地址格式无效。" };
      }
      if (!webdav.username.trim()) {
        return { ok: false, latencyMs: 1, message: "请填写 WebDAV 用户名。" };
      }
      if (!hasWebdavPwd) {
        return { ok: false, latencyMs: 1, message: "请填写 WebDAV 密码或应用专用密码。" };
      }
    } else if (provider === "s3") {
      if (!s3.endpoint.trim()) {
        return { ok: false, latencyMs: 1, message: "请填写 S3 Endpoint 地址。" };
      }
      try {
        new URL(s3.endpoint.trim());
      } catch {
        return { ok: false, latencyMs: 1, message: "S3 Endpoint 地址格式无效。" };
      }
      if (!s3.bucket.trim()) {
        return { ok: false, latencyMs: 1, message: "请填写 S3 Bucket 名称。" };
      }
      if (!s3.accessKeyId.trim() || !hasS3Sec) {
        return { ok: false, latencyMs: 1, message: "请填写完整的 Access Key ID 与 Secret Access Key。" };
      }
    } else if (provider === "local_folder") {
      if (!localFolder.path.trim()) {
        return { ok: false, latencyMs: 1, message: "请先选择或填写本地同步文件夹路径。" };
      }
    }

    if (e2eeEnabled && !hasE2eePwd) {
      return {
        ok: false,
        latencyMs: 1,
        message: "已开启端到端加密（E2EE），请先设置加密口令。",
      };
    }

    return {
      ok: true,
      latencyMs: 12,
      message: "浏览器预览模式：配置格式校验通过（实际网络同步请在桌面端运行）",
    };
  },

  async syncRunNow(): Promise<SyncRunResult> {
    if (isTauriRuntime()) {
      return callBackend<SyncRunResult>("sync_run_now");
    }
    const cfg = loadBrowserSyncConfig();
    const now = Date.now();
    if (!cfg.enabled || cfg.provider === "none") {
      return {
        ok: false,
        provider: cfg.provider,
        uploaded: 0,
        downloaded: 0,
        deleted: 0,
        conflicts: 0,
        skipped: 0,
        durationMs: 4,
        timestamp: now,
        message: "同步未启用或尚未选择同步提供方。",
        conflictTitles: [],
      };
    }

    const result: SyncRunResult = {
      ok: true,
      provider: cfg.provider,
      uploaded: 0,
      downloaded: 0,
      deleted: 0,
      conflicts: 0,
      skipped: 1,
      durationMs: 42,
      timestamp: now,
      message: "浏览器预览模式：已完成模拟同步校验（实际数据同步请在桌面端运行）",
      conflictTitles: [],
    };

    const prevStatus = loadBrowserSyncStatus();
    const nextStatus: SyncStatusView = {
      syncing: false,
      lastSyncAt: now,
      lastResult: result,
      history: [result, ...prevStatus.history].slice(0, 20),
    };
    safeLsSet(SYNC_STATUS_KEY, nextStatus);
    return result;
  },

  async syncGetStatus(): Promise<SyncStatusView> {
    return invokeOrFallback<SyncStatusView>("sync_get_status", undefined, () =>
      loadBrowserSyncStatus()
    );
  },

  async syncListPluginStorageStats(): Promise<SyncPluginStorageStat[]> {
    return invokeOrFallback<SyncPluginStorageStat[]>(
      "sync_list_plugin_storage_stats",
      undefined,
      () => listBrowserPluginStorageStats()
    );
  },

  async syncGetReconcileSummary(): Promise<SyncReconcileSummary> {
    return invokeOrFallback<SyncReconcileSummary>(
      "sync_get_reconcile_summary",
      undefined,
      () => ({
        remoteDeviceName: null,
        updatedAt: null,
        missingExtensions: [],
        remoteOnlyPluginData: [],
      })
    );
  },

  async syncDismissReconcile(): Promise<void> {
    return invokeOrFallback<void>("sync_dismiss_reconcile", undefined, () => undefined);
  },

  async aiPickContextFiles(maxChars?: number): Promise<LocalContextAttachment[]> {
    if (isTauriRuntime()) {
      return callBackend<LocalContextAttachment[]>("ai_pick_context_files", {
        maxChars: maxChars ?? null,
      });
    }
    return openBrowserContextFilePicker(maxChars ?? 24_000);
  },

  async aiPickContextFolder(
    maxFiles?: number,
    maxChars?: number
  ): Promise<LocalContextAttachment | null> {
    if (isTauriRuntime()) {
      return callBackend<LocalContextAttachment | null>("ai_pick_context_folder", {
        maxFiles: maxFiles ?? null,
        maxChars: maxChars ?? null,
      });
    }
    return openBrowserContextFolderPicker(maxFiles ?? 30, maxChars ?? 24_000);
  },

  async aiReadContextPath(
    path: string,
    maxChars?: number
  ): Promise<LocalContextAttachment> {
    if (isTauriRuntime()) {
      return callBackend<LocalContextAttachment>("ai_read_context_path", {
        path,
        maxChars: maxChars ?? null,
      });
    }
    throw new Error(
      "浏览器预览模式无法直接按本地路径读取文件，请通过「挂载本地文件 / 文件夹」重新选择。"
    );
  },

  async overlayOpen(req: OverlayOpenRequest): Promise<string> {
    if (!isNativeTauriRuntime()) {
      throw new Error("当前平台不支持桌面透明置顶浮窗。");
    }
    return callBackend<string>("overlay_open", { req });
  },

  async overlayGetMeta(label: string): Promise<OverlayWindowMeta | null> {
    if (!isNativeTauriRuntime()) return null;
    return callBackend<OverlayWindowMeta | null>("overlay_get_meta", { label });
  },

  async overlayClose(pluginId: string, overlayId: string): Promise<void> {
    if (!isNativeTauriRuntime()) return;
    return callBackend<void>("overlay_close", { pluginId, overlayId });
  },

  async overlayCloseAllForPlugin(pluginId: string): Promise<void> {
    if (!isNativeTauriRuntime()) return;
    return callBackend<void>("overlay_close_all_for_plugin", { pluginId });
  },

  async overlayCloseAll(): Promise<void> {
    if (!isNativeTauriRuntime()) return;
    return callBackend<void>("overlay_close_all");
  },

  async overlayListForPlugin(pluginId: string): Promise<string[]> {
    if (!isNativeTauriRuntime()) return [];
    return callBackend<string[]>("overlay_list_for_plugin", { pluginId });
  },

  async overlaySetClickThrough(
    pluginId: string,
    overlayId: string,
    enabled: boolean
  ): Promise<void> {
    if (!isNativeTauriRuntime()) return;
    return callBackend<void>("overlay_set_click_through", { pluginId, overlayId, enabled });
  },

  async overlaySetHitRegions(
    pluginId: string,
    overlayId: string,
    regions: OverlayHitRegion[] | null
  ): Promise<void> {
    if (!isNativeTauriRuntime()) return;
    return callBackend<void>("overlay_set_hit_regions", { pluginId, overlayId, regions });
  },

  async overlaySetAlwaysOnTop(
    pluginId: string,
    overlayId: string,
    enabled: boolean
  ): Promise<void> {
    if (!isNativeTauriRuntime()) return;
    return callBackend<void>("overlay_set_always_on_top", { pluginId, overlayId, enabled });
  },

  async overlaySetBounds(
    pluginId: string,
    overlayId: string,
    bounds: OverlayBoundsInput
  ): Promise<void> {
    if (!isNativeTauriRuntime()) return;
    return callBackend<void>("overlay_set_bounds", { pluginId, overlayId, bounds });
  },

  async overlayStartDragging(pluginId: string, overlayId: string): Promise<void> {
    if (!isNativeTauriRuntime()) return;
    return callBackend<void>("overlay_start_dragging", { pluginId, overlayId });
  },

  async overlayUpdateParams(
    pluginId: string,
    overlayId: string,
    params: Record<string, unknown>
  ): Promise<void> {
    if (!isNativeTauriRuntime()) return;
    return callBackend<void>("overlay_update_params", { pluginId, overlayId, params });
  },

  async overlayBroadcastEvent(
    event: string,
    payload: unknown,
    sourceWindow: string
  ): Promise<void> {
    if (!isNativeTauriRuntime()) return;
    return callBackend<void>("overlay_broadcast_event", {
      event,
      payload,
      sourceWindow,
    });
  },

  async pluginWindowOpen(
    request: PluginWindowOpenRequest
  ): Promise<PluginWindowMeta> {
    if (!isNativeTauriRuntime()) {
      throw new Error("当前平台不支持独立应用窗口（仅原生桌面端可用）。");
    }
    return callBackend<PluginWindowMeta>("plugin_window_open", { request });
  },

  async pluginWindowGetMeta(label: string): Promise<PluginWindowMeta | null> {
    if (!isNativeTauriRuntime()) return null;
    return callBackend<PluginWindowMeta | null>("plugin_window_get_meta", { label });
  },

  async pluginWindowShow(label: string): Promise<void> {
    if (!isNativeTauriRuntime()) return;
    return callBackend<void>("plugin_window_show", { label });
  },

  async pluginWindowFocus(pluginId: string): Promise<boolean> {
    if (!isNativeTauriRuntime()) return false;
    return callBackend<boolean>("plugin_window_focus", { pluginId });
  },

  async pluginWindowClose(
    pluginId: string,
    dockBack?: boolean
  ): Promise<boolean> {
    if (!isNativeTauriRuntime()) return false;
    return callBackend<boolean>("plugin_window_close", {
      pluginId,
      dockBack: dockBack ?? false,
    });
  },

  async pluginWindowList(): Promise<PluginWindowMeta[]> {
    if (!isNativeTauriRuntime()) return [];
    return callBackend<PluginWindowMeta[]>("plugin_window_list");
  },

  async pluginWindowSetAlwaysOnTop(
    label: string,
    alwaysOnTop: boolean
  ): Promise<boolean> {
    if (!isNativeTauriRuntime()) return false;
    return callBackend<boolean>("plugin_window_set_always_on_top", {
      label,
      alwaysOnTop,
    });
  },

  async pluginWindowToggleMaximize(label: string): Promise<boolean> {
    if (!isNativeTauriRuntime()) return false;
    return callBackend<boolean>("plugin_window_toggle_maximize", { label });
  },

  async pluginWindowBroadcastEvent(
    event: string,
    payload?: unknown,
    sourceWindow?: string,
    pluginId?: string | null
  ): Promise<void> {
    if (!isNativeTauriRuntime()) return;
    return callBackend<void>("plugin_window_broadcast_event", {
      event,
      payload: payload ?? null,
      sourceWindow: sourceWindow ?? "main",
      pluginId: pluginId ?? null,
    });
  },

  // --------------------------------------------------------------------------
  // 7. In-App Updater Domain
  // --------------------------------------------------------------------------

  async updaterGetInstallKind(): Promise<InstallKind> {
    if (!isTauriRuntime()) return "unknown";
    return callBackend<InstallKind>("updater_get_install_kind");
  },

  async updaterCheck(
    channel?: UpdateChannel,
    customMirrorUrl?: string
  ): Promise<UpdateCheckResult> {
    if (isTauriRuntime()) {
      return callBackend<UpdateCheckResult>("updater_check", {
        channel: channel ?? "stable",
        customMirrorUrl: customMirrorUrl ?? null,
      });
    }
    const currentVersion = "0.3.7";
    const now = Date.now();
    const fallbackResult: UpdateCheckResult = {
      currentVersion,
      latestVersion: currentVersion,
      tagName: `v${currentVersion}`,
      hasUpdate: false,
      prerelease: false,
      publishedAt: "",
      releaseNotes: "",
      releaseUrl: "https://github.com/linyanyuan/universal-office/releases",
      source: "browser-fallback",
      installKind: "unknown",
      recommendedAsset: null,
      canInAppApply: false,
      checkedAt: now,
    };
    if (typeof fetch !== "function") {
      return fallbackResult;
    }
    try {
      const apiUrl =
        channel === "prerelease"
          ? "https://api.github.com/repos/linyanyuan/universal-office/releases?per_page=10"
          : "https://api.github.com/repos/linyanyuan/universal-office/releases/latest";
      const resp = await fetch(apiUrl, {
        headers: { Accept: "application/vnd.github+json" },
      });
      if (!resp.ok) {
        return fallbackResult;
      }
      const data: unknown = await resp.json();
      const release = Array.isArray(data)
        ? (data.find(
            (item) =>
              item &&
              typeof item === "object" &&
              !(item as { draft?: boolean }).draft
          ) as Record<string, unknown> | undefined)
        : (data as Record<string, unknown> | null);
      if (!release || typeof release.tag_name !== "string") {
        return fallbackResult;
      }
      const tagName = release.tag_name.trim();
      const latestVersion = tagName.replace(/^v/i, "");
      const parseSemver = (v: string): [number, number, number, string] => {
        const [core, pre = ""] = v.split("-", 2);
        const parts = core.split(".").map((n) => Number.parseInt(n, 10) || 0);
        return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0, pre];
      };
      const isNewer = (latest: string, current: string): boolean => {
        const [lMaj, lMin, lPat, lPre] = parseSemver(latest);
        const [cMaj, cMin, cPat, cPre] = parseSemver(current);
        if (lMaj !== cMaj) return lMaj > cMaj;
        if (lMin !== cMin) return lMin > cMin;
        if (lPat !== cPat) return lPat > cPat;
        if (!lPre && cPre) return true;
        if (lPre && !cPre) return false;
        return lPre > cPre;
      };
      return {
        currentVersion,
        latestVersion,
        tagName,
        hasUpdate: isNewer(latestVersion, currentVersion),
        prerelease: Boolean(release.prerelease),
        publishedAt: typeof release.published_at === "string" ? release.published_at : "",
        releaseNotes: typeof release.body === "string" ? release.body : "",
        releaseUrl:
          typeof release.html_url === "string" && /^https:\/\//i.test(release.html_url)
            ? release.html_url
            : fallbackResult.releaseUrl,
        source: "github-api-browser",
        installKind: "unknown",
        recommendedAsset: null,
        canInAppApply: false,
        checkedAt: Date.now(),
      };
    } catch {
      return fallbackResult;
    }
  },

  async updaterDownload(
    downloadId: string,
    downloadUrl: string,
    fileName: string,
    expectedSha256?: string | null
  ): Promise<UpdateDownloadResult> {
    if (!isTauriRuntime()) {
      throw new Error("浏览器预览模式不支持应用内下载更新，请前往 GitHub 发布页手动下载。");
    }
    return callBackend<UpdateDownloadResult>("updater_download", {
      downloadId,
      downloadUrl,
      fileName,
      expectedSha256: expectedSha256 ?? null,
    });
  },

  async updaterCancelDownload(downloadId: string): Promise<boolean> {
    if (!isTauriRuntime()) return false;
    return callBackend<boolean>("updater_cancel_download", { downloadId });
  },

  async updaterApplyUpdate(
    filePath: string,
    installKind: InstallKind
  ): Promise<UpdateApplyResult> {
    if (!isTauriRuntime()) {
      throw new Error("浏览器预览模式不支持应用内安装更新。");
    }
    return callBackend<UpdateApplyResult>("updater_apply_update", {
      filePath,
      installKind,
    });
  },

  // --------------------------------------------------------------------------
  // 8. Diagnostics & Feedback Submission Domain
  // --------------------------------------------------------------------------

  async systemCollectDiagnosticLogs(maxLines = 200): Promise<DiagnosticLogsBundle> {
    if (isTauriRuntime()) {
      return callBackend<DiagnosticLogsBundle>("system_collect_diagnostic_logs", { maxLines });
    }
    return {
      lines: [],
      text: "",
      lineCount: 0,
      byteSize: 0,
      redactionCount: 0,
      logDir: "browser-preview",
    };
  },

  async systemSubmitFeedback(
    request: SubmitFeedbackRequest
  ): Promise<SubmitFeedbackResult> {
    if (isTauriRuntime()) {
      return callBackend<SubmitFeedbackResult>("system_submit_feedback", { request });
    }
    const baseUrl = (
      request.gatewayUrl || "https://market.universaloffice.cc"
    ).replace(/\/+$/, "");
    const res = await fetch(`${baseUrl}/v1/feedback`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request),
    });
    const text = await res.text();
    let data: Record<string, unknown> | null = null;
    if (text) {
      try {
        data = JSON.parse(text) as Record<string, unknown>;
      } catch {
        data = null;
      }
    }
    if (!res.ok) {
      const errMsg =
        (typeof data?.error === "string" && data.error) ||
        (typeof data?.message === "string" && data.message) ||
        `HTTP ${res.status}`;
      throw new Error(errMsg);
    }
    if (!data || typeof data.ticketId !== "string") {
      throw new Error("Invalid feedback gateway response");
    }
    return {
      ok: Boolean(data.ok ?? true),
      ticketId: data.ticketId,
      issueNumber:
        typeof data.issueNumber === "number" ? data.issueNumber : null,
      issueUrl: typeof data.issueUrl === "string" ? data.issueUrl : null,
      githubSynced: Boolean(data.githubSynced),
      createdAt:
        typeof data.createdAt === "number" ? data.createdAt : Date.now(),
    };
  },

  // --------------------------------------------------------------------------
  // 9. Local Scheduled Notifications Domain (Android Native AlarmManager + Fallback)
  // --------------------------------------------------------------------------

  async notificationGetPermissionStatus(): Promise<NotificationPermissionStatus> {
    if (isTauriRuntime()) {
      try {
        return await callBackend<NotificationPermissionStatus>(
          "notification_get_permission_status"
        );
      } catch {
        // Fallback when backend command is unavailable
      }
    }
    const browserSupported =
      typeof window !== "undefined" && "Notification" in window;
    const browserGranted =
      browserSupported && window.Notification.permission === "granted";
    return {
      supported: browserSupported,
      notificationGranted: browserGranted,
      exactAlarmGranted: false,
      backgroundSupported: false,
    };
  },

  async notificationRequestPermission(): Promise<NotificationPermissionStatus> {
    if (isTauriRuntime()) {
      try {
        return await callBackend<NotificationPermissionStatus>(
          "notification_request_permission"
        );
      } catch {
        // Fall through to browser API fallback
      }
    }
    const browserSupported =
      typeof window !== "undefined" && "Notification" in window;
    if (browserSupported && window.Notification.permission === "default") {
      try {
        await window.Notification.requestPermission();
      } catch {
        // Ignore browser permission rejection
      }
    }
    return {
      supported: browserSupported,
      notificationGranted:
        browserSupported && window.Notification.permission === "granted",
      exactAlarmGranted: false,
      backgroundSupported: false,
    };
  },

  async notificationOpenExactAlarmSettings(): Promise<void> {
    if (!isTauriRuntime()) return;
    await callBackend<void>("notification_open_exact_alarm_settings");
  },

  async notificationSyncBatch(
    pluginId: string,
    reminders: LocalReminderInput[]
  ): Promise<NotificationSyncResult> {
    if (isTauriRuntime()) {
      return callBackend<NotificationSyncResult>("notification_sync_batch", {
        pluginId,
        reminders,
      });
    }
    return {
      scheduled: 0,
      cancelled: 0,
      exactAlarmGranted: false,
    };
  },

  async notificationCancelPlugin(pluginId: string): Promise<void> {
    if (!isTauriRuntime()) return;
    await callBackend<void>("notification_cancel_plugin", { pluginId });
  },

  async notificationConsumeLaunchTarget(): Promise<NotificationLaunchTarget | null> {
    if (!isTauriRuntime()) return null;
    try {
      return await callBackend<NotificationLaunchTarget | null>(
        "notification_consume_launch_target"
      );
    } catch {
      return null;
    }
  },
};
