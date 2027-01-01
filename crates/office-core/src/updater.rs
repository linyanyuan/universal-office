use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering as AtomicOrdering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::io::AsyncWriteExt;
use url::Url;

use crate::error::{AppError, AppResult};
use crate::llm_proxy::{build_http_client_no_redirect, has_active_proxy};
use crate::storage::Storage;
use crate::{canonical_display_path, is_subpath, normalize_for_compare, strip_windows_verbatim};

pub const DEFAULT_MIRROR_URL: &str = "https://market.universaloffice.cc/releases/latest.json";
const GITHUB_RELEASES_LATEST_URL: &str =
    "https://api.github.com/repos/linyanyuan/universal-office/releases/latest";
const GITHUB_RELEASES_LIST_URL: &str =
    "https://api.github.com/repos/linyanyuan/universal-office/releases?per_page=10";
const GITHUB_RELEASE_TAG_BASE_URL: &str =
    "https://github.com/linyanyuan/universal-office/releases/tag";

const UPDATES_SUBDIR: &str = "updates";
const MAX_UPDATE_BYTES: u64 = 256 * 1024 * 1024; // 256 MiB
const MAX_SHA256SUMS_BYTES: usize = 512 * 1024; // 512 KiB
const MAX_METADATA_BYTES: usize = 4 * 1024 * 1024; // 4 MiB
const MAX_UPDATER_REDIRECTS: usize = 10;
const MIRROR_TIMEOUT_SECS: u64 = 6;
const GITHUB_API_TIMEOUT_SECS: u64 = 15;
const DOWNLOAD_TIMEOUT_SECS: u64 = 900;
const PROGRESS_THROTTLE_MS: u64 = 150;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

// -----------------------------------------------------------------------------
// Locked Public Data Contracts
// -----------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum UpdateChannel {
    Stable,
    Prerelease,
}

impl UpdateChannel {
    pub fn parse_opt(raw: Option<&str>) -> AppResult<Self> {
        let Some(value) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
            return Ok(Self::Stable);
        };
        match value.to_ascii_lowercase().as_str() {
            "stable" => Ok(Self::Stable),
            "prerelease" => Ok(Self::Prerelease),
            other => Err(AppError::Validation(format!(
                "无效的更新通道: '{other}'（仅支持 stable / prerelease）"
            ))),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum InstallKind {
    WindowsPortable,
    WindowsWin7Portable,
    WindowsInstaller,
    MacosDmg,
    LinuxAppImage,
    LinuxPackage,
    LinuxCompatPortable,
    AndroidApk,
    Unknown,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateAssetInfo {
    pub name: String,
    pub download_url: String,
    pub size: u64,
    pub sha256: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: String,
    pub tag_name: String,
    pub has_update: bool,
    pub prerelease: bool,
    pub published_at: String,
    pub release_notes: String,
    pub release_url: String,
    pub source: String,
    pub install_kind: InstallKind,
    pub recommended_asset: Option<UpdateAssetInfo>,
    pub can_in_app_apply: bool,
    pub checked_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateDownloadProgress {
    pub download_id: String,
    pub phase: String,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub speed_bps: u64,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateDownloadResult {
    pub download_id: String,
    pub file_path: String,
    pub file_name: String,
    pub bytes: u64,
    pub sha256_actual: String,
    pub sha256_expected: Option<String>,
    pub sha256_verified: bool,
    pub install_kind: InstallKind,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateApplyResult {
    pub ok: bool,
    pub mode: String,
    pub should_exit: bool,
    pub message: String,
}

// -----------------------------------------------------------------------------
// Remote Metadata Deserialization Types
// -----------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct MirrorReleaseManifest {
    #[serde(default)]
    version: String,
    #[serde(default, alias = "tagName", alias = "tag_name")]
    tag: String,
    #[serde(default, alias = "published_at")]
    published_at: String,
    #[serde(default)]
    prerelease: bool,
    #[serde(default, alias = "releaseNotes", alias = "body")]
    notes: String,
    #[serde(default, alias = "htmlUrl", alias = "release_url")]
    release_url: String,
    #[serde(default)]
    assets: Vec<MirrorAssetItem>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct MirrorAssetItem {
    name: String,
    #[serde(alias = "browserDownloadUrl", alias = "download_url", alias = "url")]
    download_url: String,
    #[serde(default)]
    size: u64,
    #[serde(default)]
    sha256: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GithubReleasePayload {
    tag_name: String,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
    #[serde(default)]
    published_at: Option<String>,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    html_url: Option<String>,
    #[serde(default)]
    assets: Vec<GithubReleaseAsset>,
}

#[derive(Debug, Deserialize)]
struct GithubReleaseAsset {
    name: String,
    browser_download_url: String,
    #[serde(default)]
    size: u64,
}

#[derive(Debug, Clone)]
struct ParsedRelease {
    latest_version: String,
    tag_name: String,
    prerelease: bool,
    published_at: String,
    release_notes: String,
    release_url: String,
    source: String,
    assets: Vec<UpdateAssetInfo>,
    sha256sums_url: Option<String>,
}

// -----------------------------------------------------------------------------
// SemVer Parser & Comparator
// -----------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq)]
enum PreIdent {
    Numeric(u64),
    AlphaNum(String),
}

impl Ord for PreIdent {
    fn cmp(&self, other: &Self) -> Ordering {
        match (self, other) {
            (PreIdent::Numeric(a), PreIdent::Numeric(b)) => a.cmp(b),
            (PreIdent::Numeric(_), PreIdent::AlphaNum(_)) => Ordering::Less,
            (PreIdent::AlphaNum(_), PreIdent::Numeric(_)) => Ordering::Greater,
            (PreIdent::AlphaNum(a), PreIdent::AlphaNum(b)) => a.cmp(b),
        }
    }
}

impl PartialOrd for PreIdent {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SemVer {
    pub major: u64,
    pub minor: u64,
    pub patch: u64,
    prerelease: Vec<PreIdent>,
}

impl SemVer {
    pub fn parse(raw: &str) -> Option<Self> {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            return None;
        }
        let no_prefix = trimmed
            .strip_prefix('v')
            .or_else(|| trimmed.strip_prefix('V'))
            .unwrap_or(trimmed);
        // Strip build metadata (+...)
        let without_build = no_prefix.split('+').next().unwrap_or(no_prefix);
        if without_build.is_empty() {
            return None;
        }

        let (core, pre_raw) = match without_build.split_once('-') {
            Some((c, p)) => (c, Some(p)),
            None => (without_build, None),
        };

        let mut parts = core.split('.');
        let major = parts.next()?.parse::<u64>().ok()?;
        let minor = parts.next()?.parse::<u64>().ok()?;
        let patch = match parts.next() {
            Some(p) => p.parse::<u64>().ok()?,
            None => 0,
        };
        if parts.next().is_some() {
            return None;
        }

        let mut prerelease = Vec::new();
        if let Some(pre) = pre_raw {
            if pre.is_empty() {
                return None;
            }
            for seg in pre.split('.') {
                if seg.is_empty() {
                    return None;
                }
                if seg.chars().all(|c| c.is_ascii_digit()) {
                    prerelease.push(PreIdent::Numeric(seg.parse::<u64>().ok()?));
                } else {
                    prerelease.push(PreIdent::AlphaNum(seg.to_string()));
                }
            }
        }

        Some(Self {
            major,
            minor,
            patch,
            prerelease,
        })
    }
}

impl Ord for SemVer {
    fn cmp(&self, other: &Self) -> Ordering {
        (self.major, self.minor, self.patch)
            .cmp(&(other.major, other.minor, other.patch))
            .then_with(|| match (self.prerelease.is_empty(), other.prerelease.is_empty()) {
                (true, true) => Ordering::Equal,
                (true, false) => Ordering::Greater, // release > prerelease
                (false, true) => Ordering::Less,    // prerelease < release
                (false, false) => self.prerelease.cmp(&other.prerelease),
            })
    }
}

impl PartialOrd for SemVer {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

pub fn is_newer_version(current: &str, latest: &str) -> bool {
    match (SemVer::parse(current), SemVer::parse(latest)) {
        (Some(cur), Some(lat)) => lat > cur,
        _ => false,
    }
}

// -----------------------------------------------------------------------------
// Security Helpers: Repo-Scoped URL Allowlist, Filename Sanitization, SHA256SUMS
// -----------------------------------------------------------------------------

fn updater_user_agent() -> String {
    format!("UniversalOffice/{}", env!("CARGO_PKG_VERSION"))
}

pub fn validate_updater_url(
    raw: &str,
    is_redirect_hop: bool,
    is_asset_download: bool,
) -> AppResult<Url> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(AppError::Validation("更新地址不能为空".into()));
    }
    if trimmed.len() > 2048 {
        return Err(AppError::Validation("更新地址长度超出限制".into()));
    }
    if trimmed
        .chars()
        .any(|c| c.is_control() || c.is_ascii_whitespace())
    {
        return Err(AppError::Validation(
            "更新地址包含非法控制字符或空白字符".into(),
        ));
    }

    let parsed = Url::parse(trimmed)
        .map_err(|e| AppError::Validation(format!("更新地址格式无效: {e}")))?;

    if parsed.scheme() != "https" {
        return Err(AppError::PermissionDenied(format!(
            "更新请求仅允许 HTTPS 协议，已拦截: {}",
            parsed.scheme()
        )));
    }

    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err(AppError::PermissionDenied(
            "更新地址不允许包含认证凭据".into(),
        ));
    }

    if let Some(port) = parsed.port() {
        if port != 443 {
            return Err(AppError::PermissionDenied(format!(
                "更新地址不允许使用非标准端口: {port}"
            )));
        }
    }

    let host = parsed
        .host_str()
        .map(|h| h.to_ascii_lowercase())
        .filter(|h| !h.is_empty())
        .ok_or_else(|| AppError::Validation("更新地址缺少有效主机名".into()))?;

    let path = parsed.path();
    let path_lower = path.to_ascii_lowercase();
    if path_lower.contains("%2e%2e")
        || path_lower.contains("%2f")
        || path_lower.contains("%5c")
        || path.contains('\\')
    {
        return Err(AppError::PermissionDenied(
            "更新地址路径包含非法编码穿越序列".into(),
        ));
    }

    let allowed = match host.as_str() {
        "api.github.com" => {
            path_lower.starts_with("/repos/linyanyuan/universal-office/")
                && path.len() > "/repos/linyanyuan/universal-office/".len()
        }
        "github.com" => {
            path_lower.starts_with("/linyanyuan/universal-office/")
                && path.len() > "/linyanyuan/universal-office/".len()
        }
        "raw.githubusercontent.com" => {
            path_lower.starts_with("/linyanyuan/universal-office/")
                && path.len() > "/linyanyuan/universal-office/".len()
        }
        "market.universaloffice.cc" => {
            path_lower.starts_with("/releases/") && path.len() > "/releases/".len()
        }
        "objects.githubusercontent.com" | "release-assets.githubusercontent.com" => {
            is_redirect_hop && is_asset_download && !path.is_empty() && path != "/"
        }
        _ => false,
    };

    if !allowed {
        return Err(AppError::PermissionDenied(format!(
            "更新地址 '{host}{path}' 不在允许的仓库范围白名单中"
        )));
    }

    Ok(parsed)
}

pub(crate) fn validate_redirect_hop(
    prev_url: &Url,
    hop_raw: &str,
    is_asset_download: bool,
) -> AppResult<Url> {
    let validated = validate_updater_url(hop_raw, true, is_asset_download)?;
    let hop_host = validated
        .host_str()
        .map(|h| h.to_ascii_lowercase())
        .unwrap_or_default();
    if matches!(
        hop_host.as_str(),
        "objects.githubusercontent.com" | "release-assets.githubusercontent.com"
    ) {
        let prev_host = prev_url
            .host_str()
            .map(|h| h.to_ascii_lowercase())
            .unwrap_or_default();
        if !matches!(
            prev_host.as_str(),
            "github.com"
                | "api.github.com"
                | "objects.githubusercontent.com"
                | "release-assets.githubusercontent.com"
        ) {
            return Err(AppError::PermissionDenied(format!(
                "禁止从 '{prev_host}' 直接重定向到 GitHub 资产存储域 '{hop_host}'"
            )));
        }
    }
    Ok(validated)
}

pub fn sanitize_update_filename(raw: &str) -> AppResult<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(AppError::Validation("更新包文件名不能为空".into()));
    }

    // Keep only safe ASCII filename chars; map separators/spaces/unsafe chars to '_'.
    let mut cleaned = String::with_capacity(trimmed.len());
    for ch in trimmed.chars() {
        if ch.is_control() {
            continue;
        }
        if ch.is_ascii_alphanumeric() || matches!(ch, '.' | '-' | '_') {
            cleaned.push(ch);
        } else {
            cleaned.push('_');
        }
    }

    // Collapse any traversal sequences ("..")
    while cleaned.contains("..") {
        cleaned = cleaned.replace("..", "_");
    }

    // Strip leading/trailing dots and underscores
    let trimmed_edges = cleaned.trim_matches(|c| c == '.' || c == '_');
    if trimmed_edges.is_empty() {
        return Err(AppError::Validation("无效的更新包文件名".into()));
    }

    let mut out = trimmed_edges.to_string();

    // Limit filename length while preserving extension if present
    const MAX_LEN: usize = 160;
    if out.len() > MAX_LEN {
        if let Some((stem, ext)) = out.rsplit_once('.') {
            if !ext.is_empty() && ext.len() <= 20 && !stem.is_empty() {
                let keep = MAX_LEN - ext.len() - 1;
                out = format!("{}.{}", &stem[..keep.min(stem.len())], ext);
            } else {
                out.truncate(MAX_LEN);
            }
        } else {
            out.truncate(MAX_LEN);
        }
        out = out.trim_matches(|c| c == '.' || c == '_').to_string();
    }

    if out.is_empty() {
        return Err(AppError::Validation("无效的更新包文件名".into()));
    }

    // Guard Windows reserved device names
    let stem_upper = out
        .split('.')
        .next()
        .unwrap_or("")
        .to_ascii_uppercase();
    let is_windows_reserved = matches!(
        stem_upper.as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    );
    if is_windows_reserved {
        out = format!("uoffice_{out}");
    }

    // Final invariant check: must be a single Normal path component
    let mut comps = Path::new(&out).components();
    match (comps.next(), comps.next()) {
        (Some(Component::Normal(_)), None)
            if !out.contains('/') && !out.contains('\\') && !out.contains("..") =>
        {
            Ok(out)
        }
        _ => Err(AppError::PathTraversal(format!(
            "更新包文件名存在路径穿越风险: {raw}"
        ))),
    }
}

pub fn parse_sha256sums(content: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for line in content.trim_start_matches('\u{FEFF}').lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let Some((hash_part, rest)) = trimmed.split_once(char::is_whitespace) else {
            continue;
        };
        let hash = hash_part.trim();
        if hash.len() != 64 || !hash.chars().all(|c| c.is_ascii_hexdigit()) {
            continue;
        }
        let mut filename = rest.trim();
        if let Some(stripped) = filename.strip_prefix('*') {
            filename = stripped.trim();
        }
        if let Some(stripped) = filename.strip_prefix("./") {
            filename = stripped;
        }
        if let Some(base) = filename.rsplit(['/', '\\']).next() {
            filename = base;
        }
        if filename.is_empty() {
            continue;
        }
        map.insert(filename.to_string(), hash.to_ascii_lowercase());
    }
    map
}

fn normalize_sha256_hex(raw: Option<&str>) -> AppResult<Option<String>> {
    let Some(s) = raw.map(str::trim).filter(|v| !v.is_empty()) else {
        return Ok(None);
    };
    if s.len() != 64 || !s.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err(AppError::Validation(
            "SHA-256 校验值格式无效（应为 64 位十六进制字符串）".into(),
        ));
    }
    Ok(Some(s.to_ascii_lowercase()))
}

#[cfg(any(target_os = "windows", test))]
pub(crate) const WINDOWS_PORTABLE_APPLY_SCRIPT: &str = r#"param(
    [Parameter(Mandatory = $true)][int]$TargetPid,
    [Parameter(Mandatory = $true)][string]$CurrentExe,
    [Parameter(Mandatory = $true)][string]$NewExe
)

$ErrorActionPreference = 'Stop'
$backupExe = "$CurrentExe.old"
$stagedExe = "$CurrentExe.new"
$movedToBackup = $false
$appliedNew = $false
$launched = $false
$exitCode = 0

try {
    for ($i = 0; $i -lt 100; $i++) {
        $proc = Get-Process -Id $TargetPid -ErrorAction SilentlyContinue
        if (-not $proc) { break }
        Start-Sleep -Milliseconds 200
    }

    Start-Sleep -Milliseconds 300

    # Stage-copy onto the target volume before touching $CurrentExe.
    if ([System.IO.File]::Exists($stagedExe)) {
        try { [System.IO.File]::Delete($stagedExe) } catch {}
    }
    [System.IO.File]::Copy($NewExe, $stagedExe, $true)

    for ($attempt = 0; $attempt -lt 15; $attempt++) {
        try {
            if ([System.IO.File]::Exists($backupExe)) {
                [System.IO.File]::Delete($backupExe)
            }
            [System.IO.File]::Move($CurrentExe, $backupExe)
            $movedToBackup = $true
            break
        } catch {
            Start-Sleep -Milliseconds 300
        }
    }

    if (-not $movedToBackup) {
        $exitCode = 1
    } else {
        try {
            if ([System.IO.File]::Exists($CurrentExe)) {
                [System.IO.File]::Delete($CurrentExe)
            }
            [System.IO.File]::Move($stagedExe, $CurrentExe)
            $appliedNew = $true
        } catch {
            if ([System.IO.File]::Exists($CurrentExe)) {
                try { [System.IO.File]::Delete($CurrentExe) } catch {}
            }
            if ([System.IO.File]::Exists($backupExe)) {
                try { [System.IO.File]::Move($backupExe, $CurrentExe) } catch {}
            }
            $exitCode = 1
        }

        if ($appliedNew) {
            $workDir = [System.IO.Path]::GetDirectoryName($CurrentExe)
            if ([string]::IsNullOrEmpty($workDir)) {
                Start-Process -FilePath $CurrentExe
            } else {
                Start-Process -FilePath $CurrentExe -WorkingDirectory $workDir
            }
            $launched = $true
        }
    }
} finally {
    if ([System.IO.File]::Exists($stagedExe)) {
        try { [System.IO.File]::Delete($stagedExe) } catch {}
    }
    if ($launched) {
        if ([System.IO.File]::Exists($backupExe)) {
            try { [System.IO.File]::Delete($backupExe) } catch {}
        }
        if ([System.IO.File]::Exists($NewExe)) {
            try { [System.IO.File]::Delete($NewExe) } catch {}
        }
    } elseif ($appliedNew -and -not $launched) {
        if ([System.IO.File]::Exists($backupExe)) {
            try {
                if ([System.IO.File]::Exists($CurrentExe)) {
                    [System.IO.File]::Delete($CurrentExe)
                }
                [System.IO.File]::Move($backupExe, $CurrentExe)
            } catch {}
        }
    }
    $scriptSelf = if ($PSCommandPath) { $PSCommandPath } else { $MyInvocation.MyCommand.Path }
    if (-not [string]::IsNullOrEmpty($scriptSelf) -and [System.IO.File]::Exists($scriptSelf)) {
        try { [System.IO.File]::Delete($scriptSelf) } catch {}
    }
}

if ($exitCode -ne 0) {
    exit $exitCode
}
"#;

#[cfg(any(target_os = "linux", test))]
pub(crate) const LINUX_COMPAT_RESTART_SCRIPT: &str = r#"
i=0
while [ "$i" -lt 50 ] && kill -0 "$1" 2>/dev/null; do
    sleep 0.2 || sleep 1
    i=$((i + 1))
done
sleep 0.4 || sleep 1
if [ -x "$2" ]; then
    if command -v nohup >/dev/null 2>&1; then
        nohup "$2" >/dev/null 2>&1 </dev/null &
    else
        "$2" >/dev/null 2>&1 </dev/null &
    fi
    if [ -n "$3" ] && [ -f "$3" ]; then
        rm -f -- "$3" 2>/dev/null || true
    fi
    if [ -n "$4" ] && [ -f "$4" ]; then
        rm -f -- "$4" 2>/dev/null || true
    fi
fi
"#;

#[cfg(any(target_os = "windows", test))]
pub(crate) fn resolve_windows_system_exe(relative: &str) -> PathBuf {
    let system_root = std::env::var_os("SystemRoot")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .unwrap_or_else(|| PathBuf::from(r"C:\Windows"));
    system_root.join(relative)
}

#[cfg(any(target_os = "windows", test))]
fn validate_windows_arg_path(path: &Path) -> AppResult<()> {
    let s = path.to_string_lossy();
    if s.is_empty() || s.chars().any(|c| c.is_control()) {
        return Err(AppError::Validation("更新路径包含非法控制字符".into()));
    }
    Ok(())
}

// -----------------------------------------------------------------------------
// InstallKind Detection & Asset Matching
// -----------------------------------------------------------------------------

pub(crate) fn parse_compat_shell_kind_override(raw: Option<&str>) -> Option<InstallKind> {
    let val = raw?.trim().to_ascii_lowercase();
    match val.as_str() {
        "win7_portable" | "windows_win7_portable" => Some(InstallKind::WindowsWin7Portable),
        "linux_compat" | "linux_compat_portable" => Some(InstallKind::LinuxCompatPortable),
        _ => None,
    }
}

#[cfg(any(target_os = "windows", test))]
pub(crate) fn classify_windows_install(
    exe_path: &Path,
    program_files: Option<&Path>,
    program_files_x86: Option<&Path>,
    has_uninstall_exe: bool,
    parent_writable: bool,
) -> InstallKind {
    if let Some(file_name) = exe_path.file_name().and_then(|n| n.to_str()) {
        let name_lower = file_name.to_ascii_lowercase();
        if name_lower.contains("win7") || name_lower.contains("compat") {
            return InstallKind::WindowsWin7Portable;
        }
    }
    if has_uninstall_exe {
        return InstallKind::WindowsInstaller;
    }
    let exe_lower = exe_path.to_string_lossy().to_ascii_lowercase();
    for pf in [program_files, program_files_x86].into_iter().flatten() {
        let pf_str = pf.to_string_lossy().to_ascii_lowercase();
        if !pf_str.is_empty() {
            let trimmed_pf = pf_str.trim_end_matches(['\\', '/']);
            if exe_lower == trimmed_pf
                || exe_lower.starts_with(&format!("{trimmed_pf}\\"))
                || exe_lower.starts_with(&format!("{trimmed_pf}/"))
            {
                return InstallKind::WindowsInstaller;
            }
        }
    }
    if !parent_writable {
        return InstallKind::WindowsInstaller;
    }
    InstallKind::WindowsPortable
}

#[cfg(any(target_os = "linux", test))]
pub(crate) fn classify_linux_install(
    exe_path: Option<&Path>,
    has_appimage_env: bool,
) -> InstallKind {
    if has_appimage_env {
        return InstallKind::LinuxAppImage;
    }
    if let Some(file_name) = exe_path
        .and_then(|p| p.file_name())
        .and_then(|n| n.to_str())
    {
        if file_name.to_ascii_lowercase().contains("compat") {
            return InstallKind::LinuxCompatPortable;
        }
    }
    InstallKind::LinuxPackage
}

#[cfg(any(target_os = "windows", target_os = "linux", test))]
fn is_dir_writable(dir: &Path) -> bool {
    let probe = dir.join(format!(".uoffice-update-probe-{}.tmp", std::process::id()));
    match fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&probe)
    {
        Ok(_) => {
            let _ = fs::remove_file(&probe);
            true
        }
        Err(_) => false,
    }
}

fn current_exe_dir_is_writable() -> bool {
    #[cfg(any(target_os = "windows", target_os = "linux"))]
    {
        std::env::current_exe()
            .ok()
            .map(|p| canonical_display_path(&p))
            .and_then(|p| p.parent().map(is_dir_writable))
            .unwrap_or(false)
    }
    #[cfg(not(any(target_os = "windows", target_os = "linux")))]
    {
        true
    }
}

#[cfg(any(target_os = "windows", test))]
fn ensure_windows_portable_dir_writable(current_exe: &Path) -> AppResult<()> {
    let writable = current_exe.parent().map(is_dir_writable).unwrap_or(false);
    if !writable {
        return Err(AppError::PermissionDenied(
            "当前程序所在目录无写入权限，无法应用便携版自更新；请将程序移动到用户可写目录后重试，或手动下载新版替换。".into(),
        ));
    }
    Ok(())
}

pub fn detect_install_kind() -> InstallKind {
    if let Some(override_kind) =
        parse_compat_shell_kind_override(std::env::var("UOFFICE_COMPAT_SHELL_KIND").ok().as_deref())
    {
        return override_kind;
    }

    #[cfg(target_os = "windows")]
    {
        let Ok(exe_raw) = std::env::current_exe() else {
            return InstallKind::Unknown;
        };
        let exe_path = canonical_display_path(&exe_raw);
        let Some(parent) = exe_path.parent() else {
            return InstallKind::Unknown;
        };
        let has_uninstall = parent.join("uninstall.exe").is_file();
        let pf = std::env::var_os("ProgramFiles").map(PathBuf::from);
        let pf86 = std::env::var_os("ProgramFiles(x86)").map(PathBuf::from);
        let writable = if has_uninstall {
            false
        } else {
            is_dir_writable(parent)
        };
        classify_windows_install(
            &exe_path,
            pf.as_deref(),
            pf86.as_deref(),
            has_uninstall,
            writable,
        )
    }

    #[cfg(target_os = "macos")]
    {
        InstallKind::MacosDmg
    }

    #[cfg(target_os = "linux")]
    {
        let has_appimage = std::env::var_os("APPIMAGE")
            .filter(|v| !v.is_empty())
            .is_some();
        let exe_path = std::env::current_exe()
            .ok()
            .map(|p| canonical_display_path(&p));
        classify_linux_install(exe_path.as_deref(), has_appimage)
    }

    #[cfg(target_os = "android")]
    {
        InstallKind::AndroidApk
    }

    #[cfg(not(any(
        target_os = "windows",
        target_os = "macos",
        target_os = "linux",
        target_os = "android"
    )))]
    {
        InstallKind::Unknown
    }
}

fn asset_matches_arch(name_lower: &str, arch: &str) -> bool {
    match arch {
        "x86_64" => {
            (name_lower.contains("x86_64")
                || name_lower.contains("x64")
                || name_lower.contains("amd64"))
                && !name_lower.contains("arm64")
                && !name_lower.contains("aarch64")
                && !name_lower.contains("loongarch64")
                && !name_lower.contains("loong64")
        }
        "aarch64" => name_lower.contains("aarch64") || name_lower.contains("arm64"),
        "loongarch64" => name_lower.contains("loongarch64") || name_lower.contains("loong64"),
        "x86" => {
            (name_lower.contains("x86") || name_lower.contains("i686") || name_lower.contains("ia32"))
                && !name_lower.contains("x86_64")
                && !name_lower.contains("x64")
        }
        "arm" => {
            (name_lower.contains("armeabi") || name_lower.contains("armv7"))
                && !name_lower.contains("arm64")
                && !name_lower.contains("aarch64")
        }
        other => name_lower.contains(&other.to_ascii_lowercase()),
    }
}

fn is_universal_arch_hint(name_lower: &str) -> bool {
    name_lower.contains("-universal")
        || name_lower.contains("_universal")
        || name_lower.contains(".universal")
}

fn asset_has_arch_hint(name_lower: &str) -> bool {
    name_lower.contains("x86_64")
        || name_lower.contains("x64")
        || name_lower.contains("amd64")
        || name_lower.contains("aarch64")
        || name_lower.contains("arm64")
        || name_lower.contains("loongarch64")
        || name_lower.contains("loong64")
        || is_universal_arch_hint(name_lower)
        || name_lower.contains("i686")
}

fn is_linux_compat_binary_name(name_lower: &str) -> bool {
    !name_lower.ends_with(".deb")
        && !name_lower.ends_with(".rpm")
        && !name_lower.ends_with(".appimage")
        && !name_lower.ends_with(".tar.gz")
        && !name_lower.ends_with(".tgz")
        && !name_lower.ends_with(".tar.xz")
        && !name_lower.ends_with(".zip")
        && !name_lower.ends_with(".exe")
        && !name_lower.ends_with(".msi")
        && !name_lower.ends_with(".dmg")
        && !name_lower.ends_with(".apk")
        && name_lower.contains("linux")
        && name_lower.contains("compat")
}

fn is_allowed_linux_compat_binary_filename(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    if lower.is_empty() {
        return false;
    }
    if lower.ends_with(".bin") {
        return true;
    }
    match lower.rsplit_once('.') {
        None => true,
        Some((_, tail)) => tail.contains('-') || tail.contains('_'),
    }
}

fn is_metadata_asset(name_lower: &str) -> bool {
    name_lower == "sha256sums.txt"
        || name_lower == "latest.json"
        || name_lower.ends_with(".sig")
        || name_lower.ends_with(".sha256")
}

pub fn select_recommended_asset(
    assets: &[UpdateAssetInfo],
    install_kind: InstallKind,
    arch: &str,
) -> Option<UpdateAssetInfo> {
    select_recommended_asset_with_writable(assets, install_kind, arch, true)
}

pub fn select_recommended_asset_with_writable(
    assets: &[UpdateAssetInfo],
    install_kind: InstallKind,
    arch: &str,
    current_dir_writable: bool,
) -> Option<UpdateAssetInfo> {
    let candidates: Vec<(&UpdateAssetInfo, String)> = assets
        .iter()
        .filter_map(|asset| {
            let lower = asset.name.to_ascii_lowercase();
            if is_metadata_asset(&lower) {
                None
            } else {
                Some((asset, lower))
            }
        })
        .collect();

    let pick = |predicate: &dyn Fn(&str) -> bool| -> Option<UpdateAssetInfo> {
        candidates
            .iter()
            .find(|(_, lower)| predicate(lower))
            .map(|(asset, _)| (*asset).clone())
    };

    match install_kind {
        InstallKind::WindowsPortable => pick(&|n| {
            n.ends_with(".exe")
                && n.contains("portable")
                && !n.contains("win7")
                && !n.contains("compat")
                && asset_matches_arch(n, arch)
        })
        .or_else(|| {
            pick(&|n| {
                n.ends_with(".exe")
                    && n.contains("portable")
                    && !n.contains("win7")
                    && !n.contains("compat")
                    && !asset_has_arch_hint(n)
            })
        })
        .or_else(|| {
            pick(&|n| {
                n.ends_with(".exe")
                    && n.contains("setup")
                    && !n.contains("win7")
                    && !n.contains("compat")
                    && asset_matches_arch(n, arch)
            })
        })
        .or_else(|| {
            pick(&|n| {
                n.ends_with(".msi")
                    && !n.contains("win7")
                    && !n.contains("compat")
                    && asset_matches_arch(n, arch)
            })
        })
        .or_else(|| {
            pick(&|n| {
                n.ends_with(".exe")
                    && n.contains("setup")
                    && !n.contains("win7")
                    && !n.contains("compat")
                    && !asset_has_arch_hint(n)
            })
        })
        .or_else(|| {
            pick(&|n| {
                n.ends_with(".msi")
                    && !n.contains("win7")
                    && !n.contains("compat")
                    && !asset_has_arch_hint(n)
            })
        }),

        InstallKind::WindowsWin7Portable => pick(&|n| {
            n.ends_with(".exe")
                && n.contains("win7")
                && n.contains("compat")
                && asset_matches_arch(n, arch)
        })
        .or_else(|| {
            pick(&|n| {
                n.ends_with(".exe")
                    && n.contains("win7")
                    && n.contains("portable")
                    && asset_matches_arch(n, arch)
            })
        })
        .or_else(|| {
            pick(&|n| {
                n.ends_with(".exe")
                    && n.contains("win7")
                    && n.contains("compat")
                    && !asset_has_arch_hint(n)
            })
        })
        .or_else(|| {
            pick(&|n| {
                n.ends_with(".exe")
                    && n.contains("win7")
                    && n.contains("portable")
                    && !asset_has_arch_hint(n)
            })
        }),

        InstallKind::WindowsInstaller => pick(&|n| {
            n.ends_with(".exe")
                && n.contains("setup")
                && !n.contains("win7")
                && !n.contains("compat")
                && asset_matches_arch(n, arch)
        })
        .or_else(|| {
            pick(&|n| {
                n.ends_with(".msi")
                    && !n.contains("win7")
                    && !n.contains("compat")
                    && asset_matches_arch(n, arch)
            })
        })
        .or_else(|| {
            pick(&|n| {
                n.ends_with(".exe")
                    && n.contains("setup")
                    && !n.contains("win7")
                    && !n.contains("compat")
                    && !asset_has_arch_hint(n)
            })
        })
        .or_else(|| {
            pick(&|n| {
                n.ends_with(".msi")
                    && !n.contains("win7")
                    && !n.contains("compat")
                    && !asset_has_arch_hint(n)
            })
        }),

        InstallKind::MacosDmg => {
            pick(&|n| n.ends_with(".dmg") && asset_matches_arch(n, arch))
                .or_else(|| pick(&|n| n.ends_with(".dmg") && n.contains("universal")))
        }

        InstallKind::LinuxAppImage => {
            pick(&|n| n.ends_with(".appimage") && !n.contains("compat") && asset_matches_arch(n, arch))
        }

        InstallKind::LinuxPackage => pick(&|n| {
            n.ends_with(".deb") && !n.contains("compat") && asset_matches_arch(n, arch)
        })
        .or_else(|| {
            pick(&|n| n.ends_with(".rpm") && !n.contains("compat") && asset_matches_arch(n, arch))
        })
        .or_else(|| {
            pick(&|n| {
                n.ends_with(".appimage") && !n.contains("compat") && asset_matches_arch(n, arch)
            })
        }),

        InstallKind::LinuxCompatPortable => {
            if !current_dir_writable {
                pick(&|n| {
                    n.ends_with(".deb") && n.contains("compat") && asset_matches_arch(n, arch)
                })
                .or_else(|| {
                    pick(&|n| {
                        n.ends_with(".deb") && n.contains("compat") && !asset_has_arch_hint(n)
                    })
                })
                .or_else(|| {
                    pick(&|n| is_linux_compat_binary_name(n) && asset_matches_arch(n, arch))
                })
                .or_else(|| {
                    pick(&|n| is_linux_compat_binary_name(n) && !asset_has_arch_hint(n))
                })
            } else {
                pick(&|n| is_linux_compat_binary_name(n) && asset_matches_arch(n, arch))
                    .or_else(|| {
                        pick(&|n| is_linux_compat_binary_name(n) && !asset_has_arch_hint(n))
                    })
                    .or_else(|| {
                        pick(&|n| {
                            n.ends_with(".deb")
                                && n.contains("compat")
                                && asset_matches_arch(n, arch)
                        })
                    })
                    .or_else(|| {
                        pick(&|n| {
                            n.ends_with(".deb")
                                && n.contains("compat")
                                && !asset_has_arch_hint(n)
                        })
                    })
            }
        }

        InstallKind::AndroidApk => pick(&|n| n.ends_with(".apk") && asset_matches_arch(n, arch))
            .or_else(|| pick(&|n| n.ends_with(".apk") && n.contains("universal")))
            .or_else(|| pick(&|n| n.ends_with(".apk"))),

        InstallKind::Unknown => None,
    }
}

fn can_apply_in_app(install_kind: InstallKind, recommended_asset: &Option<UpdateAssetInfo>) -> bool {
    recommended_asset.is_some()
        && matches!(
            install_kind,
            InstallKind::WindowsPortable
                | InstallKind::WindowsWin7Portable
                | InstallKind::WindowsInstaller
                | InstallKind::MacosDmg
                | InstallKind::LinuxAppImage
                | InstallKind::LinuxPackage
                | InstallKind::LinuxCompatPortable
                | InstallKind::AndroidApk
        )
}

fn can_apply_in_app_with_writable(
    install_kind: InstallKind,
    recommended_asset: &Option<UpdateAssetInfo>,
    current_dir_writable: bool,
) -> bool {
    let Some(asset) = recommended_asset else {
        return false;
    };
    if !can_apply_in_app(install_kind, recommended_asset) {
        return false;
    }
    if !current_dir_writable
        && matches!(
            resolve_downloaded_install_kind(install_kind, &asset.name),
            InstallKind::LinuxCompatPortable
        )
    {
        return false;
    }
    true
}

fn resolve_downloaded_install_kind(detected: InstallKind, safe_file_name: &str) -> InstallKind {
    let lower = safe_file_name.to_ascii_lowercase();
    if detected == InstallKind::WindowsPortable
        && (lower.ends_with(".msi")
            || (lower.ends_with(".exe")
                && lower.contains("setup")
                && !lower.contains("portable")))
    {
        return InstallKind::WindowsInstaller;
    }
    if detected == InstallKind::LinuxPackage && lower.ends_with(".appimage") {
        return InstallKind::LinuxAppImage;
    }
    if detected == InstallKind::LinuxCompatPortable
        && (lower.ends_with(".deb") || lower.ends_with(".rpm"))
    {
        return InstallKind::LinuxPackage;
    }
    detected
}

fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

// -----------------------------------------------------------------------------
// Bounded HTTP Helpers (Manual Redirects, Proxy Fallback, Instant Cancel)
// -----------------------------------------------------------------------------

type CancelSignal = Arc<(AtomicBool, tokio::sync::Notify)>;

fn new_cancel_signal() -> CancelSignal {
    Arc::new((AtomicBool::new(false), tokio::sync::Notify::new()))
}

async fn wait_cancelled(signal: &(AtomicBool, tokio::sync::Notify)) {
    let notified = signal.1.notified();
    tokio::pin!(notified);
    notified.as_mut().enable();
    if signal.0.load(AtomicOrdering::SeqCst) {
        return;
    }
    notified.await;
}

async fn send_cancellable(
    req: reqwest::RequestBuilder,
    cancel: Option<&(AtomicBool, tokio::sync::Notify)>,
) -> AppResult<Result<reqwest::Response, reqwest::Error>> {
    match cancel {
        Some(sig) => {
            if sig.0.load(AtomicOrdering::SeqCst) {
                return Err(AppError::Validation("Download cancelled".into()));
            }
            tokio::select! {
                biased;
                _ = wait_cancelled(sig) => Err(AppError::Validation("Download cancelled".into())),
                res = req.send() => Ok(res),
            }
        }
        None => Ok(req.send().await),
    }
}

async fn send_single_hop_get(
    url: &Url,
    timeout_secs: u64,
    accept_header: Option<&str>,
    use_direct: &mut bool,
    cancel: Option<&(AtomicBool, tokio::sync::Notify)>,
) -> AppResult<reqwest::Response> {
    let build_req = |client: &reqwest::Client| {
        let mut req = client
            .get(url.clone())
            .header(reqwest::header::USER_AGENT, updater_user_agent());
        if let Some(accept) = accept_header {
            req = req.header(reqwest::header::ACCEPT, accept);
        }
        req
    };

    let client = build_http_client_no_redirect(timeout_secs, *use_direct)?;
    let first = send_cancellable(build_req(&client), cancel).await?;

    let should_retry_direct = match &first {
        Err(_) => true,
        Ok(resp) => matches!(resp.status().as_u16(), 502 | 503 | 504),
    };

    if !*use_direct && should_retry_direct && has_active_proxy() {
        if let Some(sig) = cancel {
            if sig.0.load(AtomicOrdering::SeqCst) {
                return Err(AppError::Validation("Download cancelled".into()));
            }
        }
        if let Ok(direct_client) = build_http_client_no_redirect(timeout_secs, true) {
            if let Ok(direct_resp) = send_cancellable(build_req(&direct_client), cancel).await? {
                *use_direct = true;
                return Ok(direct_resp);
            }
        }
    }

    first.map_err(|e| AppError::Network(format!("更新网络请求失败: {e}")))
}

async fn send_allowlisted_get(
    url: &Url,
    timeout_secs: u64,
    accept_header: Option<&str>,
    is_asset_download: bool,
    cancel: Option<&(AtomicBool, tokio::sync::Notify)>,
) -> AppResult<reqwest::Response> {
    let mut current_url = validate_updater_url(url.as_str(), false, is_asset_download)?;
    let mut use_direct = false;

    for hop in 0..=MAX_UPDATER_REDIRECTS {
        if let Some(sig) = cancel {
            if sig.0.load(AtomicOrdering::SeqCst) {
                return Err(AppError::Validation("Download cancelled".into()));
            }
        }

        let resp = send_single_hop_get(
            &current_url,
            timeout_secs,
            accept_header,
            &mut use_direct,
            cancel,
        )
        .await?;

        let status = resp.status();
        if matches!(status.as_u16(), 301 | 302 | 303 | 307 | 308) {
            if hop == MAX_UPDATER_REDIRECTS {
                return Err(AppError::Network(
                    "更新请求重定向次数过多（超过 10 次）".into(),
                ));
            }
            let location = resp
                .headers()
                .get(reqwest::header::LOCATION)
                .and_then(|v| v.to_str().ok())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| {
                    AppError::Network("更新服务器重定向响应缺少 Location 头".into())
                })?;

            let resolved = current_url
                .join(location)
                .map_err(|e| AppError::Validation(format!("重定向地址解析失败: {e}")))?;

            current_url =
                validate_redirect_hop(&current_url, resolved.as_str(), is_asset_download)?;
            continue;
        }

        return Ok(resp);
    }

    Err(AppError::Network(
        "更新请求重定向次数过多（超过 10 次）".into(),
    ))
}

async fn read_bounded_bytes(resp: reqwest::Response, max_bytes: usize) -> AppResult<Vec<u8>> {
    if let Some(len) = resp.content_length() {
        if len > max_bytes as u64 {
            return Err(AppError::Validation(format!(
                "响应体积 ({len} bytes) 超出上限 ({max_bytes} bytes)"
            )));
        }
    }
    let mut buf = Vec::new();
    let mut stream = resp.bytes_stream();
    while let Some(chunk_res) = stream.next().await {
        let chunk = chunk_res.map_err(|e| AppError::Network(format!("读取响应失败: {e}")))?;
        if buf.len().saturating_add(chunk.len()) > max_bytes {
            return Err(AppError::Validation(format!(
                "响应体积超出上限 ({max_bytes} bytes)"
            )));
        }
        buf.extend_from_slice(&chunk);
    }
    Ok(buf)
}

fn parse_mirror_release(bytes: &[u8]) -> AppResult<ParsedRelease> {
    let manifest: MirrorReleaseManifest = serde_json::from_slice(bytes)
        .map_err(|e| AppError::Validation(format!("解析镜像 latest.json 失败: {e}")))?;

    let raw_tag = manifest.tag.trim();
    let raw_ver = manifest.version.trim();
    let (latest_version, tag_name) = match (raw_ver.is_empty(), raw_tag.is_empty()) {
        (false, false) => (
            raw_ver.trim_start_matches(['v', 'V']).to_string(),
            raw_tag.to_string(),
        ),
        (true, false) => (
            raw_tag.trim_start_matches(['v', 'V']).to_string(),
            raw_tag.to_string(),
        ),
        (false, true) => {
            let clean = raw_ver.trim_start_matches(['v', 'V']).to_string();
            (clean.clone(), format!("v{clean}"))
        }
        (true, true) => {
            return Err(AppError::Validation(
                "镜像 latest.json 缺少 version/tag 字段".into(),
            ));
        }
    };

    let semver = SemVer::parse(&latest_version).ok_or_else(|| {
        AppError::Validation(format!(
            "镜像 latest.json 包含无效版本号: '{latest_version}'"
        ))
    })?;
    let prerelease = manifest.prerelease || !semver.prerelease.is_empty();

    let release_url = validate_updater_url(&manifest.release_url, false, false)
        .map(|u| u.to_string())
        .unwrap_or_else(|_| format!("{GITHUB_RELEASE_TAG_BASE_URL}/{tag_name}"));

    let mut sha256sums_url = None;
    let mut assets = Vec::new();
    for item in manifest.assets {
        let trimmed_name = item.name.trim();
        if trimmed_name.is_empty() {
            continue;
        }
        let Ok(validated_url) = validate_updater_url(&item.download_url, false, true) else {
            continue;
        };
        if trimmed_name.eq_ignore_ascii_case("SHA256SUMS.txt") {
            sha256sums_url = Some(validated_url.to_string());
            continue;
        }
        if is_metadata_asset(&trimmed_name.to_ascii_lowercase()) {
            continue;
        }
        let sha = normalize_sha256_hex(item.sha256.as_deref()).ok().flatten();
        assets.push(UpdateAssetInfo {
            name: trimmed_name.to_string(),
            download_url: validated_url.to_string(),
            size: item.size,
            sha256: sha,
        });
    }

    Ok(ParsedRelease {
        latest_version,
        tag_name,
        prerelease,
        published_at: manifest.published_at.trim().to_string(),
        release_notes: manifest.notes,
        release_url,
        source: "mirror".to_string(),
        assets,
        sha256sums_url,
    })
}

async fn fetch_mirror_release(mirror_url: &Url) -> AppResult<ParsedRelease> {
    let resp = send_allowlisted_get(
        mirror_url,
        MIRROR_TIMEOUT_SECS,
        Some("application/json"),
        true,
        None,
    )
    .await?;

    if !resp.status().is_success() {
        return Err(AppError::Network(format!(
            "镜像返回 HTTP {}",
            resp.status().as_u16()
        )));
    }

    let bytes = read_bounded_bytes(resp, MAX_METADATA_BYTES).await?;
    parse_mirror_release(&bytes)
}

fn convert_github_release(payload: GithubReleasePayload) -> AppResult<ParsedRelease> {
    let tag_name = payload.tag_name.trim().to_string();
    if tag_name.is_empty() {
        return Err(AppError::Validation(
            "GitHub Release 缺少 tag_name 字段".into(),
        ));
    }
    let latest_version = tag_name.trim_start_matches(['v', 'V']).to_string();
    let semver = SemVer::parse(&latest_version).ok_or_else(|| {
        AppError::Validation(format!("GitHub Release 版本号无效: '{tag_name}'"))
    })?;
    let prerelease = payload.prerelease || !semver.prerelease.is_empty();

    let release_url = payload
        .html_url
        .as_deref()
        .and_then(|u| validate_updater_url(u, false, false).ok())
        .map(|u| u.to_string())
        .unwrap_or_else(|| format!("{GITHUB_RELEASE_TAG_BASE_URL}/{tag_name}"));

    let mut sha256sums_url = None;
    let mut assets = Vec::new();
    for asset in payload.assets {
        let trimmed_name = asset.name.trim();
        if trimmed_name.is_empty() {
            continue;
        }
        let Ok(validated_url) = validate_updater_url(&asset.browser_download_url, false, true)
        else {
            continue;
        };
        if trimmed_name.eq_ignore_ascii_case("SHA256SUMS.txt") {
            sha256sums_url = Some(validated_url.to_string());
            continue;
        }
        if is_metadata_asset(&trimmed_name.to_ascii_lowercase()) {
            continue;
        }
        assets.push(UpdateAssetInfo {
            name: trimmed_name.to_string(),
            download_url: validated_url.to_string(),
            size: asset.size,
            sha256: None,
        });
    }

    Ok(ParsedRelease {
        latest_version,
        tag_name,
        prerelease,
        published_at: payload.published_at.unwrap_or_default(),
        release_notes: payload.body.unwrap_or_default(),
        release_url,
        source: "github".to_string(),
        assets,
        sha256sums_url,
    })
}

async fn fetch_github_release(channel: UpdateChannel) -> AppResult<ParsedRelease> {
    let target_url = match channel {
        UpdateChannel::Stable => GITHUB_RELEASES_LATEST_URL,
        UpdateChannel::Prerelease => GITHUB_RELEASES_LIST_URL,
    };
    let parsed_url = validate_updater_url(target_url, false, false)?;
    let resp = send_allowlisted_get(
        &parsed_url,
        GITHUB_API_TIMEOUT_SECS,
        Some("application/vnd.github+json"),
        false,
        None,
    )
    .await?;

    if !resp.status().is_success() {
        return Err(AppError::Network(format!(
            "GitHub Releases API 返回 HTTP {}",
            resp.status().as_u16()
        )));
    }

    let bytes = read_bounded_bytes(resp, MAX_METADATA_BYTES).await?;
    match channel {
        UpdateChannel::Stable => {
            let payload: GithubReleasePayload = serde_json::from_slice(&bytes)
                .map_err(|e| AppError::Validation(format!("解析 GitHub Release 响应失败: {e}")))?;
            if payload.draft {
                return Err(AppError::NotFound("未找到已发布的正式版本".into()));
            }
            let parsed = convert_github_release(payload)?;
            if parsed.prerelease {
                return Err(AppError::NotFound("未找到已发布的正式版本".into()));
            }
            Ok(parsed)
        }
        UpdateChannel::Prerelease => {
            let list: Vec<GithubReleasePayload> = serde_json::from_slice(&bytes)
                .map_err(|e| AppError::Validation(format!("解析 GitHub Releases 列表失败: {e}")))?;
            let mut non_drafts: Vec<GithubReleasePayload> =
                list.into_iter().filter(|r| !r.draft).collect();
            if non_drafts.is_empty() {
                return Err(AppError::NotFound("未找到可用的发布版本".into()));
            }
            non_drafts.sort_by(|a, b| {
                let va = SemVer::parse(&a.tag_name);
                let vb = SemVer::parse(&b.tag_name);
                vb.cmp(&va)
            });
            convert_github_release(non_drafts.remove(0))
        }
    }
}

async fn fetch_sha256sums_map(url_str: &str) -> Option<HashMap<String, String>> {
    let parsed = validate_updater_url(url_str, false, true).ok()?;
    let resp = send_allowlisted_get(&parsed, GITHUB_API_TIMEOUT_SECS, None, true, None)
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let bytes = read_bounded_bytes(resp, MAX_SHA256SUMS_BYTES).await.ok()?;
    let text = String::from_utf8(bytes).ok()?;
    Some(parse_sha256sums(&text))
}

fn sanitize_part_token(download_id: &str) -> String {
    let mut token = String::with_capacity(download_id.len().min(32));
    for ch in download_id.chars() {
        if token.len() >= 32 {
            break;
        }
        if ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_') {
            token.push(ch);
        }
    }
    let trimmed = token.trim_matches(|c| c == '-' || c == '_');
    if trimmed.is_empty() {
        uuid::Uuid::new_v4().simple().to_string()[..12].to_string()
    } else {
        trimmed.to_string()
    }
}

fn compute_file_digest_and_magic(path: &Path) -> AppResult<(String, u64, [u8; 4], usize)> {
    let mut file = fs::File::open(path)?;
    let mut hasher = Sha256::new();
    let mut total_bytes: u64 = 0;
    let mut magic = [0u8; 4];
    let mut magic_len: usize = 0;
    let mut buf = [0u8; 64 * 1024];

    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        if magic_len < 4 {
            let take = (4 - magic_len).min(n);
            magic[magic_len..magic_len + take].copy_from_slice(&buf[..take]);
            magic_len += take;
        }
        total_bytes = total_bytes.saturating_add(n as u64);
        if total_bytes > MAX_UPDATE_BYTES {
            return Err(AppError::Validation(
                "更新包体积超过 256 MiB 上限".into(),
            ));
        }
        hasher.update(&buf[..n]);
    }

    Ok((hex::encode(hasher.finalize()), total_bytes, magic, magic_len))
}

// -----------------------------------------------------------------------------
// Active Download / Target / Part-File RAII Guards & Internal Records
// -----------------------------------------------------------------------------

#[derive(Debug, Clone)]
struct CheckedAssetRecord {
    name: String,
    sha256: Option<String>,
    requires_sha256: bool,
    install_kind: InstallKind,
}

#[derive(Debug, Clone)]
struct VerifiedDownloadRecord {
    install_kind: InstallKind,
    sha256_actual: String,
    bytes: u64,
    #[allow(dead_code)]
    sha256_verified: bool,
}

struct ActiveDownloadGuard<'a> {
    registry: &'a Mutex<HashMap<String, CancelSignal>>,
    download_id: String,
}

impl<'a> Drop for ActiveDownloadGuard<'a> {
    fn drop(&mut self) {
        if let Ok(mut map) = self.registry.lock() {
            map.remove(&self.download_id);
        }
    }
}

struct ActiveTargetGuard {
    targets: Arc<Mutex<HashSet<String>>>,
    target_key: String,
}

impl Drop for ActiveTargetGuard {
    fn drop(&mut self) {
        if let Ok(mut set) = self.targets.lock() {
            set.remove(&self.target_key);
        }
    }
}

struct PartFileGuard {
    path: PathBuf,
    armed: bool,
}

impl PartFileGuard {
    fn new(path: PathBuf) -> Self {
        Self { path, armed: true }
    }

    fn disarm(&mut self) {
        self.armed = false;
    }
}

impl Drop for PartFileGuard {
    fn drop(&mut self) {
        if self.armed {
            let _ = fs::remove_file(&self.path);
        }
    }
}

fn resolve_release_checksums_and_records(
    assets: &mut [UpdateAssetInfo],
    recommended: &mut Option<UpdateAssetInfo>,
    install_kind: InstallKind,
    has_sha256sums: bool,
    sums_map: Option<&HashMap<String, String>>,
) -> (Vec<(String, CheckedAssetRecord)>, bool) {
    let mut records = Vec::with_capacity(assets.len());

    for asset in assets.iter_mut() {
        let requires_sha256 = if has_sha256sums {
            match sums_map.and_then(|m| m.get(&asset.name)) {
                Some(sum_hash) => {
                    if let Some(ref inline) = asset.sha256 {
                        if !inline.eq_ignore_ascii_case(sum_hash) {
                            asset.sha256 = None;
                        } else {
                            asset.sha256 = Some(sum_hash.clone());
                        }
                    } else {
                        asset.sha256 = Some(sum_hash.clone());
                    }
                    true
                }
                None => {
                    // Published SHA256SUMS.txt was unreadable or omitted this asset -> fail closed.
                    asset.sha256 = None;
                    true
                }
            }
        } else {
            asset.sha256.is_some()
        };

        let asset_install_kind = resolve_downloaded_install_kind(install_kind, &asset.name);
        records.push((
            asset.download_url.clone(),
            CheckedAssetRecord {
                name: asset.name.clone(),
                sha256: asset.sha256.clone(),
                requires_sha256,
                install_kind: asset_install_kind,
            },
        ));
    }

    let mut recommended_blocked = false;
    if let Some(ref mut rec) = recommended {
        if let Some((_, record)) = records.iter().find(|(url, _)| url == &rec.download_url) {
            rec.sha256 = record.sha256.clone();
            if record.requires_sha256 && record.sha256.is_none() {
                recommended_blocked = true;
            }
        } else if has_sha256sums {
            rec.sha256 = None;
            recommended_blocked = true;
        }
    }

    let can_in_app_apply = !recommended_blocked && can_apply_in_app(install_kind, recommended);
    (records, can_in_app_apply)
}

struct PreparedUpdateFile {
    canonical_path: PathBuf,
    #[allow(dead_code)]
    ext: String,
    #[allow(dead_code)]
    sha256: String,
    #[allow(dead_code)]
    bytes: u64,
}

#[cfg(target_os = "linux")]
fn replace_linux_compat_binary(
    current_exe: &Path,
    new_binary: &Path,
    expected_sha256: &str,
    expected_bytes: u64,
) -> AppResult<PathBuf> {
    use std::io::Write;
    use std::os::unix::fs::PermissionsExt;

    let parent = current_exe.parent().ok_or_else(|| {
        AppError::Validation("无法确定当前可执行文件所在目录".into())
    })?;
    if !is_dir_writable(parent) {
        return Err(AppError::PermissionDenied(format!(
            "当前安装目录（{}）不可写，无法执行原地自更新。请使用系统安装包（.deb）升级，或将单文件兼容版移动到用户可写目录（如 ~/.local/bin）后再试",
            parent.display()
        )));
    }

    let base_name = current_exe
        .file_name()
        .and_then(|n| n.to_str())
        .filter(|n| !n.is_empty())
        .ok_or_else(|| AppError::Validation("无法解析当前可执行文件名".into()))?;

    let staged_path = parent.join(format!("{base_name}.new"));
    let backup_path = parent.join(format!("{base_name}.old"));

    if staged_path.exists() || fs::symlink_metadata(&staged_path).is_ok() {
        let _ = fs::remove_file(&staged_path);
    }

    let mut staged_guard = PartFileGuard::new(staged_path.clone());
    {
        let mut src = fs::File::open(new_binary)?;
        let mut dst = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&staged_path)?;
        let mut buf = [0u8; 64 * 1024];
        loop {
            let n = src.read(&mut buf)?;
            if n == 0 {
                break;
            }
            dst.write_all(&buf[..n])?;
        }
        dst.flush()?;
        dst.sync_all()?;
    }

    fs::set_permissions(&staged_path, fs::Permissions::from_mode(0o755))?;

    let (staged_sha256, staged_bytes, staged_magic, staged_magic_len) =
        compute_file_digest_and_magic(&staged_path)?;
    if staged_bytes == 0
        || staged_bytes != expected_bytes
        || !staged_sha256.eq_ignore_ascii_case(expected_sha256)
        || staged_magic_len < 4
        || staged_magic != [0x7F, b'E', b'L', b'F']
    {
        return Err(AppError::Validation(
            "暂存的更新二进制二次校验失败，已中止替换".into(),
        ));
    }

    if backup_path.exists() || fs::symlink_metadata(&backup_path).is_ok() {
        let _ = fs::remove_file(&backup_path);
    }

    let moved_current_to_backup = if fs::hard_link(current_exe, &backup_path).is_ok() {
        false
    } else {
        fs::rename(current_exe, &backup_path)?;
        true
    };

    if let Err(err) = fs::rename(&staged_path, current_exe) {
        if moved_current_to_backup {
            let _ = fs::rename(&backup_path, current_exe);
        } else {
            let _ = fs::remove_file(&backup_path);
        }
        return Err(AppError::Io(format!("原子替换可执行文件失败: {err}")));
    }
    staged_guard.disarm();

    Ok(backup_path)
}

// -----------------------------------------------------------------------------
// AppUpdater Engine
// -----------------------------------------------------------------------------

#[derive(Debug)]
pub struct AppUpdater {
    data_dir: PathBuf,
    active_downloads: Mutex<HashMap<String, CancelSignal>>,
    active_targets: Arc<Mutex<HashSet<String>>>,
    checked_assets: Arc<Mutex<HashMap<String, CheckedAssetRecord>>>,
    verified_downloads: Mutex<HashMap<PathBuf, VerifiedDownloadRecord>>,
}

impl AppUpdater {
    pub fn new(data_dir: PathBuf) -> Self {
        Self {
            data_dir,
            active_downloads: Mutex::new(HashMap::new()),
            active_targets: Arc::new(Mutex::new(HashSet::new())),
            checked_assets: Arc::new(Mutex::new(HashMap::new())),
            verified_downloads: Mutex::new(HashMap::new()),
        }
    }

    pub fn updates_dir(&self) -> PathBuf {
        self.data_dir.join(UPDATES_SUBDIR)
    }

    pub fn get_install_kind(&self) -> InstallKind {
        detect_install_kind()
    }

    pub async fn check_for_update(
        &self,
        channel: UpdateChannel,
        custom_mirror_url: Option<&str>,
    ) -> AppResult<UpdateCheckResult> {
        let mirror_url_str = match custom_mirror_url.map(str::trim).filter(|s| !s.is_empty()) {
            Some(custom) => custom,
            None => DEFAULT_MIRROR_URL,
        };
        let mirror_url = validate_updater_url(mirror_url_str, false, false)?;

        let mut release_opt: Option<ParsedRelease> = None;

        match fetch_mirror_release(&mirror_url).await {
            Ok(mirror_release) => {
                if channel == UpdateChannel::Stable && mirror_release.prerelease {
                    tracing::debug!(
                        "Mirror returned prerelease '{}' for stable channel; falling back to GitHub",
                        mirror_release.tag_name
                    );
                } else {
                    release_opt = Some(mirror_release);
                }
            }
            Err(err) => {
                tracing::debug!("Updater mirror fetch failed ({err}); falling back to GitHub");
            }
        }

        // For Prerelease channel: if mirror succeeded with a stable release, check GitHub for a newer prerelease
        // while preserving mirror result if GitHub is unreachable.
        let mut release = match release_opt {
            Some(mirror_rel) if channel == UpdateChannel::Prerelease && !mirror_rel.prerelease => {
                match fetch_github_release(UpdateChannel::Prerelease).await {
                    Ok(gh_rel)
                        if is_newer_version(&mirror_rel.latest_version, &gh_rel.latest_version) =>
                    {
                        gh_rel
                    }
                    _ => mirror_rel,
                }
            }
            Some(mirror_rel) => mirror_rel,
            None => fetch_github_release(channel).await?,
        };

        let install_kind = detect_install_kind();
        let current_dir_writable = if install_kind == InstallKind::LinuxCompatPortable {
            current_exe_dir_is_writable()
        } else {
            true
        };
        let mut recommended = select_recommended_asset_with_writable(
            &release.assets,
            install_kind,
            std::env::consts::ARCH,
            current_dir_writable,
        );

        let has_sha256sums = release.sha256sums_url.is_some();
        let sums_map = match release.sha256sums_url.as_deref() {
            Some(sums_url) => fetch_sha256sums_map(sums_url).await,
            None => None,
        };

        let (checked_records, checksum_allows_apply) = resolve_release_checksums_and_records(
            &mut release.assets,
            &mut recommended,
            install_kind,
            has_sha256sums,
            sums_map.as_ref(),
        );
        let can_in_app_apply = checksum_allows_apply
            && can_apply_in_app_with_writable(install_kind, &recommended, current_dir_writable);

        {
            let mut checked = self
                .checked_assets
                .lock()
                .map_err(|_| AppError::Internal("已检查更新资产缓存锁异常".into()))?;
            if checked.len() > 64 {
                checked.clear();
            }
            for (url, record) in checked_records {
                checked.insert(url, record);
            }
        }

        let current_version = env!("CARGO_PKG_VERSION").to_string();
        let has_update = is_newer_version(&current_version, &release.latest_version);

        Ok(UpdateCheckResult {
            current_version,
            latest_version: release.latest_version,
            tag_name: release.tag_name,
            has_update,
            prerelease: release.prerelease,
            published_at: release.published_at,
            release_notes: std::mem::take(&mut release.release_notes),
            release_url: release.release_url,
            source: release.source,
            install_kind,
            recommended_asset: recommended,
            can_in_app_apply,
            checked_at: now_epoch_ms(),
        })
    }

    pub fn cancel_download(&self, download_id: &str) -> bool {
        let trimmed = download_id.trim();
        if trimmed.is_empty() {
            return false;
        }
        let Ok(map) = self.active_downloads.lock() else {
            return false;
        };
        if let Some(signal) = map.get(trimmed) {
            signal.0.store(true, AtomicOrdering::SeqCst);
            signal.1.notify_waiters();
            true
        } else {
            false
        }
    }

    pub async fn download_update<F>(
        &self,
        download_id: String,
        download_url: String,
        file_name: String,
        expected_sha256: Option<String>,
        mut on_progress: F,
    ) -> AppResult<UpdateDownloadResult>
    where
        F: FnMut(UpdateDownloadProgress) + Send,
    {
        let download_id = download_id.trim().to_string();
        if download_id.is_empty() {
            return Err(AppError::Validation("downloadId 不能为空".into()));
        }

        let parsed_url = validate_updater_url(&download_url, false, true)?;
        let caller_safe_name = sanitize_update_filename(&file_name)?;
        let caller_sha256 = normalize_sha256_hex(expected_sha256.as_deref())?;

        // Bind download_url strictly to an asset discovered during check_for_update().
        let checked_record = {
            let checked = self
                .checked_assets
                .lock()
                .map_err(|_| AppError::Internal("已检查更新资产缓存锁异常".into()))?;
            checked
                .get(parsed_url.as_str())
                .or_else(|| checked.get(download_url.trim()))
                .cloned()
        };
        let Some(checked_record) = checked_record else {
            return Err(AppError::PermissionDenied(
                "拒绝下载未经版本检查验证的更新地址，请先重新检查更新".into(),
            ));
        };

        let safe_file_name = sanitize_update_filename(&checked_record.name)?;
        if caller_safe_name != safe_file_name {
            return Err(AppError::Validation(
                "请求的更新包文件名与版本检查记录不一致".into(),
            ));
        }

        let effective_sha256 = match checked_record.sha256.as_deref() {
            Some(cached_sha) => {
                if let Some(ref provided) = caller_sha256 {
                    if !provided.eq_ignore_ascii_case(cached_sha) {
                        return Err(AppError::Validation(
                            "请求的 SHA-256 校验值与版本检查记录不一致".into(),
                        ));
                    }
                }
                Some(cached_sha.to_string())
            }
            None => {
                if checked_record.requires_sha256 {
                    return Err(AppError::Validation(
                        "该版本已发布 SHA256SUMS.txt，但无法校验目标安装包哈希，已拒绝下载".into(),
                    ));
                }
                caller_sha256
            }
        };

        let cancel_signal = new_cancel_signal();
        {
            let mut active = self
                .active_downloads
                .lock()
                .map_err(|_| AppError::Internal("下载注册表锁异常".into()))?;
            if active.contains_key(&download_id) {
                return Err(AppError::Validation("该下载任务已在进行中".into()));
            }
            active.insert(download_id.clone(), Arc::clone(&cancel_signal));
        }
        let _download_guard = ActiveDownloadGuard {
            registry: &self.active_downloads,
            download_id: download_id.clone(),
        };

        let target_key = safe_file_name.to_ascii_lowercase();
        {
            let mut targets = self
                .active_targets
                .lock()
                .map_err(|_| AppError::Internal("目标文件并发锁异常".into()))?;
            if !targets.insert(target_key.clone()) {
                return Err(AppError::Validation(
                    "同一更新包已在下载中，请勿重复启动下载".into(),
                ));
            }
        }
        let _target_guard = ActiveTargetGuard {
            targets: Arc::clone(&self.active_targets),
            target_key,
        };

        let updates_dir = self.updates_dir();
        tokio::fs::create_dir_all(&updates_dir).await?;

        let final_path = updates_dir.join(&safe_file_name);
        if !is_subpath(&final_path, &updates_dir) {
            return Err(AppError::PathTraversal("更新包保存路径越界".into()));
        }

        let part_token = sanitize_part_token(&download_id);
        let part_path = updates_dir.join(format!("{safe_file_name}.{part_token}.part"));
        if !is_subpath(&part_path, &updates_dir) {
            return Err(AppError::PathTraversal("更新包临时文件路径越界".into()));
        }

        let resp = send_allowlisted_get(
            &parsed_url,
            DOWNLOAD_TIMEOUT_SECS,
            None,
            true,
            Some(&cancel_signal),
        )
        .await?;

        if cancel_signal.0.load(AtomicOrdering::SeqCst) {
            return Err(AppError::Validation("Download cancelled".into()));
        }

        if !resp.status().is_success() {
            return Err(AppError::Network(format!(
                "下载更新包失败，服务器返回 HTTP {}",
                resp.status().as_u16()
            )));
        }

        let total_bytes = resp.content_length().unwrap_or(0);
        if total_bytes > MAX_UPDATE_BYTES {
            return Err(AppError::Validation(
                "更新包体积超过 256 MiB 上限".into(),
            ));
        }

        on_progress(UpdateDownloadProgress {
            download_id: download_id.clone(),
            phase: "downloading".to_string(),
            downloaded_bytes: 0,
            total_bytes,
            speed_bps: 0,
            message: None,
        });

        // Declare RAII guard BEFORE opening the file handle so the file closes before Drop deletes it.
        let mut part_guard = PartFileGuard::new(part_path.clone());
        let mut file = tokio::fs::File::create(&part_path).await?;
        let mut hasher = Sha256::new();
        let mut downloaded_bytes: u64 = 0;
        let started_at = Instant::now();
        let mut last_emit = Instant::now();
        let mut stream = resp.bytes_stream();

        loop {
            let next_item = tokio::select! {
                biased;
                _ = wait_cancelled(&cancel_signal) => {
                    return Err(AppError::Validation("Download cancelled".into()));
                }
                item = stream.next() => item,
            };

            let Some(chunk_res) = next_item else {
                break;
            };

            let chunk = chunk_res.map_err(|err| AppError::Network(format!("下载更新包中断: {err}")))?;

            let next_total = downloaded_bytes.saturating_add(chunk.len() as u64);
            if next_total > MAX_UPDATE_BYTES {
                return Err(AppError::Validation(
                    "更新包体积超过 256 MiB 上限".into(),
                ));
            }

            file.write_all(&chunk)
                .await
                .map_err(|err| AppError::Io(format!("写入更新包临时文件失败: {err}")))?;
            hasher.update(&chunk);
            downloaded_bytes = next_total;

            if last_emit.elapsed() >= Duration::from_millis(PROGRESS_THROTTLE_MS) {
                let elapsed = started_at.elapsed().as_secs_f64().max(0.001);
                let speed_bps = (downloaded_bytes as f64 / elapsed) as u64;
                on_progress(UpdateDownloadProgress {
                    download_id: download_id.clone(),
                    phase: "downloading".to_string(),
                    downloaded_bytes,
                    total_bytes: total_bytes.max(downloaded_bytes),
                    speed_bps,
                    message: None,
                });
                last_emit = Instant::now();
            }
        }

        if cancel_signal.0.load(AtomicOrdering::SeqCst) {
            return Err(AppError::Validation("Download cancelled".into()));
        }

        file.flush()
            .await
            .map_err(|err| AppError::Io(format!("刷新更新包临时文件失败: {err}")))?;
        drop(file);

        if downloaded_bytes == 0 {
            return Err(AppError::Validation(
                "下载的更新包为空文件（0 字节），已删除".into(),
            ));
        }

        if total_bytes > 0 && downloaded_bytes != total_bytes {
            return Err(AppError::Network(format!(
                "更新包下载不完整（预期 {total_bytes} 字节，实际 {downloaded_bytes} 字节）"
            )));
        }

        let elapsed = started_at.elapsed().as_secs_f64().max(0.001);
        let speed_bps = (downloaded_bytes as f64 / elapsed) as u64;
        on_progress(UpdateDownloadProgress {
            download_id: download_id.clone(),
            phase: "verifying".to_string(),
            downloaded_bytes,
            total_bytes: total_bytes.max(downloaded_bytes),
            speed_bps,
            message: None,
        });

        let sha256_actual = hex::encode(hasher.finalize());
        let sha256_verified = match effective_sha256.as_deref() {
            Some(expected) => {
                if !sha256_actual.eq_ignore_ascii_case(expected) {
                    return Err(AppError::Validation(
                        "SHA-256 校验失败，已删除损坏的更新包".into(),
                    ));
                }
                true
            }
            None => false,
        };

        if final_path.exists() {
            let _ = tokio::fs::remove_file(&final_path).await;
        }
        tokio::fs::rename(&part_path, &final_path)
            .await
            .map_err(|err| AppError::Io(format!("保存更新包失败: {err}")))?;
        part_guard.disarm();

        let canonical_final = canonical_display_path(&final_path);
        let install_kind = checked_record.install_kind;

        {
            let mut verified = self
                .verified_downloads
                .lock()
                .map_err(|_| AppError::Internal("已校验更新包缓存锁异常".into()))?;
            verified.insert(
                normalize_for_compare(&canonical_final),
                VerifiedDownloadRecord {
                    install_kind,
                    sha256_actual: sha256_actual.clone(),
                    bytes: downloaded_bytes,
                    sha256_verified,
                },
            );
        }

        Ok(UpdateDownloadResult {
            download_id,
            file_path: canonical_final.to_string_lossy().into_owned(),
            file_name: safe_file_name,
            bytes: downloaded_bytes,
            sha256_actual,
            sha256_expected: effective_sha256,
            sha256_verified,
            install_kind,
        })
    }

    fn verify_and_prepare_update_file(
        &self,
        storage: &Storage,
        file_path: &str,
        install_kind: InstallKind,
    ) -> AppResult<PreparedUpdateFile> {
        let trimmed = file_path.trim();
        if trimmed.is_empty() {
            return Err(AppError::Validation("更新包路径不能为空".into()));
        }
        if trimmed.contains('\0') || trimmed.contains('\r') || trimmed.contains('\n') {
            return Err(AppError::Validation("更新包路径包含非法控制字符".into()));
        }

        let candidate = PathBuf::from(trimmed);
        if !candidate.is_absolute() {
            return Err(AppError::PathTraversal(
                "仅允许使用绝对路径应用更新包".into(),
            ));
        }

        let updates_dir = self.updates_dir();
        if !is_subpath(&candidate, &updates_dir) {
            return Err(AppError::PathTraversal(
                "更新包路径越界，仅允许执行应用更新目录内的文件".into(),
            ));
        }

        let symlink_meta = fs::symlink_metadata(&candidate).map_err(|_| {
            AppError::NotFound(format!("未找到已下载的更新包: {trimmed}"))
        })?;
        if symlink_meta.file_type().is_symlink() || !symlink_meta.file_type().is_file() {
            return Err(AppError::PermissionDenied(
                "拒绝执行非普通文件或符号链接更新包".into(),
            ));
        }

        let canonical_path = strip_windows_verbatim(fs::canonicalize(&candidate)?);
        if !is_subpath(&canonical_path, &updates_dir) {
            return Err(AppError::PathTraversal(
                "规范化后的更新包路径越界".into(),
            ));
        }

        let norm_key = normalize_for_compare(&canonical_path);
        let verified_record = {
            let verified = self
                .verified_downloads
                .lock()
                .map_err(|_| AppError::Internal("已校验更新包缓存锁异常".into()))?;
            verified.get(&norm_key).cloned()
        };

        let Some(record) = verified_record else {
            return Err(AppError::PermissionDenied(
                "仅允许应用本次会话中下载并通过校验的更新包".into(),
            ));
        };

        if record.install_kind != install_kind {
            return Err(AppError::Validation(
                "更新包安装类型与本次下载校验记录不匹配".into(),
            ));
        }

        // TOCTOU defense: re-read canonical_path from disk and re-verify byte length + SHA-256.
        let (disk_sha256, disk_bytes, magic, magic_len) =
            compute_file_digest_and_magic(&canonical_path)?;
        if disk_bytes == 0
            || disk_bytes != record.bytes
            || !disk_sha256.eq_ignore_ascii_case(&record.sha256_actual)
        {
            return Err(AppError::Validation(
                "更新包文件在下载后发生变化或已被篡改，已中止应用".into(),
            ));
        }

        let ext = canonical_path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .unwrap_or_default();

        // Validate file extension & binary magic before launching any OS handler.
        match install_kind {
            InstallKind::WindowsPortable | InstallKind::WindowsWin7Portable => {
                if ext != "exe" {
                    return Err(AppError::Validation(
                        "Windows 便携版更新包必须为 .exe 文件".into(),
                    ));
                }
                if magic_len < 2 || &magic[..2] != b"MZ" {
                    return Err(AppError::Validation(
                        "Windows 便携版更新包不是有效的 PE 可执行文件（缺少 MZ 头）".into(),
                    ));
                }
            }
            InstallKind::WindowsInstaller => match ext.as_str() {
                "exe" => {
                    if magic_len < 2 || &magic[..2] != b"MZ" {
                        return Err(AppError::Validation(
                            "Windows 安装程序不是有效的 PE 可执行文件（缺少 MZ 头）".into(),
                        ));
                    }
                }
                "msi" => {}
                _ => {
                    return Err(AppError::Validation(
                        "不支持的 Windows 安装包格式（仅支持 .exe / .msi）".into(),
                    ));
                }
            },
            InstallKind::MacosDmg => {
                if ext != "dmg" {
                    return Err(AppError::Validation(
                        "macOS 更新包必须为 .dmg 文件".into(),
                    ));
                }
            }
            InstallKind::LinuxCompatPortable => {
                let file_name = canonical_path
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("");
                if !is_allowed_linux_compat_binary_filename(file_name) {
                    return Err(AppError::Validation(
                        "Linux 兼容版更新包必须为无扩展名或 .bin 单文件二进制".into(),
                    ));
                }
                if magic_len < 4 || magic != [0x7F, b'E', b'L', b'F'] {
                    return Err(AppError::Validation(
                        "Linux 兼容版更新包不是有效的 ELF 可执行文件（缺少 ELF 头）".into(),
                    ));
                }
            }
            InstallKind::AndroidApk => {
                if ext != "apk" {
                    return Err(AppError::Validation(
                        "Android 更新包必须为 .apk 文件".into(),
                    ));
                }
                if magic_len < 4 || magic != [0x50, 0x4B, 0x03, 0x04] {
                    return Err(AppError::Validation(
                        "Android 更新包不是有效的 APK 文件（缺少 ZIP/PK 头）".into(),
                    ));
                }
            }
            _ => {}
        }

        // Flush SQLite WAL across all open DBs before replacing or launching installer.
        storage.checkpoint_all()?;

        Ok(PreparedUpdateFile {
            canonical_path,
            ext,
            sha256: disk_sha256,
            bytes: disk_bytes,
        })
    }

    /// Validates a downloaded Android APK (path fence, session verification, TOCTOU SHA-256
    /// re-hash, `.apk` extension, ZIP/PK magic, and SQLite WAL flush) and returns the
    /// canonical path for the Tauri Android native bridge to hand off to FileProvider.
    pub fn prepare_android_apk_update(
        &self,
        storage: &Storage,
        file_path: &str,
    ) -> AppResult<PathBuf> {
        let prepared =
            self.verify_and_prepare_update_file(storage, file_path, InstallKind::AndroidApk)?;
        Ok(prepared.canonical_path)
    }

    pub fn apply_update(
        &self,
        storage: &Storage,
        file_path: &str,
        install_kind: InstallKind,
    ) -> AppResult<UpdateApplyResult> {
        let prepared = self.verify_and_prepare_update_file(storage, file_path, install_kind)?;

        match install_kind {
            InstallKind::WindowsPortable | InstallKind::WindowsWin7Portable => {
                #[cfg(target_os = "windows")]
                {
                    use std::io::Write;
                    use std::os::windows::process::CommandExt;

                    let updates_dir = self.updates_dir();
                    let current_exe = canonical_display_path(&std::env::current_exe()?);
                    validate_windows_arg_path(&current_exe)?;
                    validate_windows_arg_path(&prepared.canonical_path)?;
                    ensure_windows_portable_dir_writable(&current_exe)?;

                    let pid = std::process::id();
                    let script_path = updates_dir.join(format!(
                        "uoffice-apply-{}.ps1",
                        uuid::Uuid::new_v4().simple()
                    ));
                    if !is_subpath(&script_path, &updates_dir) {
                        return Err(AppError::PathTraversal(
                            "更新脚本保存路径越界".into(),
                        ));
                    }

                    let mut bytes_with_bom =
                        Vec::with_capacity(3 + WINDOWS_PORTABLE_APPLY_SCRIPT.len());
                    bytes_with_bom.extend_from_slice(&[0xEF, 0xBB, 0xBF]);
                    bytes_with_bom.extend_from_slice(WINDOWS_PORTABLE_APPLY_SCRIPT.as_bytes());
                    let mut script_file = fs::OpenOptions::new()
                        .write(true)
                        .create_new(true)
                        .open(&script_path)?;
                    script_file.write_all(&bytes_with_bom)?;
                    script_file.flush()?;
                    drop(script_file);

                    let powershell_exe =
                        resolve_windows_system_exe(r"System32\WindowsPowerShell\v1.0\powershell.exe");

                    if let Err(err) = std::process::Command::new(&powershell_exe)
                        .creation_flags(CREATE_NO_WINDOW)
                        .args([
                            "-NoProfile",
                            "-NonInteractive",
                            "-ExecutionPolicy",
                            "Bypass",
                            "-WindowStyle",
                            "Hidden",
                            "-File",
                        ])
                        .arg(&script_path)
                        .arg("-TargetPid")
                        .arg(pid.to_string())
                        .arg("-CurrentExe")
                        .arg(&current_exe)
                        .arg("-NewExe")
                        .arg(&prepared.canonical_path)
                        .spawn()
                    {
                        let _ = fs::remove_file(&script_path);
                        return Err(AppError::from(err));
                    }

                    Ok(UpdateApplyResult {
                        ok: true,
                        mode: "portable_replace".to_string(),
                        should_exit: true,
                        message: "正在应用便携版更新并自动重启应用...".to_string(),
                    })
                }
                #[cfg(not(target_os = "windows"))]
                {
                    Err(AppError::Validation(
                        "当前操作系统不支持 Windows 便携版替换更新".into(),
                    ))
                }
            }

            InstallKind::WindowsInstaller => {
                #[cfg(target_os = "windows")]
                {
                    match prepared.ext.as_str() {
                        "msi" => {
                            let msiexec_exe = resolve_windows_system_exe(r"System32\msiexec.exe");
                            std::process::Command::new(&msiexec_exe)
                                .arg("/i")
                                .arg(&prepared.canonical_path)
                                .spawn()?;
                        }
                        "exe" => {
                            std::process::Command::new(&prepared.canonical_path).spawn()?;
                        }
                        _ => {
                            return Err(AppError::Validation(
                                "不支持的 Windows 安装包格式".into(),
                            ));
                        }
                    }

                    Ok(UpdateApplyResult {
                        ok: true,
                        mode: "installer_launched".to_string(),
                        should_exit: true,
                        message: "已启动安装程序，应用即将退出以完成更新".to_string(),
                    })
                }
                #[cfg(not(target_os = "windows"))]
                {
                    Err(AppError::Validation(
                        "当前操作系统不支持 Windows 安装包更新".into(),
                    ))
                }
            }

            InstallKind::MacosDmg => {
                #[cfg(target_os = "macos")]
                {
                    std::process::Command::new("open")
                        .arg(&prepared.canonical_path)
                        .spawn()?;
                    Ok(UpdateApplyResult {
                        ok: true,
                        mode: "revealed".to_string(),
                        should_exit: false,
                        message: "已打开更新镜像，请将应用拖入「应用程序」文件夹完成更新"
                            .to_string(),
                    })
                }
                #[cfg(not(target_os = "macos"))]
                {
                    Err(AppError::Validation(
                        "当前操作系统不支持 macOS DMG 更新".into(),
                    ))
                }
            }

            InstallKind::LinuxAppImage | InstallKind::LinuxPackage => {
                #[cfg(all(unix, not(target_os = "macos"), not(target_os = "android")))]
                {
                    if install_kind == InstallKind::LinuxAppImage {
                        use std::os::unix::fs::PermissionsExt;
                        if let Ok(meta) = fs::metadata(&prepared.canonical_path) {
                            let mut perms = meta.permissions();
                            perms.set_mode(perms.mode() | 0o111);
                            let _ = fs::set_permissions(&prepared.canonical_path, perms);
                        }
                        let parent = prepared
                            .canonical_path
                            .parent()
                            .unwrap_or(&prepared.canonical_path);
                        std::process::Command::new("xdg-open")
                            .arg(parent)
                            .spawn()?;
                    } else if std::process::Command::new("xdg-open")
                        .arg(&prepared.canonical_path)
                        .spawn()
                        .is_err()
                    {
                        let parent = prepared
                            .canonical_path
                            .parent()
                            .unwrap_or(&prepared.canonical_path);
                        std::process::Command::new("xdg-open")
                            .arg(parent)
                            .spawn()?;
                    }
                    Ok(UpdateApplyResult {
                        ok: true,
                        mode: "revealed".to_string(),
                        should_exit: false,
                        message: "已打开更新包，请按系统提示完成安装".to_string(),
                    })
                }
                #[cfg(not(all(unix, not(target_os = "macos"), not(target_os = "android"))))]
                {
                    Err(AppError::Validation(
                        "当前操作系统不支持 Linux 更新包".into(),
                    ))
                }
            }

            InstallKind::LinuxCompatPortable => {
                #[cfg(target_os = "linux")]
                {
                    use std::process::Stdio;

                    let current_exe = canonical_display_path(&std::env::current_exe()?);
                    let backup_path = replace_linux_compat_binary(
                        &current_exe,
                        &prepared.canonical_path,
                        &prepared.sha256,
                        prepared.bytes,
                    )?;

                    let pid = std::process::id();
                    if let Err(sh_err) = std::process::Command::new("/bin/sh")
                        .arg("-c")
                        .arg(LINUX_COMPAT_RESTART_SCRIPT)
                        .arg("uoffice-compat-restart")
                        .arg(pid.to_string())
                        .arg(&current_exe)
                        .arg(&backup_path)
                        .arg(&prepared.canonical_path)
                        .stdin(Stdio::null())
                        .stdout(Stdio::null())
                        .stderr(Stdio::null())
                        .spawn()
                    {
                        let _ = fs::rename(&backup_path, &current_exe);
                        return Err(AppError::Io(format!(
                            "启动延迟重启脚本（/bin/sh）失败，已回滚到旧版本: {sh_err}"
                        )));
                    }

                    Ok(UpdateApplyResult {
                        ok: true,
                        mode: "linux_compat_replace".to_string(),
                        should_exit: true,
                        message: "正在应用 Linux 兼容版更新并自动重启应用...".to_string(),
                    })
                }
                #[cfg(not(target_os = "linux"))]
                {
                    Err(AppError::Validation(
                        "当前操作系统不支持 Linux 兼容版单文件替换更新".into(),
                    ))
                }
            }

            InstallKind::AndroidApk => Err(AppError::Validation(
                "Android APK 安装需通过移动端原生安装器完成，当前运行环境不支持".into(),
            )),

            InstallKind::Unknown => Err(AppError::Validation(
                "当前平台不支持应用内直接安装更新，请前往发布页手动下载安装".into(),
            )),
        }
    }
}

// -----------------------------------------------------------------------------
// Unit Tests
// -----------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn semver_compares_stable_prerelease_and_v_prefix() {
        assert!(is_newer_version("0.3.0", "0.3.1"));
        assert!(is_newer_version("v0.3.0", "v0.3.1"));
        assert!(is_newer_version("0.3.0", "v0.3.1-beta.1"));
        assert!(is_newer_version("0.3.1-beta.1", "0.3.1"));
        assert!(is_newer_version("0.3.1-alpha.1", "0.3.1-beta.1"));
        assert!(is_newer_version("0.3.1-beta.2", "0.3.1-beta.10"));
        assert!(is_newer_version("0.3.1-alpha", "0.3.1-alpha.1"));
        assert!(!is_newer_version("0.3.1", "0.3.1"));
        assert!(!is_newer_version("0.3.1", "0.3.1-beta.1"));
        assert!(!is_newer_version("0.3.1", "0.3.0"));
        assert!(!is_newer_version("0.3.1", "v0.3.1+build.123"));
        assert!(SemVer::parse("invalid").is_none());
        assert!(SemVer::parse("v1.2.3-").is_none());
    }

    #[test]
    fn parses_sha256sums_txt_formats() {
        let h1 = "a".repeat(64);
        let h2 = "B".repeat(64);
        let h3 = "0123456789abcdef".repeat(4);
        let text = format!(
            "\u{FEFF}{h1}  Universal-Office_0.3.1_x64-portable.exe\n\
             # comment line\n\
             {h2} *./Universal-Office_0.3.1_x64-setup.exe\n\
             {h3} dist/Universal-Office_0.3.1_aarch64.dmg\n\
             notahash  broken.exe\n\
             \n"
        );
        let map = parse_sha256sums(&text);
        assert_eq!(map.len(), 3);
        assert_eq!(
            map.get("Universal-Office_0.3.1_x64-portable.exe").map(String::as_str),
            Some(h1.as_str())
        );
        assert_eq!(
            map.get("Universal-Office_0.3.1_x64-setup.exe").map(String::as_str),
            Some("b".repeat(64).as_str())
        );
        assert_eq!(
            map.get("Universal-Office_0.3.1_aarch64.dmg").map(String::as_str),
            Some(h3.as_str())
        );
    }

    #[test]
    fn enforces_repo_scoped_entry_and_redirect_hop_allowlist() {
        // Valid repo-scoped entry URLs
        assert!(validate_updater_url(
            "https://market.universaloffice.cc/releases/latest.json",
            false,
            false
        )
        .is_ok());
        assert!(validate_updater_url(
            "https://api.github.com/repos/linyanyuan/universal-office/releases/latest",
            false,
            false
        )
        .is_ok());
        assert!(validate_updater_url(
            "https://github.com/linyanyuan/universal-office/releases/download/v0.3.1/app.exe",
            false,
            true
        )
        .is_ok());
        assert!(validate_updater_url(
            "https://raw.githubusercontent.com/linyanyuan/universal-office/main/README.md",
            false,
            false
        )
        .is_ok());

        // Reject arbitrary GitHub repos / paths outside our repo scope
        assert!(validate_updater_url(
            "https://github.com/attacker/evil-repo/releases/download/v1.0.0/malware.exe",
            false,
            true
        )
        .is_err());
        assert!(validate_updater_url(
            "https://github.com/linyanyuan/universal-office-evil/releases/download/v1.0.0/a.exe",
            false,
            true
        )
        .is_err());
        assert!(validate_updater_url(
            "https://api.github.com/repos/attacker/evil/releases/latest",
            false,
            false
        )
        .is_err());
        assert!(validate_updater_url(
            "https://raw.githubusercontent.com/attacker/evil/main/latest.json",
            false,
            false
        )
        .is_err());
        assert!(validate_updater_url(
            "https://market.universaloffice.cc/other/evil.json",
            false,
            false
        )
        .is_err());
        assert!(validate_updater_url(
            "https://github.com/linyanyuan/universal-office/../../attacker/evil/app.exe",
            false,
            true
        )
        .is_err());
        assert!(validate_updater_url(
            "https://github.com/linyanyuan/universal-office/%2e%2e/evil/app.exe",
            false,
            true
        )
        .is_err());

        // Reject direct entry URLs to objects/release-assets.githubusercontent.com
        assert!(validate_updater_url(
            "https://objects.githubusercontent.com/github-production-release-asset/foo",
            false,
            true
        )
        .is_err());
        assert!(validate_updater_url(
            "https://release-assets.githubusercontent.com/foo",
            false,
            true
        )
        .is_err());

        // Allow objects/release-assets ONLY on redirect hop for asset downloads from github.com
        let gh_asset_url = Url::parse(
            "https://github.com/linyanyuan/universal-office/releases/download/v0.3.1/app.exe",
        )
        .unwrap();
        assert!(validate_redirect_hop(
            &gh_asset_url,
            "https://objects.githubusercontent.com/github-production-release-asset/foo?sig=1",
            true
        )
        .is_ok());
        assert!(validate_redirect_hop(
            &gh_asset_url,
            "https://release-assets.githubusercontent.com/asset/123",
            true
        )
        .is_ok());
        // Allow GitHub-hosted latest.json release download to redirect to release-assets.githubusercontent.com
        let gh_latest_json_url = Url::parse(
            "https://github.com/linyanyuan/universal-office/releases/latest/download/latest.json",
        )
        .unwrap();
        assert!(validate_redirect_hop(
            &gh_latest_json_url,
            "https://release-assets.githubusercontent.com/github-production-release-asset/latest.json?sig=1",
            true
        )
        .is_ok());
        // Reject objects.githubusercontent.com on non-asset metadata redirect
        assert!(validate_redirect_hop(
            &gh_asset_url,
            "https://objects.githubusercontent.com/github-production-release-asset/foo",
            false
        )
        .is_err());
        // Reject redirect from mirror straight to objects.githubusercontent.com
        let mirror_url =
            Url::parse("https://market.universaloffice.cc/releases/app.exe").unwrap();
        assert!(validate_redirect_hop(
            &mirror_url,
            "https://objects.githubusercontent.com/github-production-release-asset/foo",
            true
        )
        .is_err());
        // Reject redirect to evil host or HTTP downgrade
        assert!(validate_redirect_hop(&gh_asset_url, "https://evil.com/payload.exe", true).is_err());
        assert!(validate_redirect_hop(
            &gh_asset_url,
            "http://objects.githubusercontent.com/foo",
            true
        )
        .is_err());

        // Reject HTTP, untrusted hosts, subdomains, credentials, non-443 ports, control chars
        assert!(validate_updater_url(
            "http://market.universaloffice.cc/releases/latest.json",
            false,
            false
        )
        .is_err());
        assert!(validate_updater_url("https://evil.com/latest.json", false, false).is_err());
        assert!(validate_updater_url("https://github.com.evil.com/foo", false, false).is_err());
        assert!(validate_updater_url(
            "https://user:pass@github.com/linyanyuan/universal-office/releases/tag/v1.0.0",
            false,
            false
        )
        .is_err());
        assert!(validate_updater_url(
            "https://github.com:8443/linyanyuan/universal-office/releases/tag/v1.0.0",
            false,
            false
        )
        .is_err());
        assert!(validate_updater_url(
            "https://github.com/linyanyuan/universal-office/foo\r\nbar",
            false,
            false
        )
        .is_err());
        assert!(validate_updater_url(
            "https://github.com/linyanyuan/universal-office/foo bar",
            false,
            false
        )
        .is_err());
        assert!(validate_updater_url("file:///C:/Windows/System32/calc.exe", false, false).is_err());
    }

    #[test]
    fn selects_recommended_assets_by_install_kind_and_arch() {
        let mk = |name: &str| UpdateAssetInfo {
            name: name.to_string(),
            download_url: format!("https://github.com/linyanyuan/universal-office/releases/download/v0.3.1/{name}"),
            size: 1024,
            sha256: None,
        };

        let all_assets = vec![
            mk("SHA256SUMS.txt"),
            mk("latest.json"),
            mk("Universal-Office_0.3.1_x64-portable.exe"),
            mk("Universal-Office_0.3.1_x64-setup.exe"),
            mk("Universal-Office_0.3.1_x64_en-US.msi"),
            mk("Universal-Office_0.3.1_aarch64.dmg"),
            mk("Universal-Office_0.3.1_x64.dmg"),
            mk("Universal-Office_0.3.1_amd64.AppImage"),
            mk("Universal-Office_0.3.1_amd64.deb"),
            mk("Universal-Office_0.3.1-1.x86_64.rpm"),
            mk("Universal-Office_0.3.1_aarch64.AppImage"),
            mk("Universal-Office_0.3.1_arm64.deb"),
            mk("Universal-Office_0.3.1_android-universal.apk"),
            mk("Universal-Office_0.3.1_android-arm64.apk"),
            mk("Universal-Office_0.3.1_android-x86_64.apk"),
        ];

        assert_eq!(
            select_recommended_asset(&all_assets, InstallKind::WindowsPortable, "x86_64")
                .map(|a| a.name),
            Some("Universal-Office_0.3.1_x64-portable.exe".to_string())
        );
        assert_eq!(
            select_recommended_asset(&all_assets, InstallKind::WindowsInstaller, "x86_64")
                .map(|a| a.name),
            Some("Universal-Office_0.3.1_x64-setup.exe".to_string())
        );
        assert_eq!(
            select_recommended_asset(&all_assets, InstallKind::MacosDmg, "aarch64")
                .map(|a| a.name),
            Some("Universal-Office_0.3.1_aarch64.dmg".to_string())
        );
        assert_eq!(
            select_recommended_asset(&all_assets, InstallKind::MacosDmg, "x86_64")
                .map(|a| a.name),
            Some("Universal-Office_0.3.1_x64.dmg".to_string())
        );
        assert_eq!(
            select_recommended_asset(&all_assets, InstallKind::LinuxAppImage, "x86_64")
                .map(|a| a.name),
            Some("Universal-Office_0.3.1_amd64.AppImage".to_string())
        );
        assert_eq!(
            select_recommended_asset(&all_assets, InstallKind::LinuxAppImage, "aarch64")
                .map(|a| a.name),
            Some("Universal-Office_0.3.1_aarch64.AppImage".to_string())
        );
        assert_eq!(
            select_recommended_asset(&all_assets, InstallKind::LinuxPackage, "x86_64")
                .map(|a| a.name),
            Some("Universal-Office_0.3.1_amd64.deb".to_string())
        );
        assert_eq!(
            select_recommended_asset(&all_assets, InstallKind::LinuxPackage, "aarch64")
                .map(|a| a.name),
            Some("Universal-Office_0.3.1_arm64.deb".to_string())
        );
        assert_eq!(
            select_recommended_asset(&all_assets, InstallKind::AndroidApk, "aarch64")
                .map(|a| a.name),
            Some("Universal-Office_0.3.1_android-arm64.apk".to_string())
        );
        assert_eq!(
            select_recommended_asset(&all_assets, InstallKind::AndroidApk, "x86_64")
                .map(|a| a.name),
            Some("Universal-Office_0.3.1_android-x86_64.apk".to_string())
        );
        assert!(select_recommended_asset(&all_assets, InstallKind::Unknown, "x86_64").is_none());

        // WindowsPortable falls back to setup.exe / .msi when portable is absent
        let no_portable = vec![mk("Universal-Office_0.3.1_x64_en-US.msi")];
        assert_eq!(
            select_recommended_asset(&no_portable, InstallKind::WindowsPortable, "x86_64")
                .map(|a| a.name),
            Some("Universal-Office_0.3.1_x64_en-US.msi".to_string())
        );

        // AndroidApk falls back to universal when arm64 is absent
        let only_universal = vec![mk("Universal-Office_0.3.1_android-universal.apk")];
        assert_eq!(
            select_recommended_asset(&only_universal, InstallKind::AndroidApk, "aarch64")
                .map(|a| a.name),
            Some("Universal-Office_0.3.1_android-universal.apk".to_string())
        );
    }

    #[test]
    fn sanitizes_update_filenames_strictly() {
        assert_eq!(
            sanitize_update_filename("Universal-Office_0.3.1_x64-portable.exe").unwrap(),
            "Universal-Office_0.3.1_x64-portable.exe"
        );
        let traversal = sanitize_update_filename("../../evil\\path/app.exe").unwrap();
        assert!(!traversal.contains(".."));
        assert!(!traversal.contains('/'));
        assert!(!traversal.contains('\\'));
        assert!(traversal.ends_with("app.exe"));

        let ctrl = sanitize_update_filename("app\r\n\x00name.dmg").unwrap();
        assert!(!ctrl.chars().any(|c| c.is_control()));

        assert_eq!(sanitize_update_filename("CON.exe").unwrap(), "uoffice_CON.exe");
        assert!(sanitize_update_filename("   ").is_err());
        assert!(sanitize_update_filename("...").is_err());
    }

    #[test]
    fn classifies_windows_install_modes() {
        let pf = Path::new(r"C:\Program Files");
        let pf86 = Path::new(r"C:\Program Files (x86)");

        assert_eq!(
            classify_windows_install(
                Path::new(r"D:\Apps\UniversalOffice\universal-office.exe"),
                Some(pf),
                Some(pf86),
                false,
                true
            ),
            InstallKind::WindowsPortable
        );
        assert_eq!(
            classify_windows_install(
                Path::new(r"D:\Apps\UniversalOffice\universal-office.exe"),
                Some(pf),
                Some(pf86),
                true,
                true
            ),
            InstallKind::WindowsInstaller
        );
        assert_eq!(
            classify_windows_install(
                Path::new(r"C:\Program Files\Universal Office\universal-office.exe"),
                Some(pf),
                Some(pf86),
                false,
                true
            ),
            InstallKind::WindowsInstaller
        );
        assert_eq!(
            classify_windows_install(
                Path::new(r"D:\Locked\universal-office.exe"),
                Some(pf),
                Some(pf86),
                false,
                false
            ),
            InstallKind::WindowsInstaller
        );
    }

    #[test]
    fn static_windows_portable_script_is_parameterized_and_hardened() {
        // Script must be purely static with explicit typed params and zero interpolated paths
        assert!(WINDOWS_PORTABLE_APPLY_SCRIPT.contains("[int]$TargetPid"));
        assert!(WINDOWS_PORTABLE_APPLY_SCRIPT.contains("[string]$CurrentExe"));
        assert!(WINDOWS_PORTABLE_APPLY_SCRIPT.contains("[string]$NewExe"));
        // Staged copy on target volume happens BEFORE touching $CurrentExe
        let stage_copy = "[System.IO.File]::Copy($NewExe, $stagedExe, $true)";
        let move_backup = "[System.IO.File]::Move($CurrentExe, $backupExe)";
        let move_staged = "[System.IO.File]::Move($stagedExe, $CurrentExe)";
        assert!(WINDOWS_PORTABLE_APPLY_SCRIPT.contains(r#"$stagedExe = "$CurrentExe.new""#));
        let stage_idx = WINDOWS_PORTABLE_APPLY_SCRIPT
            .find(stage_copy)
            .expect("missing staged copy");
        let backup_idx = WINDOWS_PORTABLE_APPLY_SCRIPT
            .find(move_backup)
            .expect("missing backup move");
        let apply_idx = WINDOWS_PORTABLE_APPLY_SCRIPT
            .find(move_staged)
            .expect("missing staged move to current");
        assert!(stage_idx < backup_idx);
        assert!(backup_idx < apply_idx);
        // Must delete any partial $CurrentExe before restoring $backupExe on move failure
        assert!(WINDOWS_PORTABLE_APPLY_SCRIPT.contains("[System.IO.File]::Delete($CurrentExe)"));
        assert!(WINDOWS_PORTABLE_APPLY_SCRIPT.contains("[System.IO.File]::Move($backupExe, $CurrentExe)"));
        assert!(WINDOWS_PORTABLE_APPLY_SCRIPT.contains("elseif ($appliedNew -and -not $launched)"));
        assert!(WINDOWS_PORTABLE_APPLY_SCRIPT.contains("Start-Process -FilePath $CurrentExe -WorkingDirectory $workDir"));
        assert!(WINDOWS_PORTABLE_APPLY_SCRIPT.contains("[System.IO.Path]::GetDirectoryName($CurrentExe)"));
        assert!(WINDOWS_PORTABLE_APPLY_SCRIPT.contains("try {"));
        assert!(WINDOWS_PORTABLE_APPLY_SCRIPT.contains("} finally {"));
        assert!(WINDOWS_PORTABLE_APPLY_SCRIPT.contains("[System.IO.File]::Delete($stagedExe)"));
        assert!(WINDOWS_PORTABLE_APPLY_SCRIPT.contains("[System.IO.File]::Delete($backupExe)"));
        // PowerShell 3.0+ ($PSCommandPath) with PowerShell 2.0 ($MyInvocation.MyCommand.Path) fallback
        assert!(WINDOWS_PORTABLE_APPLY_SCRIPT.contains(
            "$scriptSelf = if ($PSCommandPath) { $PSCommandPath } else { $MyInvocation.MyCommand.Path }"
        ));
        assert!(WINDOWS_PORTABLE_APPLY_SCRIPT.contains("[System.IO.File]::Delete($scriptSelf)"));
        // Must NOT use wildcard-vulnerable Move-Item or Remove-Item
        assert!(!WINDOWS_PORTABLE_APPLY_SCRIPT.contains("Move-Item"));
        assert!(!WINDOWS_PORTABLE_APPLY_SCRIPT.contains("Remove-Item"));

        // System executables resolve via absolute SystemRoot path
        let ps = resolve_windows_system_exe(r"System32\WindowsPowerShell\v1.0\powershell.exe");
        assert!(ps.is_absolute());
        assert!(ps.to_string_lossy().to_ascii_lowercase().ends_with("powershell.exe"));

        let msi = resolve_windows_system_exe(r"System32\msiexec.exe");
        assert!(msi.is_absolute());
        assert!(msi.to_string_lossy().to_ascii_lowercase().ends_with("msiexec.exe"));
    }

    #[test]
    fn validates_windows_arg_paths_against_control_chars() {
        assert!(
            validate_windows_arg_path(Path::new(r"C:\Apps\Universal Office\universal-office.exe"))
                .is_ok()
        );
        assert!(validate_windows_arg_path(Path::new("")).is_err());
        assert!(validate_windows_arg_path(Path::new("C:\\Apps\\bad\0path.exe")).is_err());
        assert!(validate_windows_arg_path(Path::new("C:\\Apps\\bad\npath.exe")).is_err());
        assert!(validate_windows_arg_path(Path::new("C:\\Apps\\bad\rpath.exe")).is_err());
        assert!(validate_windows_arg_path(Path::new("C:\\Apps\\bad\x1bpath.exe")).is_err());
    }

    #[test]
    fn derives_prerelease_from_semver_for_mirror_and_github() {
        let mirror_json = serde_json::json!({
            "version": "0.4.0-beta.1",
            "tag": "v0.4.0-beta.1",
            "prerelease": false,
            "publishedAt": "2026-04-01T00:00:00Z",
            "notes": "beta notes",
            "assets": []
        });
        let mirror_rel = parse_mirror_release(mirror_json.to_string().as_bytes()).unwrap();
        assert!(mirror_rel.prerelease);

        let gh_payload = GithubReleasePayload {
            tag_name: "v0.4.0-rc.2".into(),
            draft: false,
            prerelease: false,
            published_at: Some("2026-04-01T00:00:00Z".into()),
            body: Some("rc notes".into()),
            html_url: None,
            assets: vec![],
        };
        let gh_rel = convert_github_release(gh_payload).unwrap();
        assert!(gh_rel.prerelease);
    }

    #[test]
    fn fail_closed_when_sha256sums_published_but_unreadable_or_missing() {
        let asset_url =
            "https://github.com/linyanyuan/universal-office/releases/download/v0.3.1/Universal-Office_0.3.1_x64-portable.exe";
        let mk_assets = || {
            vec![UpdateAssetInfo {
                name: "Universal-Office_0.3.1_x64-portable.exe".into(),
                download_url: asset_url.into(),
                size: 1024,
                sha256: None,
            }]
        };

        // Case 1: SHA256SUMS.txt published, fetch failed (None) -> fail closed
        let mut assets = mk_assets();
        let mut rec = Some(assets[0].clone());
        let (records, can_apply) = resolve_release_checksums_and_records(
            &mut assets,
            &mut rec,
            InstallKind::WindowsPortable,
            true,
            None,
        );
        assert!(!can_apply);
        assert!(rec.as_ref().unwrap().sha256.is_none());
        assert!(records[0].1.requires_sha256);
        assert!(records[0].1.sha256.is_none());

        // Case 2: SHA256SUMS.txt fetched, but recommended asset missing -> fail closed
        let mut assets = mk_assets();
        let mut rec = Some(assets[0].clone());
        let other_sums = HashMap::from([(
            "other.exe".to_string(),
            "a".repeat(64),
        )]);
        let (records, can_apply) = resolve_release_checksums_and_records(
            &mut assets,
            &mut rec,
            InstallKind::WindowsPortable,
            true,
            Some(&other_sums),
        );
        assert!(!can_apply);
        assert!(rec.as_ref().unwrap().sha256.is_none());
        assert!(records[0].1.requires_sha256);

        // Case 3: SHA256SUMS.txt fetched and matches -> verified & allowed
        let mut assets = mk_assets();
        let mut rec = Some(assets[0].clone());
        let good_hash = "b".repeat(64);
        let good_sums = HashMap::from([(
            "Universal-Office_0.3.1_x64-portable.exe".to_string(),
            good_hash.clone(),
        )]);
        let (records, can_apply) = resolve_release_checksums_and_records(
            &mut assets,
            &mut rec,
            InstallKind::WindowsPortable,
            true,
            Some(&good_sums),
        );
        assert!(can_apply);
        assert_eq!(rec.as_ref().unwrap().sha256.as_deref(), Some(good_hash.as_str()));
        assert!(records[0].1.requires_sha256);
        assert_eq!(records[0].1.sha256.as_deref(), Some(good_hash.as_str()));
    }

    #[tokio::test]
    async fn download_update_rejects_unchecked_urls_and_fail_closed_assets() {
        let tmp_dir = std::env::temp_dir().join(format!(
            "uoffice-updater-dl-test-{}",
            uuid::Uuid::new_v4().simple()
        ));
        let updater = AppUpdater::new(tmp_dir.clone());
        let valid_url =
            "https://github.com/linyanyuan/universal-office/releases/download/v0.3.1/Universal-Office_0.3.1_x64-portable.exe";

        // 1. Rejects URL not present in checked_assets
        let err = updater
            .download_update(
                "dl-1".into(),
                valid_url.into(),
                "Universal-Office_0.3.1_x64-portable.exe".into(),
                None,
                |_| {},
            )
            .await
            .unwrap_err();
        assert!(matches!(err, AppError::PermissionDenied(_)));

        // 2. Rejects fail-closed asset (requires_sha256=true, sha256=None)
        updater.checked_assets.lock().unwrap().insert(
            valid_url.to_string(),
            CheckedAssetRecord {
                name: "Universal-Office_0.3.1_x64-portable.exe".into(),
                sha256: None,
                requires_sha256: true,
                install_kind: InstallKind::WindowsPortable,
            },
        );
        let err = updater
            .download_update(
                "dl-2".into(),
                valid_url.into(),
                "Universal-Office_0.3.1_x64-portable.exe".into(),
                Some("a".repeat(64)),
                |_| {},
            )
            .await
            .unwrap_err();
        assert!(matches!(err, AppError::Validation(_)));

        // 3. Rejects mismatched caller sha256 when cached sha256 is present
        updater.checked_assets.lock().unwrap().insert(
            valid_url.to_string(),
            CheckedAssetRecord {
                name: "Universal-Office_0.3.1_x64-portable.exe".into(),
                sha256: Some("a".repeat(64)),
                requires_sha256: true,
                install_kind: InstallKind::WindowsPortable,
            },
        );
        let err = updater
            .download_update(
                "dl-3".into(),
                valid_url.into(),
                "Universal-Office_0.3.1_x64-portable.exe".into(),
                Some("b".repeat(64)),
                |_| {},
            )
            .await
            .unwrap_err();
        assert!(matches!(err, AppError::Validation(_)));

        let _ = fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn part_file_guard_removes_on_drop_unless_disarmed() {
        let tmp_dir = std::env::temp_dir().join(format!(
            "uoffice-part-guard-{}",
            uuid::Uuid::new_v4().simple()
        ));
        fs::create_dir_all(&tmp_dir).unwrap();

        let p1 = tmp_dir.join("a.part");
        fs::write(&p1, b"temp").unwrap();
        {
            let _guard = PartFileGuard::new(p1.clone());
        }
        assert!(!p1.exists());

        let p2 = tmp_dir.join("b.part");
        fs::write(&p2, b"keep").unwrap();
        {
            let mut guard = PartFileGuard::new(p2.clone());
            guard.disarm();
        }
        assert!(p2.exists());

        let _ = fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn channel_parsing_and_can_apply_in_app() {
        assert_eq!(UpdateChannel::parse_opt(None).unwrap(), UpdateChannel::Stable);
        assert_eq!(UpdateChannel::parse_opt(Some("stable")).unwrap(), UpdateChannel::Stable);
        assert_eq!(
            UpdateChannel::parse_opt(Some("Prerelease")).unwrap(),
            UpdateChannel::Prerelease
        );
        assert!(UpdateChannel::parse_opt(Some("nightly")).is_err());

        let asset = Some(UpdateAssetInfo {
            name: "app.exe".into(),
            download_url: "https://github.com/a/b".into(),
            size: 1,
            sha256: None,
        });
        assert!(can_apply_in_app(InstallKind::WindowsPortable, &asset));
        assert!(can_apply_in_app(InstallKind::MacosDmg, &asset));
        assert!(can_apply_in_app(InstallKind::AndroidApk, &asset));
        assert!(!can_apply_in_app(InstallKind::Unknown, &asset));
        assert!(!can_apply_in_app(InstallKind::WindowsPortable, &None));
    }

    #[test]
    fn resolve_downloaded_install_kind_handles_portable_installer_fallback() {
        assert_eq!(
            resolve_downloaded_install_kind(
                InstallKind::WindowsPortable,
                "Universal-Office_0.3.1_x64-portable.exe"
            ),
            InstallKind::WindowsPortable
        );
        assert_eq!(
            resolve_downloaded_install_kind(
                InstallKind::WindowsPortable,
                "Universal-Office_0.3.1_x64-setup.exe"
            ),
            InstallKind::WindowsInstaller
        );
        assert_eq!(
            resolve_downloaded_install_kind(
                InstallKind::WindowsPortable,
                "Universal-Office_0.3.1_x64_en-US.msi"
            ),
            InstallKind::WindowsInstaller
        );
        assert_eq!(
            resolve_downloaded_install_kind(
                InstallKind::LinuxPackage,
                "Universal-Office_0.3.1_amd64.AppImage"
            ),
            InstallKind::LinuxAppImage
        );
        assert_eq!(
            resolve_downloaded_install_kind(
                InstallKind::LinuxPackage,
                "Universal-Office_0.3.1_amd64.deb"
            ),
            InstallKind::LinuxPackage
        );
    }

    #[test]
    fn locked_contracts_serialize_with_exact_case() {
        let kind_json = serde_json::to_string(&InstallKind::WindowsPortable).unwrap();
        assert_eq!(kind_json, "\"windows_portable\"");

        let channel_json = serde_json::to_string(&UpdateChannel::Prerelease).unwrap();
        assert_eq!(channel_json, "\"prerelease\"");

        let check = UpdateCheckResult {
            current_version: "0.3.0".into(),
            latest_version: "0.3.1".into(),
            tag_name: "v0.3.1".into(),
            has_update: true,
            prerelease: false,
            published_at: "2026-04-01T00:00:00Z".into(),
            release_notes: "notes".into(),
            release_url: "https://github.com/linyanyuan/universal-office/releases/tag/v0.3.1".into(),
            source: "mirror".into(),
            install_kind: InstallKind::WindowsPortable,
            recommended_asset: Some(UpdateAssetInfo {
                name: "app.exe".into(),
                download_url: "https://github.com/a/b".into(),
                size: 42,
                sha256: Some("a".repeat(64)),
            }),
            can_in_app_apply: true,
            checked_at: 123456,
        };
        let v = serde_json::to_value(&check).unwrap();
        for key in [
            "currentVersion",
            "latestVersion",
            "tagName",
            "hasUpdate",
            "prerelease",
            "publishedAt",
            "releaseNotes",
            "releaseUrl",
            "source",
            "installKind",
            "recommendedAsset",
            "canInAppApply",
            "checkedAt",
        ] {
            assert!(v.get(key).is_some(), "missing key {key}");
        }
        assert!(v["recommendedAsset"].get("downloadUrl").is_some());
    }

    #[test]
    fn apply_update_rejects_unverified_tampered_and_invalid_magic_files() {
        let tmp_dir = std::env::temp_dir().join(format!(
            "uoffice-updater-test-{}",
            uuid::Uuid::new_v4().simple()
        ));
        let updates_dir = tmp_dir.join("updates");
        fs::create_dir_all(&updates_dir).unwrap();
        let storage = Storage::new(&tmp_dir).unwrap();
        let updater = AppUpdater::new(tmp_dir.clone());

        // Relative path rejected
        assert!(updater
            .apply_update(&storage, "updates/app.exe", InstallKind::WindowsPortable)
            .is_err());

        // File outside updates dir rejected
        let outside_file = tmp_dir.join("outside.exe");
        fs::write(&outside_file, b"MZdummy").unwrap();
        assert!(updater
            .apply_update(
                &storage,
                &outside_file.to_string_lossy(),
                InstallKind::WindowsPortable
            )
            .is_err());

        // File inside updates dir but NOT in verified_downloads rejected
        let unverified_file = updates_dir.join("unverified.exe");
        fs::write(&unverified_file, b"MZdummy").unwrap();
        assert!(updater
            .apply_update(
                &storage,
                &unverified_file.to_string_lossy(),
                InstallKind::WindowsPortable
            )
            .is_err());

        // TOCTOU tampering: register valid hash, then mutate file on disk -> rejected!
        let tampered_file = updates_dir.join("tampered.exe");
        let orig_bytes = b"MZoriginal-payload";
        fs::write(&tampered_file, orig_bytes).unwrap();
        let orig_canon = canonical_display_path(&tampered_file);
        let orig_sha = hex::encode(Sha256::digest(orig_bytes));
        updater.verified_downloads.lock().unwrap().insert(
            normalize_for_compare(&orig_canon),
            VerifiedDownloadRecord {
                install_kind: InstallKind::WindowsPortable,
                sha256_actual: orig_sha,
                bytes: orig_bytes.len() as u64,
                sha256_verified: true,
            },
        );
        // Mutate bytes on disk after verification (same length!)
        fs::write(&tampered_file, b"MZtampered-payload").unwrap();
        let err = updater
            .apply_update(
                &storage,
                &orig_canon.to_string_lossy(),
                InstallKind::WindowsPortable,
            )
            .unwrap_err();
        assert!(matches!(err, AppError::Validation(_)));

        // Non-MZ PE header rejected for WindowsPortable even with matching hash
        let bad_magic = updates_dir.join("not-a-pe.exe");
        let html_bytes = b"<html>error page</html>";
        fs::write(&bad_magic, html_bytes).unwrap();
        let bad_canon = canonical_display_path(&bad_magic);
        updater.verified_downloads.lock().unwrap().insert(
            normalize_for_compare(&bad_canon),
            VerifiedDownloadRecord {
                install_kind: InstallKind::WindowsPortable,
                sha256_actual: hex::encode(Sha256::digest(html_bytes)),
                bytes: html_bytes.len() as u64,
                sha256_verified: true,
            },
        );
        let err = updater
            .apply_update(
                &storage,
                &bad_canon.to_string_lossy(),
                InstallKind::WindowsPortable,
            )
            .unwrap_err();
        assert!(matches!(err, AppError::Validation(_)));

        // Non-.exe extension rejected for WindowsPortable
        let wrong_ext = updates_dir.join("not-exe.bat");
        let mz_bytes = b"MZfake-batch";
        fs::write(&wrong_ext, mz_bytes).unwrap();
        let wrong_canon = canonical_display_path(&wrong_ext);
        updater.verified_downloads.lock().unwrap().insert(
            normalize_for_compare(&wrong_canon),
            VerifiedDownloadRecord {
                install_kind: InstallKind::WindowsPortable,
                sha256_actual: hex::encode(Sha256::digest(mz_bytes)),
                bytes: mz_bytes.len() as u64,
                sha256_verified: true,
            },
        );
        let err = updater
            .apply_update(
                &storage,
                &wrong_canon.to_string_lossy(),
                InstallKind::WindowsPortable,
            )
            .unwrap_err();
        assert!(matches!(err, AppError::Validation(_)));

        // Valid Android APK (PK\x03\x04 magic + .apk ext + verified hash) passes prepare_android_apk_update
        let valid_apk = updates_dir.join("Universal-Office_0.3.4_android-arm64.apk");
        let apk_bytes = b"PK\x03\x04dummy-apk-zip-payload";
        fs::write(&valid_apk, apk_bytes).unwrap();
        let apk_canon = canonical_display_path(&valid_apk);
        updater.verified_downloads.lock().unwrap().insert(
            normalize_for_compare(&apk_canon),
            VerifiedDownloadRecord {
                install_kind: InstallKind::AndroidApk,
                sha256_actual: hex::encode(Sha256::digest(apk_bytes)),
                bytes: apk_bytes.len() as u64,
                sha256_verified: true,
            },
        );
        let prepared_apk = updater
            .prepare_android_apk_update(&storage, &apk_canon.to_string_lossy())
            .expect("valid verified APK should pass preparation");
        assert_eq!(
            normalize_for_compare(&prepared_apk),
            normalize_for_compare(&apk_canon)
        );

        // Non-ZIP magic rejected for AndroidApk
        let bad_apk = updates_dir.join("corrupted.apk");
        let bad_apk_bytes = b"<html>404 not found</html>";
        fs::write(&bad_apk, bad_apk_bytes).unwrap();
        let bad_apk_canon = canonical_display_path(&bad_apk);
        updater.verified_downloads.lock().unwrap().insert(
            normalize_for_compare(&bad_apk_canon),
            VerifiedDownloadRecord {
                install_kind: InstallKind::AndroidApk,
                sha256_actual: hex::encode(Sha256::digest(bad_apk_bytes)),
                bytes: bad_apk_bytes.len() as u64,
                sha256_verified: true,
            },
        );
        let err = updater
            .prepare_android_apk_update(&storage, &bad_apk_canon.to_string_lossy())
            .unwrap_err();
        assert!(matches!(err, AppError::Validation(_)));

        // Wrong extension rejected for AndroidApk even with PK\x03\x04 magic
        let wrong_apk_ext = updates_dir.join("archive.zip");
        fs::write(&wrong_apk_ext, apk_bytes).unwrap();
        let wrong_apk_canon = canonical_display_path(&wrong_apk_ext);
        updater.verified_downloads.lock().unwrap().insert(
            normalize_for_compare(&wrong_apk_canon),
            VerifiedDownloadRecord {
                install_kind: InstallKind::AndroidApk,
                sha256_actual: hex::encode(Sha256::digest(apk_bytes)),
                bytes: apk_bytes.len() as u64,
                sha256_verified: true,
            },
        );
        let err = updater
            .prepare_android_apk_update(&storage, &wrong_apk_canon.to_string_lossy())
            .unwrap_err();
        assert!(matches!(err, AppError::Validation(_)));

        // Non-.dmg extension rejected for MacosDmg
        let wrong_dmg = updates_dir.join("bad.pkg");
        let dmg_bytes = b"dummy-data";
        fs::write(&wrong_dmg, dmg_bytes).unwrap();
        let dmg_canon = canonical_display_path(&wrong_dmg);
        updater.verified_downloads.lock().unwrap().insert(
            normalize_for_compare(&dmg_canon),
            VerifiedDownloadRecord {
                install_kind: InstallKind::MacosDmg,
                sha256_actual: hex::encode(Sha256::digest(dmg_bytes)),
                bytes: dmg_bytes.len() as u64,
                sha256_verified: true,
            },
        );
        let err = updater
            .apply_update(&storage, &dmg_canon.to_string_lossy(), InstallKind::MacosDmg)
            .unwrap_err();
        assert!(matches!(err, AppError::Validation(_)));

        let _ = fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn compat_install_kinds_serialize_and_parse_override() {
        assert_eq!(
            serde_json::to_string(&InstallKind::WindowsWin7Portable).unwrap(),
            "\"windows_win7_portable\""
        );
        assert_eq!(
            serde_json::to_string(&InstallKind::LinuxCompatPortable).unwrap(),
            "\"linux_compat_portable\""
        );

        assert_eq!(
            parse_compat_shell_kind_override(Some("win7_portable")),
            Some(InstallKind::WindowsWin7Portable)
        );
        assert_eq!(
            parse_compat_shell_kind_override(Some("  WINDOWS_WIN7_PORTABLE  ")),
            Some(InstallKind::WindowsWin7Portable)
        );
        assert_eq!(
            parse_compat_shell_kind_override(Some("linux_compat")),
            Some(InstallKind::LinuxCompatPortable)
        );
        assert_eq!(
            parse_compat_shell_kind_override(Some("linux_compat_portable")),
            Some(InstallKind::LinuxCompatPortable)
        );
        assert_eq!(parse_compat_shell_kind_override(Some("")), None);
        assert_eq!(parse_compat_shell_kind_override(Some("unknown")), None);
        assert_eq!(parse_compat_shell_kind_override(None), None);
    }

    #[test]
    fn detects_compat_install_kinds_by_exe_name() {
        let pf = Path::new(r"C:\Program Files");
        let pf86 = Path::new(r"C:\Program Files (x86)");

        assert_eq!(
            classify_windows_install(
                Path::new(r"D:\Apps\Universal-Office_0.3.8_win7-x64-compat.exe"),
                Some(pf),
                Some(pf86),
                false,
                true
            ),
            InstallKind::WindowsWin7Portable
        );
        assert_eq!(
            classify_windows_install(
                Path::new(r"D:\Apps\Universal-Office_0.3.8_win7-x64-portable.exe"),
                Some(pf),
                Some(pf86),
                false,
                true
            ),
            InstallKind::WindowsWin7Portable
        );
        assert_eq!(
            classify_windows_install(
                Path::new(r"D:\Apps\office-compat-shell.exe"),
                Some(pf),
                Some(pf86),
                false,
                true
            ),
            InstallKind::WindowsWin7Portable
        );
        // Folder name containing "win7" or "compat" must NOT misclassify a standard exe
        assert_eq!(
            classify_windows_install(
                Path::new(r"D:\win7-compat\universal-office.exe"),
                Some(pf),
                Some(pf86),
                false,
                true
            ),
            InstallKind::WindowsPortable
        );

        // Linux detection
        assert_eq!(
            classify_linux_install(
                Some(Path::new("/home/user/.local/bin/Universal-Office_0.3.8_linux-amd64-compat")),
                false
            ),
            InstallKind::LinuxCompatPortable
        );
        assert_eq!(
            classify_linux_install(
                Some(Path::new("/home/user/.local/bin/office-compat-shell")),
                false
            ),
            InstallKind::LinuxCompatPortable
        );
        assert_eq!(
            classify_linux_install(Some(Path::new("/usr/bin/universal-office")), false),
            InstallKind::LinuxPackage
        );
        assert_eq!(
            classify_linux_install(
                Some(Path::new("/tmp/compat/universal-office")),
                false
            ),
            InstallKind::LinuxPackage
        );
        assert_eq!(
            classify_linux_install(
                Some(Path::new("/tmp/.mount_uoffice/usr/bin/universal-office")),
                true
            ),
            InstallKind::LinuxAppImage
        );
    }

    #[test]
    fn select_recommended_asset_isolates_compat_and_supports_loongarch64() {
        let mk = |name: &str| UpdateAssetInfo {
            name: name.to_string(),
            download_url: format!(
                "https://github.com/linyanyuan/universal-office/releases/download/v0.3.8/{name}"
            ),
            size: 1024,
            sha256: None,
        };

        // Put compat assets BEFORE standard assets to prove exclusion works regardless of ordering.
        let mixed_assets = vec![
            mk("SHA256SUMS.txt"),
            mk("Universal-Office_0.3.8_win7-x64-compat.exe"),
            mk("Universal-Office_0.3.8_win7-x64-portable.exe"),
            mk("Universal-Office_0.3.8_win7-x64-full.zip"),
            mk("Universal-Office_0.3.8_win7-x64-bundle.exe"),
            mk("Universal-Office_0.3.8_x64-compat-setup.exe"),
            mk("Universal-Office_0.3.8_x64-compat.msi"),
            mk("Universal-Office_0.3.8_x64-portable.exe"),
            mk("Universal-Office_0.3.8_x64-setup.exe"),
            mk("Universal-Office_0.3.8_x64_en-US.msi"),
            mk("Universal-Office_0.3.8_linux-amd64-compat.deb"),
            mk("Universal-Office_0.3.8_linux-arm64-compat.deb"),
            mk("Universal-Office_0.3.8_linux-loongarch64-compat.deb"),
            mk("Universal-Office_0.3.8_linux-amd64-compat.tar.gz"),
            mk("Universal-Office_0.3.8_linux-amd64-compat"),
            mk("Universal-Office_0.3.8_linux-arm64-compat"),
            mk("Universal-Office_0.3.8_linux-loongarch64-compat"),
            mk("Universal-Office_0.3.8_amd64.deb"),
            mk("Universal-Office_0.3.8_arm64.deb"),
            mk("Universal-Office_0.3.8_loongarch64.deb"),
            mk("Universal-Office_0.3.8-1.x86_64.rpm"),
        ];

        // Legacy v0.3.6 WindowsPortable matcher (no !contains("win7")) must NEVER match win7-x64-compat.exe
        let new_win7_name = "Universal-Office_0.3.8_win7-x64-compat.exe".to_ascii_lowercase();
        assert!(!(new_win7_name.ends_with(".exe") && new_win7_name.contains("portable")));

        // WindowsPortable MUST skip win7/compat assets and pick standard x64-portable.exe
        assert_eq!(
            select_recommended_asset(&mixed_assets, InstallKind::WindowsPortable, "x86_64")
                .map(|a| a.name),
            Some("Universal-Office_0.3.8_x64-portable.exe".to_string())
        );

        // WindowsInstaller MUST skip compat setup/msi and pick standard x64-setup.exe
        assert_eq!(
            select_recommended_asset(&mixed_assets, InstallKind::WindowsInstaller, "x86_64")
                .map(|a| a.name),
            Some("Universal-Office_0.3.8_x64-setup.exe".to_string())
        );

        // Even when standard portable is absent, WindowsPortable must NOT pick win7-x64-compat.exe or win7-x64-portable.exe
        let only_win7_and_setup = vec![
            mk("Universal-Office_0.3.8_win7-x64-compat.exe"),
            mk("Universal-Office_0.3.8_win7-x64-portable.exe"),
            mk("Universal-Office_0.3.8_x64-compat-setup.exe"),
            mk("Universal-Office_0.3.8_x64-setup.exe"),
        ];
        assert_eq!(
            select_recommended_asset(&only_win7_and_setup, InstallKind::WindowsPortable, "x86_64")
                .map(|a| a.name),
            Some("Universal-Office_0.3.8_x64-setup.exe".to_string())
        );

        // WindowsWin7Portable prefers win7-x64-compat.exe over legacy win7-x64-portable.exe regardless of order
        let legacy_before_new = vec![
            mk("Universal-Office_0.3.8_win7-x64-portable.exe"),
            mk("Universal-Office_0.3.8_win7-x64-compat.exe"),
        ];
        assert_eq!(
            select_recommended_asset(&legacy_before_new, InstallKind::WindowsWin7Portable, "x86_64")
                .map(|a| a.name),
            Some("Universal-Office_0.3.8_win7-x64-compat.exe".to_string())
        );

        // WindowsWin7Portable falls back to legacy win7-x64-portable.exe when compat is absent
        let only_legacy_win7 = vec![
            mk("Universal-Office_0.3.8_x64-portable.exe"),
            mk("Universal-Office_0.3.8_win7-x64-portable.exe"),
        ];
        assert_eq!(
            select_recommended_asset(&only_legacy_win7, InstallKind::WindowsWin7Portable, "x86_64")
                .map(|a| a.name),
            Some("Universal-Office_0.3.8_win7-x64-portable.exe".to_string())
        );

        // WindowsWin7Portable supports arch-less fallback for compat first, then portable
        let archless_win7_compat = vec![
            mk("Universal-Office_0.3.8_x64-portable.exe"),
            mk("Universal-Office_0.3.8_win7-portable.exe"),
            mk("Universal-Office_0.3.8_win7-compat.exe"),
        ];
        assert_eq!(
            select_recommended_asset(&archless_win7_compat, InstallKind::WindowsWin7Portable, "x86_64")
                .map(|a| a.name),
            Some("Universal-Office_0.3.8_win7-compat.exe".to_string())
        );
        let archless_win7_portable = vec![
            mk("Universal-Office_0.3.8_x64-portable.exe"),
            mk("Universal-Office_0.3.8_win7-portable.exe"),
        ];
        assert_eq!(
            select_recommended_asset(&archless_win7_portable, InstallKind::WindowsWin7Portable, "x86_64")
                .map(|a| a.name),
            Some("Universal-Office_0.3.8_win7-portable.exe".to_string())
        );

        // WindowsWin7Portable MUST NEVER fall back to Win10 portable/setup/msi or win7 bundle/zip
        let no_win7_portable = vec![
            mk("Universal-Office_0.3.8_x64-portable.exe"),
            mk("Universal-Office_0.3.8_x64-setup.exe"),
            mk("Universal-Office_0.3.8_x64_en-US.msi"),
            mk("Universal-Office_0.3.8_win7-x64-full.zip"),
            mk("Universal-Office_0.3.8_win7-x64-bundle.exe"),
        ];
        assert!(select_recommended_asset(
            &no_win7_portable,
            InstallKind::WindowsWin7Portable,
            "x86_64"
        )
        .is_none());

        // LinuxPackage MUST skip compat .deb and pick standard .deb across x86_64 / aarch64 / loongarch64
        assert_eq!(
            select_recommended_asset(&mixed_assets, InstallKind::LinuxPackage, "x86_64")
                .map(|a| a.name),
            Some("Universal-Office_0.3.8_amd64.deb".to_string())
        );
        assert_eq!(
            select_recommended_asset(&mixed_assets, InstallKind::LinuxPackage, "aarch64")
                .map(|a| a.name),
            Some("Universal-Office_0.3.8_arm64.deb".to_string())
        );
        assert_eq!(
            select_recommended_asset(&mixed_assets, InstallKind::LinuxPackage, "loongarch64")
                .map(|a| a.name),
            Some("Universal-Office_0.3.8_loongarch64.deb".to_string())
        );

        // LinuxCompatPortable picks single-file binary across x86_64 / aarch64 / loongarch64 (ignoring .deb/.tar.gz)
        assert_eq!(
            select_recommended_asset(&mixed_assets, InstallKind::LinuxCompatPortable, "x86_64")
                .map(|a| a.name),
            Some("Universal-Office_0.3.8_linux-amd64-compat".to_string())
        );
        assert_eq!(
            select_recommended_asset(&mixed_assets, InstallKind::LinuxCompatPortable, "aarch64")
                .map(|a| a.name),
            Some("Universal-Office_0.3.8_linux-arm64-compat".to_string())
        );
        assert_eq!(
            select_recommended_asset(
                &mixed_assets,
                InstallKind::LinuxCompatPortable,
                "loongarch64"
            )
            .map(|a| a.name),
            Some("Universal-Office_0.3.8_linux-loongarch64-compat".to_string())
        );

        // loong64 alias also matches loongarch64
        let loong64_alias = vec![mk("Universal-Office_0.3.8_linux-loong64-compat")];
        assert_eq!(
            select_recommended_asset(
                &loong64_alias,
                InstallKind::LinuxCompatPortable,
                "loongarch64"
            )
            .map(|a| a.name),
            Some("Universal-Office_0.3.8_linux-loong64-compat".to_string())
        );

        // LinuxCompatPortable falls back to compat .deb when single binary is absent, but never standard .deb
        let compat_deb_fallback = vec![
            mk("Universal-Office_0.3.8_amd64.deb"),
            mk("Universal-Office_0.3.8_linux-amd64-compat.deb"),
        ];
        assert_eq!(
            select_recommended_asset(
                &compat_deb_fallback,
                InstallKind::LinuxCompatPortable,
                "x86_64"
            )
            .map(|a| a.name),
            Some("Universal-Office_0.3.8_linux-amd64-compat.deb".to_string())
        );

        let only_standard_deb = vec![mk("Universal-Office_0.3.8_amd64.deb")];
        assert!(select_recommended_asset(
            &only_standard_deb,
            InstallKind::LinuxCompatPortable,
            "x86_64"
        )
        .is_none());
    }

    #[test]
    fn can_apply_and_resolve_downloaded_install_kind_for_compat() {
        let asset = Some(UpdateAssetInfo {
            name: "Universal-Office_0.3.8_win7-x64-portable.exe".into(),
            download_url: "https://github.com/linyanyuan/universal-office/releases/download/v0.3.8/a".into(),
            size: 1,
            sha256: None,
        });
        assert!(can_apply_in_app(InstallKind::WindowsWin7Portable, &asset));
        assert!(can_apply_in_app(InstallKind::LinuxCompatPortable, &asset));
        assert!(!can_apply_in_app(InstallKind::WindowsWin7Portable, &None));
        assert!(!can_apply_in_app(InstallKind::LinuxCompatPortable, &None));

        assert_eq!(
            resolve_downloaded_install_kind(
                InstallKind::WindowsWin7Portable,
                "Universal-Office_0.3.8_win7-x64-compat.exe"
            ),
            InstallKind::WindowsWin7Portable
        );
        assert_eq!(
            resolve_downloaded_install_kind(
                InstallKind::WindowsWin7Portable,
                "Universal-Office_0.3.8_win7-x64-portable.exe"
            ),
            InstallKind::WindowsWin7Portable
        );
        assert_eq!(
            resolve_downloaded_install_kind(
                InstallKind::LinuxCompatPortable,
                "Universal-Office_0.3.8_linux-amd64-compat"
            ),
            InstallKind::LinuxCompatPortable
        );
        assert_eq!(
            resolve_downloaded_install_kind(
                InstallKind::LinuxCompatPortable,
                "Universal-Office_0.3.8_linux-amd64-compat.bin"
            ),
            InstallKind::LinuxCompatPortable
        );
        assert_eq!(
            resolve_downloaded_install_kind(
                InstallKind::LinuxCompatPortable,
                "Universal-Office_0.3.8_linux-amd64-compat.deb"
            ),
            InstallKind::LinuxPackage
        );
    }

    #[test]
    fn verify_and_prepare_enforces_compat_security_and_magic_checks() {
        let tmp_dir = std::env::temp_dir().join(format!(
            "uoffice-updater-compat-test-{}",
            uuid::Uuid::new_v4().simple()
        ));
        let updates_dir = tmp_dir.join("updates");
        fs::create_dir_all(&updates_dir).unwrap();
        let storage = Storage::new(&tmp_dir).unwrap();
        let updater = AppUpdater::new(tmp_dir.clone());

        // 1. Valid Win7 portable .exe (MZ magic + verified hash) passes preparation
        let win7_exe = updates_dir.join("Universal-Office_0.3.8_win7-x64-portable.exe");
        let mz_bytes = b"MZwin7-compat-binary";
        fs::write(&win7_exe, mz_bytes).unwrap();
        let win7_canon = canonical_display_path(&win7_exe);
        updater.verified_downloads.lock().unwrap().insert(
            normalize_for_compare(&win7_canon),
            VerifiedDownloadRecord {
                install_kind: InstallKind::WindowsWin7Portable,
                sha256_actual: hex::encode(Sha256::digest(mz_bytes)),
                bytes: mz_bytes.len() as u64,
                sha256_verified: true,
            },
        );
        let prepared = updater
            .verify_and_prepare_update_file(
                &storage,
                &win7_canon.to_string_lossy(),
                InstallKind::WindowsWin7Portable,
            )
            .expect("valid verified win7 portable exe should pass");
        assert_eq!(prepared.ext, "exe");

        // 2. Non-MZ .exe rejected for WindowsWin7Portable
        let bad_win7 = updates_dir.join("Universal-Office_0.3.8_win7-bad.exe");
        let bad_bytes = b"not-a-pe-binary";
        fs::write(&bad_win7, bad_bytes).unwrap();
        let bad_win7_canon = canonical_display_path(&bad_win7);
        updater.verified_downloads.lock().unwrap().insert(
            normalize_for_compare(&bad_win7_canon),
            VerifiedDownloadRecord {
                install_kind: InstallKind::WindowsWin7Portable,
                sha256_actual: hex::encode(Sha256::digest(bad_bytes)),
                bytes: bad_bytes.len() as u64,
                sha256_verified: true,
            },
        );
        assert!(matches!(
            updater.verify_and_prepare_update_file(
                &storage,
                &bad_win7_canon.to_string_lossy(),
                InstallKind::WindowsWin7Portable,
            ),
            Err(AppError::Validation(_))
        ));

        // 3. Valid LinuxCompatPortable single-file ELF (no extension + version dots) passes
        let linux_elf = updates_dir.join("Universal-Office_0.3.8_linux-amd64-compat");
        let elf_bytes = b"\x7fELF\x02\x01\x01\x00dummy-linux-compat-binary";
        fs::write(&linux_elf, elf_bytes).unwrap();
        let linux_canon = canonical_display_path(&linux_elf);
        updater.verified_downloads.lock().unwrap().insert(
            normalize_for_compare(&linux_canon),
            VerifiedDownloadRecord {
                install_kind: InstallKind::LinuxCompatPortable,
                sha256_actual: hex::encode(Sha256::digest(elf_bytes)),
                bytes: elf_bytes.len() as u64,
                sha256_verified: true,
            },
        );
        assert!(updater
            .verify_and_prepare_update_file(
                &storage,
                &linux_canon.to_string_lossy(),
                InstallKind::LinuxCompatPortable,
            )
            .is_ok());

        // 4. Valid LinuxCompatPortable .bin ELF passes
        let linux_bin = updates_dir.join("Universal-Office_0.3.8_linux-loongarch64-compat.bin");
        fs::write(&linux_bin, elf_bytes).unwrap();
        let linux_bin_canon = canonical_display_path(&linux_bin);
        updater.verified_downloads.lock().unwrap().insert(
            normalize_for_compare(&linux_bin_canon),
            VerifiedDownloadRecord {
                install_kind: InstallKind::LinuxCompatPortable,
                sha256_actual: hex::encode(Sha256::digest(elf_bytes)),
                bytes: elf_bytes.len() as u64,
                sha256_verified: true,
            },
        );
        assert!(updater
            .verify_and_prepare_update_file(
                &storage,
                &linux_bin_canon.to_string_lossy(),
                InstallKind::LinuxCompatPortable,
            )
            .is_ok());

        // 5. Non-ELF payload rejected for LinuxCompatPortable
        let bad_linux = updates_dir.join("Universal-Office_0.3.8_linux-arm64-compat");
        let sh_bytes = b"#!/bin/sh\necho pwned\n";
        fs::write(&bad_linux, sh_bytes).unwrap();
        let bad_linux_canon = canonical_display_path(&bad_linux);
        updater.verified_downloads.lock().unwrap().insert(
            normalize_for_compare(&bad_linux_canon),
            VerifiedDownloadRecord {
                install_kind: InstallKind::LinuxCompatPortable,
                sha256_actual: hex::encode(Sha256::digest(sh_bytes)),
                bytes: sh_bytes.len() as u64,
                sha256_verified: true,
            },
        );
        assert!(matches!(
            updater.verify_and_prepare_update_file(
                &storage,
                &bad_linux_canon.to_string_lossy(),
                InstallKind::LinuxCompatPortable,
            ),
            Err(AppError::Validation(_))
        ));

        // 6. Disallowed extension (.deb / .sh) rejected for LinuxCompatPortable even with ELF magic
        let bad_ext_linux = updates_dir.join("Universal-Office_0.3.8_linux-amd64-compat.sh");
        fs::write(&bad_ext_linux, elf_bytes).unwrap();
        let bad_ext_canon = canonical_display_path(&bad_ext_linux);
        updater.verified_downloads.lock().unwrap().insert(
            normalize_for_compare(&bad_ext_canon),
            VerifiedDownloadRecord {
                install_kind: InstallKind::LinuxCompatPortable,
                sha256_actual: hex::encode(Sha256::digest(elf_bytes)),
                bytes: elf_bytes.len() as u64,
                sha256_verified: true,
            },
        );
        assert!(matches!(
            updater.verify_and_prepare_update_file(
                &storage,
                &bad_ext_canon.to_string_lossy(),
                InstallKind::LinuxCompatPortable,
            ),
            Err(AppError::Validation(_))
        ));

        let _ = fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn linux_compat_readonly_dir_prefers_compat_deb_and_guards_in_app_apply() {
        let mk = |name: &str| UpdateAssetInfo {
            name: name.to_string(),
            download_url: format!(
                "https://github.com/linyanyuan/universal-office/releases/download/v0.3.8/{name}"
            ),
            size: 1024,
            sha256: None,
        };

        // Single binary appears BEFORE compat .deb to ensure priority is strictly driven by writability.
        let both_assets = vec![
            mk("Universal-Office_0.3.8_amd64.deb"),
            mk("Universal-Office_0.3.8_linux-amd64-compat"),
            mk("Universal-Office_0.3.8_linux-amd64-compat.deb"),
            mk("Universal-Office_0.3.8_linux-arm64-compat"),
            mk("Universal-Office_0.3.8_linux-arm64-compat.deb"),
            mk("Universal-Office_0.3.8_linux-loongarch64-compat"),
            mk("Universal-Office_0.3.8_linux-loongarch64-compat.deb"),
        ];

        // Read-only install dir (/opt/universal-office-compat) MUST prefer compat .deb
        let rec_amd64 = select_recommended_asset_with_writable(
            &both_assets,
            InstallKind::LinuxCompatPortable,
            "x86_64",
            false,
        );
        assert_eq!(
            rec_amd64.as_ref().map(|a| a.name.as_str()),
            Some("Universal-Office_0.3.8_linux-amd64-compat.deb")
        );
        // .deb routes via LinuxPackage (xdg-open), so in-app apply stays enabled even when install dir is read-only
        assert!(can_apply_in_app_with_writable(
            InstallKind::LinuxCompatPortable,
            &rec_amd64,
            false
        ));
        assert_eq!(
            resolve_downloaded_install_kind(
                InstallKind::LinuxCompatPortable,
                &rec_amd64.unwrap().name
            ),
            InstallKind::LinuxPackage
        );

        assert_eq!(
            select_recommended_asset_with_writable(
                &both_assets,
                InstallKind::LinuxCompatPortable,
                "aarch64",
                false,
            )
            .map(|a| a.name),
            Some("Universal-Office_0.3.8_linux-arm64-compat.deb".to_string())
        );
        assert_eq!(
            select_recommended_asset_with_writable(
                &both_assets,
                InstallKind::LinuxCompatPortable,
                "loongarch64",
                false,
            )
            .map(|a| a.name),
            Some("Universal-Office_0.3.8_linux-loongarch64-compat.deb".to_string())
        );

        // Writable install dir still prefers single-file binary
        let rec_writable = select_recommended_asset_with_writable(
            &both_assets,
            InstallKind::LinuxCompatPortable,
            "x86_64",
            true,
        );
        assert_eq!(
            rec_writable.as_ref().map(|a| a.name.as_str()),
            Some("Universal-Office_0.3.8_linux-amd64-compat")
        );
        assert!(can_apply_in_app_with_writable(
            InstallKind::LinuxCompatPortable,
            &rec_writable,
            true
        ));

        // Read-only dir when NO compat .deb exists falls back to single binary,
        // and can_apply_in_app_with_writable returns false to avoid downloading 18MB only to fail PermissionDenied
        let only_single_bin = vec![
            mk("Universal-Office_0.3.8_amd64.deb"),
            mk("Universal-Office_0.3.8_linux-amd64-compat"),
        ];
        let rec_fallback = select_recommended_asset_with_writable(
            &only_single_bin,
            InstallKind::LinuxCompatPortable,
            "x86_64",
            false,
        );
        assert_eq!(
            rec_fallback.as_ref().map(|a| a.name.as_str()),
            Some("Universal-Office_0.3.8_linux-amd64-compat")
        );
        assert!(!can_apply_in_app_with_writable(
            InstallKind::LinuxCompatPortable,
            &rec_fallback,
            false
        ));
    }

    #[test]
    fn windows_portable_dir_writable_precheck_guards_unwritable_dir() {
        let tmp_dir = std::env::temp_dir().join(format!(
            "uoffice-win-writable-test-{}",
            uuid::Uuid::new_v4().simple()
        ));
        fs::create_dir_all(&tmp_dir).unwrap();

        let ok_exe = tmp_dir.join("Universal-Office_0.3.8_win7-x64-compat.exe");
        assert!(ensure_windows_portable_dir_writable(&ok_exe).is_ok());

        let missing_parent_exe = tmp_dir
            .join("nonexistent-unwritable-dir")
            .join("Universal-Office_0.3.8_win7-x64-compat.exe");
        let err = ensure_windows_portable_dir_writable(&missing_parent_exe).unwrap_err();
        assert!(matches!(err, AppError::PermissionDenied(_)));
        assert!(err.to_string().contains("无写入权限"));

        let _ = fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn linux_compat_restart_script_is_parameterized_and_portable() {
        assert!(LINUX_COMPAT_RESTART_SCRIPT.contains(r#"kill -0 "$1""#));
        assert!(LINUX_COMPAT_RESTART_SCRIPT.contains("sleep 0.4 || sleep 1"));
        assert!(LINUX_COMPAT_RESTART_SCRIPT.contains(r#"[ -x "$2" ]"#));
        assert!(LINUX_COMPAT_RESTART_SCRIPT.contains(r#"rm -f -- "$3""#));
        assert!(LINUX_COMPAT_RESTART_SCRIPT.contains(r#"rm -f -- "$4""#));
    }
}
