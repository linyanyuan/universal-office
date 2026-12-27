/**
 * Universal Office — No-Login Plugin Publish Gateway, Mirror & D1 Metrics (Cloudflare Worker)
 *
 * Routes:
 *   GET  /health               -> Service health check (includes d1Bound)
 *   POST /v1/submit                -> Verify .uop & SHA-256, enforce owner token, create branch, open PR & track submission
 *   POST /v1/submissions/status    -> Owner-authenticated batch submission review status lookup (with PR state sync)
 *   POST /v1/submissions/withdraw  -> Owner-authenticated withdraw pending PR & release unclaimed plugin ID
 *   POST /v1/unpublish             -> Owner-authenticated emergency yank (D1 + cache purge + sync PR)
 *   POST /v1/admin/verify          -> Admin Bearer token verification
 *   GET  /v1/admin/queue           -> Admin queue of pending/changes_requested/yanked items (+ open GitHub PRs)
 *   POST /v1/admin/moderate        -> Admin moderation action (approve | request_changes | yank | restore | delete)
 *   POST /v1/admin/sync-d1         -> Admin callback for GitHub Actions to sync D1 and purge edge cache
 *   POST /v1/metrics/install       -> Deduplicated install counter
 *   POST /v1/ratings               -> Submit/update 1-5 star rating & curated tags
 *   GET  /v1/ratings               -> Fetch aggregate rating stats (+ optional myRating)
 *   POST /v1/report                -> Report broken/malicious plugin (24h dedup + 7d health rollup)
 *   POST /v1/feedback              -> Submit in-app problem feedback (D1 storage + best-effort GitHub Issue)
 *   GET  /v1/admin/feedback        -> Admin list of submitted problem feedback reports
 *   POST /v1/admin/feedback/status -> Admin update of feedback ticket status (open | triaged | resolved | closed)
 *   GET  /mirror/<path>            -> China-friendly cached proxy with live D1 stats merge & yank filtering
 *
 * Required Wrangler secret:
 *   GITHUB_BOT_TOKEN               -> GitHub PAT with contents & pull_requests write permission
 *
 * Optional Wrangler secret:
 *   ADMIN_TOKEN                    -> Bearer token required for /v1/admin/* moderation endpoints
 *
 * Optional Wrangler D1 binding:
 *   MARKET_DB                      -> Cloudflare D1 database initialized with schema.sql
 */

const PLUGIN_ID_RE = /^[a-z0-9][a-z0-9.-]{1,62}$/;
const SHA256_RE = /^[a-f0-9]{64}$/i;
const DEVICE_HASH_RE = /^[a-zA-Z0-9_-]{8,128}$/;
const SEMVER_RE = /^\d+\.\d+\.\d+([-.][0-9a-zA-Z.]+)?$/;
const MAX_UOP_BYTES = 15 * 1024 * 1024;
const ALLOWED_ICON_EXTS = new Set(["svg", "png", "webp", "jpg"]);
const ALLOWED_KINDS = new Set(["plugin", "skill", "theme"]);
const ALLOWED_RATING_TAGS = new Set([
  "stable",
  "ai_great",
  "clean_ui",
  "time_saver",
  "needs_fix",
]);
const ALLOWED_REPORT_REASONS = new Set([
  "load_error",
  "broken_ui",
  "feature_broken",
  "malicious",
  "other",
]);
const ALLOWED_MOD_ACTIONS = new Set([
  "approve",
  "request_changes",
  "yank",
  "restore",
  "delete",
]);
const ALLOWED_SYNC_ACTIONS = new Set(["deprecate", "yank", "restore", "delete"]);
const ALLOWED_FEEDBACK_CATEGORIES = new Set([
  "bug",
  "feature",
  "plugin",
  "ai_sync",
  "developer",
]);
const ALLOWED_FEEDBACK_STATUSES = new Set([
  "open",
  "triaged",
  "resolved",
  "closed",
]);
const FEEDBACK_RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const FEEDBACK_RATE_LIMIT_MAX = 3;
const MAX_FEEDBACK_BODY_BYTES = 2 * 1024 * 1024;
const MAX_FEEDBACK_LOGS_CHARS = 65536;
const MAX_FEEDBACK_ISSUE_LOGS_CHARS = 24000;
const MAX_FEEDBACK_SCREENSHOTS = 3;
const MAX_FEEDBACK_SCREENSHOT_DATA_URL_LEN = 420 * 1024;
const FEEDBACK_DATA_URL_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=\s]+$/;
const MAX_SUBMISSION_STATUS_ITEMS = 50;
const DAY_MS = 24 * 60 * 60 * 1000;

let feedbackTableEnsured = false;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept, Authorization",
};

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

function dbNotConfiguredResponse() {
  return jsonResponse(
    { ok: false, code: "DB_NOT_CONFIGURED", error: "统计数据库尚未初始化" },
    503
  );
}

function requireAdmin(request, env) {
  const expectedToken = String(env.ADMIN_TOKEN || "").trim();
  if (!expectedToken) {
    return jsonResponse(
      {
        ok: false,
        code: "ADMIN_NOT_CONFIGURED",
        error: "服务端尚未配置 ADMIN_TOKEN 密钥",
      },
      503
    );
  }
  const authHeader = String(request.headers.get("Authorization") || "");
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const providedToken = match ? match[1].trim() : "";
  if (!providedToken || !constantTimeEqual(providedToken, expectedToken)) {
    return jsonResponse({ ok: false, error: "管理员密钥无效" }, 401);
  }
  return null;
}

function getUpstreamRepo(env) {
  return (env.UPSTREAM_REPO || "linyanyuan/universal-office-registry").trim();
}

const MAX_RETAINED_RELEASES_PER_PLUGIN = 2;

function encodePathSegments(rawPath) {
  return String(rawPath || "")
    .split("/")
    .map(encodeURIComponent)
    .join("/");
}

function buildReleaseFileRe(pluginId) {
  const escapedId = pluginId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^${escapedId}-(\\d+\\.\\d+\\.\\d+(?:[-.][0-9a-zA-Z.]+)?)\\.uop$`);
}

function parseReleaseVersion(rawVer) {
  const clean = String(rawVer || "").trim();
  const m = clean.match(/^(\d+)\.(\d+)\.(\d+)(?:([-.])([0-9a-zA-Z.]+))?$/);
  if (!m) return null;
  const sep = m[4] || "";
  const extra = m[5] || "";
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    // Hyphen denotes SemVer prerelease (ranks older than release); dot denotes 4th numeric/extra segment
    isPrerelease: sep === "-",
    extraParts: extra ? extra.split(".") : [],
  };
}

function compareReleaseVersionsDesc(verA, verB) {
  const a = parseReleaseVersion(verA);
  const b = parseReleaseVersion(verB);
  if (a && b) {
    if (a.major !== b.major) return b.major - a.major;
    if (a.minor !== b.minor) return b.minor - a.minor;
    if (a.patch !== b.patch) return b.patch - a.patch;
    if (a.isPrerelease !== b.isPrerelease) {
      // Stable release is newer than prerelease of the same core version
      return a.isPrerelease ? 1 : -1;
    }
    const maxLen = Math.max(a.extraParts.length, b.extraParts.length);
    for (let i = 0; i < maxLen; i += 1) {
      const pa = a.extraParts[i];
      const pb = b.extraParts[i];
      if (pa === undefined) return 1;
      if (pb === undefined) return -1;
      const numA = /^\d+$/.test(pa);
      const numB = /^\d+$/.test(pb);
      if (numA && numB) {
        const diff = Number(pb) - Number(pa);
        if (diff !== 0) return diff;
      } else if (numA !== numB) {
        // SemVer: numeric identifiers have lower precedence than non-numeric
        return numA ? 1 : -1;
      } else if (pa !== pb) {
        return pa < pb ? 1 : -1;
      }
    }
    return 0;
  }
  return String(verB || "").localeCompare(String(verA || ""));
}

function resolveActiveReleaseFileName(pluginId, manifestData) {
  const releaseRe = buildReleaseFileRe(pluginId);
  const urlMatch = String(manifestData?.downloadUrl || "").match(/\/releases\/([^/?#]+\.uop)$/i);
  if (urlMatch && releaseRe.test(urlMatch[1])) {
    return urlMatch[1];
  }
  const latestVersion = String(manifestData?.latestVersion || "").trim();
  if (latestVersion) {
    const candidate = `${pluginId}-${latestVersion}.uop`;
    if (releaseRe.test(candidate)) {
      return candidate;
    }
  }
  return null;
}

function selectStaleReleaseTargets(
  pluginId,
  releaseTargets,
  manifestData,
  keepCount = MAX_RETAINED_RELEASES_PER_PLUGIN
) {
  const keep = Math.max(1, Number(keepCount) || MAX_RETAINED_RELEASES_PER_PLUGIN);
  if (!Array.isArray(releaseTargets) || releaseTargets.length <= keep) {
    return [];
  }
  const releaseRe = buildReleaseFileRe(pluginId);
  const activeFileName = resolveActiveReleaseFileName(pluginId, manifestData);
  const ranked = releaseTargets
    .map((target) => {
      const name = String(target.name || target.path?.split("/").pop() || "");
      const m = name.match(releaseRe);
      return {
        ...target,
        name,
        version: m ? m[1] : "",
        isActive: Boolean(activeFileName && name === activeFileName),
      };
    })
    .sort((a, b) => {
      if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
      const verDiff = compareReleaseVersionsDesc(a.version, b.version);
      if (verDiff !== 0) return verDiff;
      return b.name.localeCompare(a.name);
    });

  return ranked.slice(keep).filter((item) => !item.isActive);
}

function isGitHubTooLargeError(err) {
  if (err?.status !== 403) return false;
  if (/too_large|too large/i.test(String(err?.message || ""))) return true;
  const errors = err?.body?.errors;
  return Array.isArray(errors) && errors.some((e) => e?.code === "too_large");
}

function registryContainsPlugin(registryFile, pluginId) {
  const data = registryFile?.data;
  if (!data || typeof data !== "object") return false;
  if (Array.isArray(data.plugins) && data.plugins.some((item) => item?.id === pluginId)) {
    return true;
  }
  if (data.yankedPlugins && typeof data.yankedPlugins === "object" && pluginId in data.yankedPlugins) {
    return true;
  }
  return false;
}

function isSafeSubmissionBranch(branchName) {
  const clean = String(branchName || "").trim();
  return clean.startsWith("submit/") || clean.startsWith("yank/");
}

function decodeBase64ToBytes(b64) {
  const clean = String(b64 || "").replace(/\s+/g, "");
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function computeSha256Hex(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function computeSha256HexString(text) {
  return computeSha256Hex(new TextEncoder().encode(String(text)));
}

function generateRandomTokenHex(byteLen = 32) {
  const bytes = new Uint8Array(byteLen);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function constantTimeEqual(a, b) {
  const strA = String(a || "");
  const strB = String(b || "");
  if (strA.length !== strB.length) return false;
  let diff = 0;
  for (let i = 0; i < strA.length; i += 1) {
    diff |= strA.charCodeAt(i) ^ strB.charCodeAt(i);
  }
  return diff === 0;
}

function safeJsonParse(raw, fallback) {
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function normalizeVersion(raw) {
  const v = String(raw || "").trim();
  return v.slice(0, 64);
}

function formatStatsRow(row) {
  const downloads = Number(row?.downloads || 0);
  const ratingCount = Number(row?.rating_count || 0);
  const ratingSum = Number(row?.rating_sum || 0);
  const ratingAvg =
    ratingCount > 0 ? Math.round((ratingSum / ratingCount) * 10) / 10 : null;
  const ratingDist = [
    Number(row?.star_1 || 0),
    Number(row?.star_2 || 0),
    Number(row?.star_3 || 0),
    Number(row?.star_4 || 0),
    Number(row?.star_5 || 0),
  ];
  const parsedTags =
    typeof row?.tag_counts === "string"
      ? safeJsonParse(row.tag_counts, {})
      : row?.tag_counts && typeof row.tag_counts === "object"
        ? row.tag_counts
        : {};
  return {
    downloads,
    ratingAvg,
    ratingCount,
    ratingDist,
    topTags: parsedTags && typeof parsedTags === "object" && !Array.isArray(parsedTags) ? parsedTags : {},
    reportCount7d: Number(row?.report_count_7d || 0),
    healthStatus: row?.health_status || "healthy",
    yankedReason: row?.yanked_reason || null,
    updatedAt: Number(row?.updated_at || 0),
  };
}

async function purgeRegistryCache(origin) {
  try {
    const cache = caches.default;
    const cacheKey = new Request(`${origin}/mirror/dist/registry.json`, {
      method: "GET",
    });
    await cache.delete(cacheKey);
  } catch {
    // Ignore when Cache API is unavailable (e.g., local test harnesses)
  }
}

async function githubApi(token, method, path, body) {
  const resp = await fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "User-Agent": "UniversalOffice-PublishGateway/1.0",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  const text = await resp.text();
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = null;
  }

  if (!resp.ok) {
    const msg = parsed?.message || text.slice(0, 160) || `HTTP ${resp.status}`;
    const err = new Error(`GitHub API ${resp.status}: ${msg}`);
    err.status = resp.status;
    err.body = parsed;
    throw err;
  }
  return parsed;
}

async function githubGetFileRaw(token, repo, branch, filePath) {
  const resp = await fetch(
    `https://api.github.com/repos/${repo}/contents/${encodePathSegments(filePath)}?ref=${encodeURIComponent(branch)}`,
    {
      method: "GET",
      headers: {
        Accept: "application/vnd.github.raw+json",
        Authorization: `Bearer ${token}`,
        "User-Agent": "UniversalOffice-PublishGateway/1.0",
        "X-GitHub-Api-Version": "2022-11-28",
      },
    }
  );
  const text = await resp.text();
  if (!resp.ok) {
    const err = new Error(
      `GitHub Raw API ${resp.status}: ${text.slice(0, 160) || `HTTP ${resp.status}`}`
    );
    err.status = resp.status;
    throw err;
  }
  return text;
}

async function githubGetFileJson(token, repo, branch, filePath) {
  try {
    const existing = await githubApi(
      token,
      "GET",
      `/repos/${repo}/contents/${encodePathSegments(filePath)}?ref=${encodeURIComponent(branch)}`
    );
    if (!existing || Array.isArray(existing) || existing.type === "dir") {
      return null;
    }

    let text = null;
    if (existing.encoding !== "none" && existing.content) {
      const decoded = decodeBase64ToBytes(existing.content);
      text = new TextDecoder().decode(decoded);
    } else if (existing.sha) {
      try {
        text = await githubGetFileRaw(token, repo, branch, filePath);
      } catch {
        const blob = await githubApi(
          token,
          "GET",
          `/repos/${repo}/git/blobs/${encodeURIComponent(existing.sha)}`
        );
        if (blob?.content) {
          const decoded = decodeBase64ToBytes(blob.content);
          text = new TextDecoder().decode(decoded);
        }
      }
    }

    if (text === null) {
      throw new Error(`无法读取文件内容: ${filePath}`);
    }

    return {
      sha: existing.sha,
      data: safeJsonParse(text, null),
    };
  } catch (err) {
    if (err?.status === 404) {
      return null;
    }
    throw err;
  }
}

async function githubGetFileJsonState(token, repo, branch, filePath) {
  try {
    const file = await githubGetFileJson(token, repo, branch, filePath);
    if (!file) {
      return { state: "not_found", file: null, error: null };
    }
    return { state: "exists", file, error: null };
  } catch (err) {
    return { state: "error", file: null, error: err };
  }
}

async function githubListRepoTree(token, repo, branch) {
  const res = await githubApi(
    token,
    "GET",
    `/repos/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`
  );
  return {
    entries: Array.isArray(res?.tree) ? res.tree : [],
    truncated: Boolean(res?.truncated),
  };
}

async function githubGetDefaultBranch(token, repo) {
  const repoInfo = await githubApi(token, "GET", `/repos/${repo}`);
  return repoInfo?.default_branch || "main";
}

async function githubListDir(token, repo, branch, dirPath) {
  try {
    const res = await githubApi(
      token,
      "GET",
      `/repos/${repo}/contents/${encodePathSegments(dirPath)}?ref=${encodeURIComponent(branch)}`
    );
    return Array.isArray(res) ? res : [];
  } catch (err) {
    if (err?.status === 404) {
      return [];
    }
    throw err;
  }
}

async function githubDeleteFile(token, repo, branch, filePath, sha, message) {
  return githubApi(
    token,
    "DELETE",
    `/repos/${repo}/contents/${encodePathSegments(filePath)}`,
    { message, sha, branch }
  );
}

async function listPluginReleaseTargets(token, repo, branch, pluginId, loadRepoTree = null) {
  const releaseRe = buildReleaseFileRe(pluginId);
  let useTree = false;
  try {
    const releases = await githubListDir(token, repo, branch, "releases");
    if (releases.length >= 1000) {
      useTree = true;
    } else {
      return releases
        .filter(
          (file) => file?.type === "file" && file.sha && releaseRe.test(String(file.name || ""))
        )
        .map((file) => ({ path: file.path, name: String(file.name || ""), sha: file.sha }));
    }
  } catch (err) {
    if (isGitHubTooLargeError(err)) {
      useTree = true;
    } else {
      throw err;
    }
  }

  if (useTree) {
    const tree = loadRepoTree
      ? await loadRepoTree()
      : await githubListRepoTree(token, repo, branch);
    return tree.entries
      .filter((entry) => {
        if (entry?.type !== "blob" || !entry.sha || !entry.path?.startsWith("releases/")) {
          return false;
        }
        const relName = entry.path.slice("releases/".length);
        return !relName.includes("/") && releaseRe.test(relName);
      })
      .map((entry) => ({
        path: entry.path,
        name: entry.path.slice("releases/".length),
        sha: entry.sha,
      }));
  }
  return [];
}

async function pruneOldPluginReleases(
  token,
  repo,
  branch,
  pluginId,
  manifestData,
  keepCount = MAX_RETAINED_RELEASES_PER_PLUGIN
) {
  const releaseTargets = await listPluginReleaseTargets(token, repo, branch, pluginId);
  const staleTargets = selectStaleReleaseTargets(pluginId, releaseTargets, manifestData, keepCount);
  if (staleTargets.length === 0) {
    return { deleted: [] };
  }
  const deleted = [];
  for (const target of staleTargets) {
    const commitMsg = `chore(release): prune obsolete ${target.name} (retain latest ${keepCount})`;
    let sha = target.sha;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        await githubDeleteFile(token, repo, branch, target.path, sha, commitMsg);
        deleted.push(target.path);
        break;
      } catch (err) {
        if (err?.status === 404) {
          break;
        }
        if (err?.status === 409 && attempt < 2) {
          // Concurrent commit moved branch ref (e.g. publish-registry.yml); re-fetch current SHA and retry
          try {
            const latest = await githubApi(
              token,
              "GET",
              `/repos/${repo}/contents/${encodePathSegments(target.path)}?ref=${encodeURIComponent(branch)}`
            );
            if (latest?.sha) {
              sha = latest.sha;
            }
          } catch (refetchErr) {
            if (refetchErr?.status === 404) {
              break;
            }
          }
          continue;
        }
        throw err;
      }
    }
  }
  return { deleted };
}

async function githubDeleteDirRecursive(token, repo, branch, dirPath, message, depth = 0) {
  if (depth > 4) return 0;
  const entries = await githubListDir(token, repo, branch, dirPath);
  let deleted = 0;
  for (const entry of entries) {
    if (!entry?.path) continue;
    if (entry.type === "dir") {
      deleted += await githubDeleteDirRecursive(
        token,
        repo,
        branch,
        entry.path,
        message,
        depth + 1
      );
    } else if (entry.type === "file" && entry.sha) {
      await githubDeleteFile(token, repo, branch, entry.path, entry.sha, message);
      deleted += 1;
    }
  }
  return deleted;
}

async function githubDeleteBranch(token, repo, branchName) {
  const clean = String(branchName || "").trim();
  if (!isSafeSubmissionBranch(clean)) return false;
  try {
    await githubApi(
      token,
      "DELETE",
      `/repos/${repo}/git/refs/heads/${encodePathSegments(clean)}`
    );
    return true;
  } catch (err) {
    if (err?.status === 404 || err?.status === 422) {
      return false;
    }
    throw err;
  }
}

async function githubClosePrSafe(token, repo, prNumber) {
  if (!Number.isInteger(prNumber) || prNumber <= 0) return false;
  try {
    await githubApi(token, "PATCH", `/repos/${repo}/pulls/${prNumber}`, {
      state: "closed",
    });
    return true;
  } catch (err) {
    if (err?.status === 404 || err?.status === 422) {
      return false;
    }
    throw err;
  }
}

async function githubPutFile(token, repo, branch, filePath, base64Content, message) {
  let existingSha = undefined;
  try {
    const existing = await githubApi(
      token,
      "GET",
      `/repos/${repo}/contents/${encodePathSegments(filePath)}?ref=${encodeURIComponent(branch)}`
    );
    existingSha = existing?.sha;
  } catch (err) {
    if (err?.status !== 404) {
      throw err;
    }
  }

  return githubApi(
    token,
    "PUT",
    `/repos/${repo}/contents/${encodePathSegments(filePath)}`,
    {
      message,
      content: base64Content,
      branch,
      ...(existingSha ? { sha: existingSha } : {}),
    }
  );
}

async function githubPutFileWithRetry(
  token,
  repo,
  branch,
  filePath,
  message,
  buildContent,
  options = {}
) {
  const maxRetries = Number.isInteger(options.maxRetries) ? options.maxRetries : 2;
  let knownSha = options.initialSha;
  let knownData = options.initialData;
  let hasInitialData = Object.prototype.hasOwnProperty.call(options, "initialData");

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    let sha = knownSha;
    let currentData = knownData;

    if (attempt > 0 || (sha === undefined && !hasInitialData)) {
      const latest = await githubGetFileJson(token, repo, branch, filePath);
      sha = latest?.sha;
      currentData = latest?.data ?? null;
    }

    const built = await buildContent(currentData, sha, attempt);
    if (built === null || built === undefined) {
      return { updated: false, sha: sha ?? null, data: currentData, meta: undefined };
    }

    const contentBase64 = typeof built === "string" ? built : built.content;
    const finalMessage = typeof built === "object" && built.message ? built.message : message;

    try {
      const res = await githubApi(
        token,
        "PUT",
        `/repos/${repo}/contents/${encodePathSegments(filePath)}`,
        {
          message: finalMessage,
          content: contentBase64,
          branch,
          ...(sha ? { sha } : {}),
        }
      );
      return {
        updated: true,
        sha: res?.content?.sha ?? sha ?? null,
        data: typeof built === "object" ? built.data : currentData,
        meta: typeof built === "object" ? built.meta : undefined,
      };
    } catch (err) {
      if (err?.status === 409 && attempt < maxRetries) {
        knownSha = undefined;
        hasInitialData = false;
        continue;
      }
      throw err;
    }
  }
}

function sortRegistryPlugins(plugins) {
  const kindRank = (k) => (k === "plugin" || !k ? 0 : k === "theme" ? 1 : 2);
  return plugins.sort((a, b) => {
    const tierA = a?.trustTier === "official" ? 0 : 1;
    const tierB = b?.trustTier === "official" ? 0 : 1;
    if (tierA !== tierB) return tierA - tierB;
    const kindA = kindRank(a?.kind);
    const kindB = kindRank(b?.kind);
    if (kindA !== kindB) return kindA - kindB;
    return String(a?.id || "").localeCompare(String(b?.id || ""));
  });
}

async function updateRegistryIndexInRepo(
  token,
  repo,
  defaultBranch,
  pluginId,
  mode,
  reason,
  initialRegistryFile = null,
  upsertEntry = null
) {
  const commitResult = await githubPutFileWithRetry(
    token,
    repo,
    defaultBranch,
    "dist/registry.json",
    `chore(registry): ${mode} ${pluginId} in index via admin gateway`,
    (rawData) => {
      if (!rawData || !Array.isArray(rawData.plugins)) {
        return null;
      }

      const data = {
        ...rawData,
        plugins: rawData.plugins.map((item) =>
          item && typeof item === "object" ? { ...item } : item
        ),
        ...(rawData.yankedPlugins && typeof rawData.yankedPlugins === "object"
          ? { yankedPlugins: { ...rawData.yankedPlugins } }
          : {}),
      };
      let changed = false;
      let matchedEntry = null;

      if (mode === "delete") {
        const nextPlugins = [];
        for (const item of data.plugins) {
          if (item?.id === pluginId) {
            matchedEntry = item;
            changed = true;
            continue;
          }
          nextPlugins.push(item);
        }
        if (changed) {
          data.plugins = nextPlugins;
        }
        if (data.yankedPlugins && pluginId in data.yankedPlugins) {
          delete data.yankedPlugins[pluginId];
          changed = true;
        }
      } else if (mode === "upsert") {
        if (!upsertEntry || typeof upsertEntry !== "object") {
          return null;
        }
        const nextEntry = { ...upsertEntry, id: pluginId };
        const existingIdx = data.plugins.findIndex((item) => item?.id === pluginId);
        if (existingIdx >= 0) {
          data.plugins[existingIdx] = nextEntry;
        } else {
          data.plugins.push(nextEntry);
        }
        sortRegistryPlugins(data.plugins);
        if (data.yankedPlugins && pluginId in data.yankedPlugins) {
          delete data.yankedPlugins[pluginId];
        }
        matchedEntry = nextEntry;
        changed = true;
      } else if (mode === "yank" || mode === "restore") {
        for (const item of data.plugins) {
          if (item?.id !== pluginId) continue;
          matchedEntry = item;
          if (mode === "yank") {
            item.status = "yanked";
            if (reason) item.yankedReason = reason;
            delete item.deprecatedReason;
            changed = true;
          } else {
            delete item.status;
            delete item.yankedReason;
            delete item.deprecatedReason;
            changed = true;
          }
        }
        if (mode === "restore" && !matchedEntry && upsertEntry && typeof upsertEntry === "object") {
          const restoredEntry = { ...upsertEntry, id: pluginId };
          delete restoredEntry.status;
          delete restoredEntry.yankedReason;
          delete restoredEntry.deprecatedReason;
          data.plugins.push(restoredEntry);
          sortRegistryPlugins(data.plugins);
          matchedEntry = restoredEntry;
          changed = true;
        }
        if (mode === "restore" && data.yankedPlugins && pluginId in data.yankedPlugins) {
          delete data.yankedPlugins[pluginId];
          changed = true;
        }
      }

      if (!changed) {
        return null;
      }

      if (typeof data.pluginCount === "number") {
        data.pluginCount = data.plugins.length;
      }
      const nowIso = new Date().toISOString();
      data.updatedAt = nowIso;
      if (typeof data.generatedAt === "string") {
        data.generatedAt = nowIso;
      }

      return {
        content: encodeUtf8Base64(JSON.stringify(data, null, 2) + "\n"),
        data,
        meta: { entry: matchedEntry },
      };
    },
    initialRegistryFile
      ? {
          initialSha: initialRegistryFile.sha,
          initialData: initialRegistryFile.data,
        }
      : {}
  );

  return {
    updated: Boolean(commitResult?.updated),
    entry: commitResult?.meta?.entry ?? null,
  };
}

async function verifyPluginOwner(db, pluginId, manageToken) {
  const token = String(manageToken || "").trim();
  if (!token) {
    return { ok: false, error: "缺少管理凭证 manageToken" };
  }
  const ownerRow = await db
    .prepare(`SELECT manage_token_hash FROM plugin_owners WHERE plugin_id = ?1`)
    .bind(pluginId)
    .first();
  if (!ownerRow?.manage_token_hash) {
    return { ok: false, error: "管理凭证无效或该插件尚未绑定作者凭证" };
  }
  const providedHash = await computeSha256HexString(token);
  if (!constantTimeEqual(providedHash, ownerRow.manage_token_hash)) {
    return { ok: false, error: "管理凭证不匹配，无权操作该插件" };
  }
  return { ok: true, ownerRow };
}

async function getSubmissionRowSafe(db, pluginId) {
  try {
    return await db
      .prepare(
        `SELECT plugin_id, name, version, kind, author_name,
                pr_number, pr_url, branch_name, status, feedback,
                updated_at, created_at
         FROM plugin_submissions
         WHERE plugin_id = ?1`
      )
      .bind(pluginId)
      .first();
  } catch {
    return null;
  }
}

async function upsertSubmissionSafe(db, record) {
  try {
    await db
      .prepare(
        `INSERT INTO plugin_submissions (
           plugin_id, name, version, kind, author_name,
           pr_number, pr_url, branch_name, status, feedback,
           updated_at, created_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?11)
         ON CONFLICT(plugin_id) DO UPDATE SET
           name = excluded.name,
           version = excluded.version,
           kind = excluded.kind,
           author_name = excluded.author_name,
           pr_number = excluded.pr_number,
           pr_url = excluded.pr_url,
           branch_name = excluded.branch_name,
           status = excluded.status,
           feedback = excluded.feedback,
           updated_at = excluded.updated_at`
      )
      .bind(
        record.pluginId,
        record.name ?? null,
        record.version ?? "",
        record.kind || "plugin",
        record.authorName ?? null,
        Number.isInteger(record.prNumber) ? record.prNumber : null,
        record.prUrl ?? null,
        record.branchName ?? null,
        record.status,
        record.feedback ?? null,
        record.now
      )
      .run();
  } catch {
    // Compatible with databases that have not run the plugin_submissions migration yet
  }
}

async function updateSubmissionStatusSafe(db, pluginId, status, feedback, now) {
  try {
    const res = await db
      .prepare(
        `UPDATE plugin_submissions
         SET status = ?2, feedback = ?3, updated_at = ?4
         WHERE plugin_id = ?1`
      )
      .bind(pluginId, status, feedback ?? null, now)
      .run();
    return Number(res?.meta?.changes || 0) > 0;
  } catch {
    return false;
  }
}

async function setPluginStatsYanked(db, pluginId, reason, now) {
  await db
    .prepare(
      `INSERT INTO plugin_stats (plugin_id, health_status, yanked_reason, updated_at)
       VALUES (?1, 'yanked', ?2, ?3)
       ON CONFLICT(plugin_id) DO UPDATE SET
         health_status = 'yanked',
         yanked_reason = excluded.yanked_reason,
         updated_at = excluded.updated_at`
    )
    .bind(pluginId, reason, now)
    .run();
}

async function restorePluginStats(db, pluginId, now) {
  await db
    .prepare(
      `UPDATE plugin_stats
       SET health_status = 'healthy', yanked_reason = NULL, updated_at = ?2
       WHERE plugin_id = ?1`
    )
    .bind(pluginId, now)
    .run();
}

async function purgePluginFromD1(db, pluginId) {
  const coreStatements = [
    db.prepare(`DELETE FROM plugin_owners WHERE plugin_id = ?1`).bind(pluginId),
    db.prepare(`DELETE FROM plugin_stats WHERE plugin_id = ?1`).bind(pluginId),
    db.prepare(`DELETE FROM plugin_ratings WHERE plugin_id = ?1`).bind(pluginId),
    db.prepare(`DELETE FROM plugin_reports WHERE plugin_id = ?1`).bind(pluginId),
    db.prepare(`DELETE FROM install_dedup WHERE plugin_id = ?1`).bind(pluginId),
  ];
  const submissionDelete = db
    .prepare(`DELETE FROM plugin_submissions WHERE plugin_id = ?1`)
    .bind(pluginId);

  try {
    await db.batch([...coreStatements, submissionDelete]);
  } catch {
    await db.batch(coreStatements);
  }
}

function extractPrMeta(pr) {
  const title = String(pr?.title || "").trim();
  const branch = String(pr?.head?.ref || "").trim();
  const body = String(pr?.body || "");

  let pluginId = null;
  let name = null;
  let version = "";
  let kind = "plugin";
  let author = "Community Developer";
  let actionType =
    /^chore\(yank\):/i.test(title) || /^yank\//i.test(branch) ? "yank" : "submit";

  const titleMatch = title.match(
    /^(?:feat|fix|chore)\((plugin|skill|theme|yank)\):\s*(.+?)\s*\(([a-z0-9][a-z0-9.-]{1,62})(?:\s+v?([0-9]+\.[0-9]+\.[0-9]+[^)\s]*))?\)\s*$/i
  );
  if (titleMatch) {
    const scope = titleMatch[1].toLowerCase();
    if (scope === "skill" || scope === "plugin" || scope === "theme") {
      kind = scope;
    } else if (scope === "yank") {
      actionType = "yank";
    }
    name = titleMatch[2].replace(/^下架\s+/, "").trim();
    pluginId = titleMatch[3].trim().toLowerCase();
    version = titleMatch[4] ? titleMatch[4].trim() : "";
  }

  if (!pluginId) {
    const submitBranchMatch = branch.match(
      /^submit\/([a-z0-9][a-z0-9.-]{1,62})-(\d+\.\d+\.\d+(?:[-.][0-9a-zA-Z.]+)?)-[a-z0-9]+$/i
    );
    if (submitBranchMatch) {
      pluginId = submitBranchMatch[1].toLowerCase();
      version = version || submitBranchMatch[2];
    } else {
      const yankBranchMatch = branch.match(/^yank\/([a-z0-9][a-z0-9.-]{1,62})-[a-z0-9]+$/i);
      if (yankBranchMatch) {
        pluginId = yankBranchMatch[1].toLowerCase();
        actionType = "yank";
      }
    }
  }

  if (!pluginId) {
    const bodyIdMatch = body.match(
      /(?:插件\s*ID|plugin_id|(?<![a-zA-Z0-9_])ID)\*{0,2}\s*[:：]\s*`([a-z0-9][a-z0-9.-]{1,62})`/i
    );
    if (bodyIdMatch) {
      const candidate = bodyIdMatch[1].trim().toLowerCase();
      if (PLUGIN_ID_RE.test(candidate)) {
        pluginId = candidate;
      }
    }
  }

  const authorMatch = body.match(/\*\*作者\*\*:\s*([^\n\r]+)/);
  if (authorMatch && authorMatch[1].trim()) {
    author = authorMatch[1].trim().slice(0, 100);
  } else if (pr?.user?.login) {
    author = String(pr.user.login).slice(0, 100);
  }

  if (pluginId) {
    pluginId = pluginId.toLowerCase();
    if (!PLUGIN_ID_RE.test(pluginId)) {
      pluginId = null;
    }
  }

  return {
    pluginId: pluginId || `pr-${pr?.number || "unknown"}`,
    hasValidPluginId: Boolean(pluginId),
    actionType,
    name: name || pluginId || title || `PR #${pr?.number}`,
    version,
    kind,
    author,
    status: "pending_review",
    prNumber: Number.isInteger(pr?.number) ? pr.number : null,
    prUrl: pr?.html_url || null,
    feedback: null,
    updatedAt: Date.parse(pr?.updated_at || pr?.created_at || "") || Date.now(),
  };
}

function encodeUtf8Base64(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function recordInstallDedup(db, pluginId, deviceHash, version, now) {
  const ins = await db
    .prepare(
      `INSERT OR IGNORE INTO install_dedup (plugin_id, device_hash, version, created_at)
       VALUES (?1, ?2, ?3, ?4)`
    )
    .bind(pluginId, deviceHash, version, now)
    .run();
  const counted = Number(ins?.meta?.changes || 0) > 0;

  if (counted) {
    await db
      .prepare(
        `INSERT INTO plugin_stats (plugin_id, downloads, updated_at)
         VALUES (?1, 1, ?2)
         ON CONFLICT(plugin_id) DO UPDATE SET
           downloads = plugin_stats.downloads + 1,
           updated_at = excluded.updated_at`
      )
      .bind(pluginId, now)
      .run();
  }

  const row = await db
    .prepare(`SELECT downloads FROM plugin_stats WHERE plugin_id = ?1`)
    .bind(pluginId)
    .first();

  return {
    downloads: Number(row?.downloads || 0),
    counted,
  };
}

async function recomputeRatingStats(db, pluginId, now) {
  const res = await db
    .prepare(`SELECT score, tags FROM plugin_ratings WHERE plugin_id = ?1`)
    .bind(pluginId)
    .all();

  const rows = Array.isArray(res?.results) ? res.results : [];
  let ratingSum = 0;
  const ratingCount = rows.length;
  const stars = [0, 0, 0, 0, 0];
  const tagCounts = {};

  for (const row of rows) {
    const score = Number(row.score);
    if (score >= 1 && score <= 5) {
      ratingSum += score;
      stars[score - 1] += 1;
    }
    const tags = safeJsonParse(row.tags, []);
    if (Array.isArray(tags)) {
      for (const tag of tags) {
        if (ALLOWED_RATING_TAGS.has(tag)) {
          tagCounts[tag] = (tagCounts[tag] || 0) + 1;
        }
      }
    }
  }

  const tagCountsJson = JSON.stringify(tagCounts);
  await db
    .prepare(
      `INSERT INTO plugin_stats (
         plugin_id, rating_sum, rating_count,
         star_1, star_2, star_3, star_4, star_5,
         tag_counts, updated_at
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
       ON CONFLICT(plugin_id) DO UPDATE SET
         rating_sum = excluded.rating_sum,
         rating_count = excluded.rating_count,
         star_1 = excluded.star_1,
         star_2 = excluded.star_2,
         star_3 = excluded.star_3,
         star_4 = excluded.star_4,
         star_5 = excluded.star_5,
         tag_counts = excluded.tag_counts,
         updated_at = excluded.updated_at`
    )
    .bind(
      pluginId,
      ratingSum,
      ratingCount,
      stars[0],
      stars[1],
      stars[2],
      stars[3],
      stars[4],
      tagCountsJson,
      now
    )
    .run();

  return {
    ratingAvg: ratingCount > 0 ? Math.round((ratingSum / ratingCount) * 10) / 10 : null,
    ratingCount,
    ratingDist: stars,
    topTags: tagCounts,
  };
}

async function handleInstallMetric(request, env) {
  if (!env.MARKET_DB) return dbNotConfiguredResponse();

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: "请求体不是有效的 JSON" }, 400);
  }

  const pluginId = String(body?.pluginId || "").trim();
  const version = normalizeVersion(body?.version);
  const deviceHash = String(body?.deviceHash || "").trim();

  if (!PLUGIN_ID_RE.test(pluginId)) {
    return jsonResponse({ ok: false, error: `插件 ID "${pluginId}" 格式无效` }, 400);
  }
  if (!DEVICE_HASH_RE.test(deviceHash)) {
    return jsonResponse({ ok: false, error: "deviceHash 格式无效（需为 8-128 位安全字符）" }, 400);
  }

  const { downloads, counted } = await recordInstallDedup(
    env.MARKET_DB,
    pluginId,
    deviceHash,
    version,
    Date.now()
  );

  return jsonResponse({
    ok: true,
    pluginId,
    downloads,
    counted,
  });
}

async function handlePostRating(request, url, env) {
  if (!env.MARKET_DB) return dbNotConfiguredResponse();

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: "请求体不是有效的 JSON" }, 400);
  }

  const pluginId = String(body?.pluginId || "").trim();
  const version = normalizeVersion(body?.version);
  const deviceHash = String(body?.deviceHash || "").trim();
  const score = Number(body?.score);

  if (!PLUGIN_ID_RE.test(pluginId)) {
    return jsonResponse({ ok: false, error: `插件 ID "${pluginId}" 格式无效` }, 400);
  }
  if (!DEVICE_HASH_RE.test(deviceHash)) {
    return jsonResponse({ ok: false, error: "deviceHash 格式无效（需为 8-128 位安全字符）" }, 400);
  }
  if (!Number.isInteger(score) || score < 1 || score > 5) {
    return jsonResponse({ ok: false, error: "评分 score 必须为 1 到 5 的整数" }, 400);
  }

  const rawTags = Array.isArray(body?.tags) ? body.tags : [];
  const tags = [];
  const seen = new Set();
  for (const t of rawTags) {
    const clean = String(t || "").trim();
    if (ALLOWED_RATING_TAGS.has(clean) && !seen.has(clean)) {
      seen.add(clean);
      tags.push(clean);
      if (tags.length >= 3) break;
    }
  }

  const now = Date.now();
  await env.MARKET_DB.prepare(
    `INSERT INTO plugin_ratings (plugin_id, device_hash, score, tags, version, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6)
     ON CONFLICT(plugin_id, device_hash) DO UPDATE SET
       score = excluded.score,
       tags = excluded.tags,
       version = excluded.version,
       updated_at = excluded.updated_at`
  )
    .bind(pluginId, deviceHash, score, JSON.stringify(tags), version, now)
    .run();

  const stats = await recomputeRatingStats(env.MARKET_DB, pluginId, now);
  await purgeRegistryCache(url.origin);

  return jsonResponse({
    ok: true,
    pluginId,
    ...stats,
    myRating: { score, tags },
  });
}

async function handleGetRatings(url, env) {
  if (!env.MARKET_DB) return dbNotConfiguredResponse();

  const pluginId = String(url.searchParams.get("pluginId") || "").trim();
  const deviceHash = String(url.searchParams.get("deviceHash") || "").trim();

  if (!PLUGIN_ID_RE.test(pluginId)) {
    return jsonResponse({ ok: false, error: `插件 ID "${pluginId}" 格式无效` }, 400);
  }
  if (deviceHash && !DEVICE_HASH_RE.test(deviceHash)) {
    return jsonResponse({ ok: false, error: "deviceHash 格式无效" }, 400);
  }

  const statsRow = await env.MARKET_DB.prepare(
    `SELECT downloads, rating_sum, rating_count,
            star_1, star_2, star_3, star_4, star_5,
            tag_counts, report_count_7d, health_status, yanked_reason, updated_at
     FROM plugin_stats
     WHERE plugin_id = ?1`
  )
    .bind(pluginId)
    .first();

  let myRating = null;
  if (deviceHash) {
    const mine = await env.MARKET_DB.prepare(
      `SELECT score, tags, version, updated_at
       FROM plugin_ratings
       WHERE plugin_id = ?1 AND device_hash = ?2`
    )
      .bind(pluginId, deviceHash)
      .first();
    if (mine) {
      const parsed = safeJsonParse(mine.tags, []);
      myRating = {
        score: Number(mine.score),
        tags: Array.isArray(parsed) ? parsed : [],
        version: mine.version || "",
        updatedAt: Number(mine.updated_at || 0),
      };
    }
  }

  return jsonResponse({
    ok: true,
    pluginId,
    ...formatStatsRow(statsRow),
    myRating,
  });
}

async function handleReport(request, url, env) {
  if (!env.MARKET_DB) return dbNotConfiguredResponse();

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: "请求体不是有效的 JSON" }, 400);
  }

  const pluginId = String(body?.pluginId || "").trim();
  const version = normalizeVersion(body?.version);
  const deviceHash = String(body?.deviceHash || "").trim();
  const reason = String(body?.reason || "").trim();
  const detail =
    typeof body?.detail === "string" && body.detail.trim()
      ? body.detail.trim().slice(0, 300)
      : null;

  if (!PLUGIN_ID_RE.test(pluginId)) {
    return jsonResponse({ ok: false, error: `插件 ID "${pluginId}" 格式无效` }, 400);
  }
  if (!DEVICE_HASH_RE.test(deviceHash)) {
    return jsonResponse({ ok: false, error: "deviceHash 格式无效（需为 8-128 位安全字符）" }, 400);
  }
  if (!ALLOWED_REPORT_REASONS.has(reason)) {
    return jsonResponse({ ok: false, error: `不支持的上报原因 "${reason}"` }, 400);
  }

  const now = Date.now();
  const dup = await env.MARKET_DB.prepare(
    `SELECT id FROM plugin_reports
     WHERE plugin_id = ?1 AND version = ?2 AND device_hash = ?3 AND created_at >= ?4
     LIMIT 1`
  )
    .bind(pluginId, version, deviceHash, now - DAY_MS)
    .first();

  let deduplicated = false;
  if (!dup) {
    await env.MARKET_DB.prepare(
      `INSERT INTO plugin_reports (plugin_id, version, device_hash, reason, detail, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6)`
    )
      .bind(pluginId, version, deviceHash, reason, detail, now)
      .run();
  } else {
    deduplicated = true;
  }

  const countRow = await env.MARKET_DB.prepare(
    `SELECT COUNT(DISTINCT device_hash) AS cnt
     FROM plugin_reports
     WHERE plugin_id = ?1 AND created_at >= ?2`
  )
    .bind(pluginId, now - 7 * DAY_MS)
    .first();

  const reportCount7d = Number(countRow?.cnt || 0);
  const computedHealth =
    reportCount7d >= 15 ? "broken" : reportCount7d >= 5 ? "degraded" : "healthy";

  const prevRow = await env.MARKET_DB.prepare(
    `SELECT health_status FROM plugin_stats WHERE plugin_id = ?1`
  )
    .bind(pluginId)
    .first();

  await env.MARKET_DB.prepare(
    `INSERT INTO plugin_stats (plugin_id, report_count_7d, health_status, updated_at)
     VALUES (?1, ?2, ?3, ?4)
     ON CONFLICT(plugin_id) DO UPDATE SET
       report_count_7d = excluded.report_count_7d,
       health_status = CASE
         WHEN plugin_stats.health_status = 'yanked' THEN 'yanked'
         ELSE excluded.health_status
       END,
       updated_at = excluded.updated_at`
  )
    .bind(pluginId, reportCount7d, computedHealth, now)
    .run();

  const finalHealthStatus =
    prevRow?.health_status === "yanked" ? "yanked" : computedHealth;

  if (prevRow?.health_status !== finalHealthStatus) {
    await purgeRegistryCache(url.origin);
  }

  return jsonResponse({
    ok: true,
    pluginId,
    reportCount7d,
    healthStatus: finalHealthStatus,
    deduplicated,
  });
}

async function handleSubmit(request, env) {
  const token = env.GITHUB_BOT_TOKEN;
  const upstreamRepo = (env.UPSTREAM_REPO || "linyanyuan/universal-office-registry").trim();
  const publicBaseUrl = (env.PUBLIC_MIRROR_BASE_URL || "").trim().replace(/\/+$/, "");

  if (!token) {
    return jsonResponse(
      { ok: false, error: "服务端未配置 GITHUB_BOT_TOKEN 密钥，请联系市场维护者" },
      500
    );
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: "请求体不是有效的 JSON" }, 400);
  }

  const pluginId = String(body?.pluginId || "").trim();
  const version = String(body?.version || "").trim();
  const declaredSha = String(body?.sha256 || "").trim().toLowerCase();
  const uopBase64 = String(body?.uopBase64 || "").trim();
  const metadata = body?.metadata;
  const rawKind = String(metadata?.kind ?? body?.kind ?? "plugin").trim().toLowerCase();

  if (!PLUGIN_ID_RE.test(pluginId)) {
    return jsonResponse({ ok: false, error: `插件 ID "${pluginId}" 格式无效` }, 400);
  }
  if (!SEMVER_RE.test(version)) {
    return jsonResponse({ ok: false, error: `版本号 "${version}" 格式无效` }, 400);
  }
  if (!SHA256_RE.test(declaredSha)) {
    return jsonResponse({ ok: false, error: "缺少有效的 SHA-256 校验值" }, 400);
  }
  if (!uopBase64 || !metadata || typeof metadata !== "object") {
    return jsonResponse({ ok: false, error: "缺少插件包数据或元数据" }, 400);
  }
  if (!ALLOWED_KINDS.has(rawKind)) {
    return jsonResponse({ ok: false, error: `不支持的资源类型 "${rawKind}"（仅支持 plugin、skill 或 theme）` }, 400);
  }
  const resolvedKind = rawKind;

  let uopBytes;
  try {
    uopBytes = decodeBase64ToBytes(uopBase64);
  } catch {
    return jsonResponse({ ok: false, error: "uopBase64 解码失败" }, 400);
  }

  if (uopBytes.byteLength === 0 || uopBytes.byteLength > MAX_UOP_BYTES) {
    return jsonResponse({ ok: false, error: "插件包为空或超过 15 MB 上限" }, 413);
  }

  // Verify ZIP magic bytes (PK\x03\x04) & exact SHA-256 integrity
  if (uopBytes[0] !== 0x50 || uopBytes[1] !== 0x4b) {
    return jsonResponse({ ok: false, error: "上传的文件不是有效的 .uop (ZIP) 压缩包" }, 400);
  }
  const actualSha = await computeSha256Hex(uopBytes);
  if (actualSha !== declaredSha) {
    return jsonResponse(
      { ok: false, error: "包体 SHA-256 校验不匹配，传输可能已损坏，请重试" },
      400
    );
  }

  // 1. Inspect upstream default branch, head SHA & whether pluginId already exists
  const repoInfo = await githubApi(token, "GET", `/repos/${upstreamRepo}`);
  const defaultBranch = repoInfo?.default_branch || "main";
  const [baseRef, existingUpstream] = await Promise.all([
    githubApi(
      token,
      "GET",
      `/repos/${upstreamRepo}/git/ref/heads/${encodeURIComponent(defaultBranch)}`
    ),
    githubGetFileJson(token, upstreamRepo, defaultBranch, `plugins/${pluginId}.json`),
  ]);

  const baseSha = baseRef?.object?.sha;
  if (!baseSha) {
    throw new Error("无法读取市场仓库主分支 SHA");
  }

  // 2. Ownership / manageToken guard when D1 is bound
  let existingOwner = null;
  if (env.MARKET_DB) {
    existingOwner = await env.MARKET_DB.prepare(
      `SELECT manage_token_hash FROM plugin_owners WHERE plugin_id = ?1`
    )
      .bind(pluginId)
      .first();

    if (existingOwner?.manage_token_hash) {
      const providedToken = String(body?.manageToken || "").trim();
      if (!providedToken) {
        return jsonResponse(
          { ok: false, error: "该插件 ID 已被原作者认领，缺少有效的管理凭证" },
          403
        );
      }
      const providedHash = await computeSha256HexString(providedToken);
      if (!constantTimeEqual(providedHash, existingOwner.manage_token_hash)) {
        return jsonResponse(
          { ok: false, error: "该插件 ID 已被原作者认领，缺少有效的管理凭证" },
          403
        );
      }
    }
  }

  // 3. Create unique submission branch
  const suffix = Date.now().toString(36).slice(-5);
  const safeVer = version.replace(/[^0-9a-zA-Z.-]/g, "-");
  const branchName = `submit/${pluginId}-${safeVer}-${suffix}`;
  await githubApi(token, "POST", `/repos/${upstreamRepo}/git/refs`, {
    ref: `refs/heads/${branchName}`,
    sha: baseSha,
  });

  // 4. Commit .uop binary
  const uopFileName = `${pluginId}-${version}.uop`;
  const uopRepoPath = `releases/${uopFileName}`;
  await githubPutFile(
    token,
    upstreamRepo,
    branchName,
    uopRepoPath,
    uopBase64,
    `chore(release): upload ${uopFileName} via gateway`
  );

  const assetUrlFor = (relPath) =>
    publicBaseUrl
      ? `${publicBaseUrl}/mirror/${relPath}`
      : `https://raw.githubusercontent.com/${upstreamRepo}/${defaultBranch}/${relPath}`;

  // 5. Optional custom icon upload
  let iconUrl = metadata.iconUrl;
  const iconExt = String(body?.iconExt || "").toLowerCase();
  const iconBase64 = typeof body?.iconBase64 === "string" ? body.iconBase64.trim() : "";
  if (iconBase64 && ALLOWED_ICON_EXTS.has(iconExt)) {
    const iconBytes = decodeBase64ToBytes(iconBase64);
    if (iconBytes.byteLength > 0 && iconBytes.byteLength <= 512 * 1024) {
      const iconRepoPath = `assets/${pluginId}/icon.${iconExt}`;
      await githubPutFile(
        token,
        upstreamRepo,
        branchName,
        iconRepoPath,
        iconBase64,
        `chore(icon): upload icon for ${pluginId}`
      );
      iconUrl = assetUrlFor(iconRepoPath);
    }
  }

  // 6. Commit compliant plugins/<pluginId>.json
  const entryJson = {
    ...metadata,
    id: pluginId,
    kind: resolvedKind,
    latestVersion: version,
    sizeBytes: uopBytes.byteLength,
    sha256: actualSha,
    downloadUrl: assetUrlFor(uopRepoPath),
    ...(iconUrl ? { iconUrl } : {}),
    trustTier: "community",
    releasedAt: new Date().toISOString(),
  };

  await githubPutFile(
    token,
    upstreamRepo,
    branchName,
    `plugins/${pluginId}.json`,
    encodeUtf8Base64(JSON.stringify(entryJson, null, 2) + "\n"),
    `feat(${resolvedKind}): publish ${pluginId} v${version} via gateway`
  );

  // 7. Open Pull Request for maintainer review / auto-merge
  const kindLabel =
    resolvedKind === "skill" ? "AI 技能" : resolvedKind === "theme" ? "外观主题" : "应用";
  const prTitle = `feat(${resolvedKind}): ${entryJson.name || pluginId} (${pluginId} v${version})`;
  const prBody = [
    "## 免登录投稿网关自动提交",
    "",
    `- **类型**: ${kindLabel} (\`${resolvedKind}\`)`,
    `- **名称**: ${entryJson.name || pluginId} (\`${pluginId}\`)`,
    `- **版本号**: \`v${version}\``,
    `- **分类**: ${entryJson.category || "其他"}`,
    `- **作者**: ${entryJson.author?.name || "Community Developer"}`,
    `- **包体大小**: ${(uopBytes.byteLength / 1024).toFixed(1)} KB`,
    `- **SHA-256**: \`${actualSha}\``,
    "",
    "### 一句话简介",
    entryJson.tagline || entryJson.description || "",
    "",
    "### 更新日志",
    entryJson.changelog || "Initial submission.",
    "",
    "---",
    "*由 Universal Office 免登录投稿网关自动校验并生成，审核通过后即对全部用户上线。*",
  ].join("\n");

  const pr = await githubApi(token, "POST", `/repos/${upstreamRepo}/pulls`, {
    title: prTitle,
    head: branchName,
    base: defaultBranch,
    body: prBody,
  });

  // 8. Record submission tracking in D1 when bound (gracefully skip unmigrated schemas)
  if (env.MARKET_DB) {
    await upsertSubmissionSafe(env.MARKET_DB, {
      pluginId,
      name: String(entryJson.name || pluginId).slice(0, 120),
      version,
      kind: resolvedKind,
      authorName: String(entryJson.author?.name || "Community Developer").slice(0, 100),
      prNumber: Number.isInteger(pr?.number) ? pr.number : null,
      prUrl: pr?.html_url || null,
      branchName,
      status: "pending_review",
      feedback: null,
      now: Date.now(),
    });
  }

  // 9. Issue manageToken for brand-new non-official submissions when D1 is bound
  let issuedManageToken = null;
  if (
    env.MARKET_DB &&
    !existingOwner &&
    !existingUpstream &&
    metadata.trustTier !== "official"
  ) {
    const candidate = generateRandomTokenHex(32);
    const candidateHash = await computeSha256HexString(candidate);
    const ins = await env.MARKET_DB.prepare(
      `INSERT OR IGNORE INTO plugin_owners (plugin_id, manage_token_hash, author_name, created_at)
       VALUES (?1, ?2, ?3, ?4)`
    )
      .bind(
        pluginId,
        candidateHash,
        String(entryJson.author?.name || "Community Developer").slice(0, 100),
        Date.now()
      )
      .run();
    if (Number(ins?.meta?.changes || 0) > 0) {
      issuedManageToken = candidate;
    }
  }

  return jsonResponse({
    ok: true,
    kind: resolvedKind,
    submissionId: pr?.number ? `#${pr.number}` : branchName,
    prUrl: pr?.html_url || null,
    branchName,
    ...(issuedManageToken ? { manageToken: issuedManageToken } : {}),
    message: issuedManageToken
      ? "已通过免登录通道校验并自动提交审核 PR，同时为您签发了管理凭证（请妥善保存，用于后续版本更新与下架）。"
      : "已通过免登录通道校验并自动提交官方审核 PR，审核合并后即对全部用户上线。",
  });
}

async function handleUnpublish(request, url, env) {
  if (!env.MARKET_DB) return dbNotConfiguredResponse();

  const token = env.GITHUB_BOT_TOKEN;
  const upstreamRepo = (env.UPSTREAM_REPO || "linyanyuan/universal-office-registry").trim();
  if (!token) {
    return jsonResponse(
      { ok: false, error: "服务端未配置 GITHUB_BOT_TOKEN 密钥，请联系市场维护者" },
      500
    );
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: "请求体不是有效的 JSON" }, 400);
  }

  const pluginId = String(body?.pluginId || "").trim();
  const manageToken = String(body?.manageToken || "").trim();
  const reason =
    typeof body?.reason === "string" && body.reason.trim()
      ? body.reason.trim().slice(0, 300)
      : "作者主动下架";

  if (!PLUGIN_ID_RE.test(pluginId)) {
    return jsonResponse({ ok: false, error: `插件 ID "${pluginId}" 格式无效` }, 400);
  }
  if (!manageToken) {
    return jsonResponse({ ok: false, error: "缺少管理凭证 manageToken" }, 403);
  }

  const ownerRow = await env.MARKET_DB.prepare(
    `SELECT manage_token_hash FROM plugin_owners WHERE plugin_id = ?1`
  )
    .bind(pluginId)
    .first();

  if (!ownerRow?.manage_token_hash) {
    return jsonResponse({ ok: false, error: "管理凭证无效或该插件尚未绑定作者凭证" }, 403);
  }
  const providedHash = await computeSha256HexString(manageToken);
  if (!constantTimeEqual(providedHash, ownerRow.manage_token_hash)) {
    return jsonResponse({ ok: false, error: "管理凭证不匹配，无权下架该插件" }, 403);
  }

  const repoInfo = await githubApi(token, "GET", `/repos/${upstreamRepo}`);
  const defaultBranch = repoInfo?.default_branch || "main";
  const existing = await githubGetFileJson(
    token,
    upstreamRepo,
    defaultBranch,
    `plugins/${pluginId}.json`
  );
  if (!existing || !existing.data) {
    return jsonResponse({ ok: false, error: `未在市场仓库找到 ${pluginId}` }, 404);
  }
  if (existing.data.trustTier === "official") {
    return jsonResponse({ ok: false, error: "官方认证插件不允许通过自助接口下架" }, 403);
  }

  const now = Date.now();
  await setPluginStatsYanked(env.MARKET_DB, pluginId, reason, now);
  await updateSubmissionStatusSafe(env.MARKET_DB, pluginId, "yanked", reason, now);

  await purgeRegistryCache(url.origin);

  const baseRef = await githubApi(
    token,
    "GET",
    `/repos/${upstreamRepo}/git/ref/heads/${encodeURIComponent(defaultBranch)}`
  );
  const baseSha = baseRef?.object?.sha;
  if (!baseSha) {
    throw new Error("无法读取市场仓库主分支 SHA");
  }

  const suffix = Date.now().toString(36).slice(-5);
  const branchName = `yank/${pluginId}-${suffix}`;
  await githubApi(token, "POST", `/repos/${upstreamRepo}/git/refs`, {
    ref: `refs/heads/${branchName}`,
    sha: baseSha,
  });

  const updatedEntry = {
    ...existing.data,
    status: "yanked",
    yankedReason: reason,
  };
  await githubPutFile(
    token,
    upstreamRepo,
    branchName,
    `plugins/${pluginId}.json`,
    encodeUtf8Base64(JSON.stringify(updatedEntry, null, 2) + "\n"),
    `chore(plugin): yank ${pluginId} via owner portal`
  );

  const pr = await githubApi(token, "POST", `/repos/${upstreamRepo}/pulls`, {
    title: `chore(yank): 下架 ${existing.data.name || pluginId} (${pluginId})`,
    head: branchName,
    base: defaultBranch,
    body: [
      "## 作者自助下架同步 PR",
      "",
      `- **插件 ID**: \`${pluginId}\``,
      `- **下架原因**: ${reason}`,
      "",
      "D1 实时库与边缘缓存已立即将其标记为 `yanked` 并从新用户列表隐藏，请合并此 PR 以保持仓库清单一致。",
    ].join("\n"),
  });

  return jsonResponse({
    ok: true,
    pluginId,
    status: "yanked",
    prUrl: pr?.html_url || null,
    message: "已立即下架并刷新市场缓存，同步更新仓库的 PR 已创建。",
  });
}

async function handleSubmissionsStatus(request, url, env) {
  if (!env.MARKET_DB) return dbNotConfiguredResponse();

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: "请求体不是有效的 JSON" }, 400);
  }

  if (!Array.isArray(body?.items)) {
    return jsonResponse({ ok: false, error: "items 必须为数组" }, 400);
  }
  if (body.items.length > MAX_SUBMISSION_STATUS_ITEMS) {
    return jsonResponse(
      { ok: false, error: `单次最多查询 ${MAX_SUBMISSION_STATUS_ITEMS} 个投稿状态` },
      400
    );
  }

  const upstreamRepo = getUpstreamRepo(env);
  const botToken = env.GITHUB_BOT_TOKEN;
  const validItems = [];
  const uniqueIds = [];
  const seenIds = new Set();

  for (const item of body.items) {
    const pluginId = String(item?.pluginId || "").trim();
    const manageToken = String(item?.manageToken || "").trim();
    if (!PLUGIN_ID_RE.test(pluginId) || !manageToken) continue;
    validItems.push({ pluginId, manageToken });
    if (!seenIds.has(pluginId)) {
      seenIds.add(pluginId);
      uniqueIds.push(pluginId);
    }
  }

  if (uniqueIds.length === 0) {
    return jsonResponse({ ok: true, statuses: [] });
  }

  const placeholders = uniqueIds.map((_, idx) => `?${idx + 1}`).join(", ");
  const [ownersRes, subsRes, statsRes] = await Promise.all([
    env.MARKET_DB.prepare(
      `SELECT plugin_id, manage_token_hash
       FROM plugin_owners
       WHERE plugin_id IN (${placeholders})`
    )
      .bind(...uniqueIds)
      .all(),
    env.MARKET_DB.prepare(
      `SELECT plugin_id, name, version, kind, author_name,
              pr_number, pr_url, branch_name, status, feedback,
              updated_at, created_at
       FROM plugin_submissions
       WHERE plugin_id IN (${placeholders})`
    )
      .bind(...uniqueIds)
      .all()
      .catch(() => ({ results: [] })),
    env.MARKET_DB.prepare(
      `SELECT plugin_id, health_status, yanked_reason, updated_at
       FROM plugin_stats
       WHERE plugin_id IN (${placeholders})`
    )
      .bind(...uniqueIds)
      .all()
      .catch(() => ({ results: [] })),
  ]);

  const ownersMap = new Map();
  for (const row of Array.isArray(ownersRes?.results) ? ownersRes.results : []) {
    if (row?.plugin_id && row?.manage_token_hash) {
      ownersMap.set(row.plugin_id, row.manage_token_hash);
    }
  }
  const subsMap = new Map();
  for (const row of Array.isArray(subsRes?.results) ? subsRes.results : []) {
    if (row?.plugin_id) {
      subsMap.set(row.plugin_id, row);
    }
  }
  const statsMap = new Map();
  for (const row of Array.isArray(statsRes?.results) ? statsRes.results : []) {
    if (row?.plugin_id) {
      statsMap.set(row.plugin_id, row);
    }
  }

  const entries = [];
  const authedIds = new Set();
  for (const item of validItems) {
    if (authedIds.has(item.pluginId)) continue;
    const expectedHash = ownersMap.get(item.pluginId);
    if (!expectedHash) continue;
    const providedHash = await computeSha256HexString(item.manageToken);
    if (!constantTimeEqual(providedHash, expectedHash)) continue;
    authedIds.add(item.pluginId);

    const subRow = subsMap.get(item.pluginId) || null;
    const statsRow = statsMap.get(item.pluginId) || null;

    let status;
    let feedback = null;
    const healthStatus = statsRow?.health_status || "healthy";
    const updatedAt = Number(subRow?.updated_at || statsRow?.updated_at || 0);

    if (!subRow && !statsRow) {
      status = "unknown";
    } else if (subRow?.status) {
      status = subRow.status;
      feedback =
        subRow.feedback ??
        (statsRow?.health_status === "yanked" ? statsRow?.yanked_reason || null : null);
    } else {
      status = statsRow?.health_status === "yanked" ? "yanked" : "published";
      feedback = statsRow?.health_status === "yanked" ? statsRow?.yanked_reason || null : null;
    }

    if (status === "published" && healthStatus === "yanked") {
      status = "yanked";
      feedback = feedback || statsRow?.yanked_reason || null;
    }

    entries.push({
      pluginId: item.pluginId,
      subRow,
      statsRow,
      status,
      feedback,
      healthStatus,
      updatedAt,
    });
  }

  let needCachePurge = false;
  if (botToken) {
    const MAX_PR_SYNC = 10;
    const toSync = entries
      .filter(
        (entry) =>
          entry.status === "pending_review" &&
          Number.isInteger(entry.subRow?.pr_number) &&
          entry.subRow.pr_number > 0
      )
      .slice(0, MAX_PR_SYNC);

    if (toSync.length > 0) {
      await Promise.allSettled(
        toSync.map(async (entry) => {
          const pr = await githubApi(
            botToken,
            "GET",
            `/repos/${upstreamRepo}/pulls/${entry.subRow.pr_number}`
          );
          const now = Date.now();
          if (pr?.merged === true) {
            const prMeta = extractPrMeta(pr);
            const prMergedAt = Date.parse(pr.merged_at || "") || 0;
            const statsUpdatedAt = Number(entry.statsRow?.updated_at || 0);

            if (prMeta.actionType === "yank") {
              entry.status = "yanked";
              entry.feedback = entry.statsRow?.yanked_reason || entry.subRow?.feedback || null;
              entry.updatedAt = Math.max(statsUpdatedAt, entry.updatedAt);
              await updateSubmissionStatusSafe(
                env.MARKET_DB,
                entry.pluginId,
                "yanked",
                entry.feedback,
                now
              );
            } else if (entry.healthStatus === "yanked") {
              if (prMergedAt > statsUpdatedAt) {
                entry.status = "published";
                entry.feedback = null;
                entry.updatedAt = now;
                await updateSubmissionStatusSafe(
                  env.MARKET_DB,
                  entry.pluginId,
                  "published",
                  null,
                  now
                );
                await restorePluginStats(env.MARKET_DB, entry.pluginId, now);
                entry.healthStatus = "healthy";
                needCachePurge = true;
              } else {
                entry.status = "yanked";
                entry.feedback = entry.statsRow?.yanked_reason || entry.subRow?.feedback || null;
                entry.updatedAt = Math.max(statsUpdatedAt, entry.updatedAt);
                await updateSubmissionStatusSafe(
                  env.MARKET_DB,
                  entry.pluginId,
                  "yanked",
                  entry.feedback,
                  now
                );
              }
            } else {
              entry.status = "published";
              entry.feedback = null;
              entry.updatedAt = now;
              await updateSubmissionStatusSafe(
                env.MARKET_DB,
                entry.pluginId,
                "published",
                null,
                now
              );
              needCachePurge = true;
            }
          } else if (pr?.state === "closed" && !pr?.merged) {
            entry.status = "changes_requested";
            entry.feedback =
              entry.subRow?.feedback || "审核 PR 已关闭，请根据反馈修改后重新提交。";
            entry.updatedAt = now;
            await updateSubmissionStatusSafe(
              env.MARKET_DB,
              entry.pluginId,
              "changes_requested",
              entry.feedback,
              now
            );
          }
        })
      );
    }
  }

  const statuses = entries.map((entry) => ({
    pluginId: entry.pluginId,
    status: entry.status,
    prNumber: entry.subRow?.pr_number ?? null,
    prUrl: entry.subRow?.pr_url ?? null,
    feedback: entry.feedback,
    healthStatus: entry.healthStatus,
    updatedAt: entry.updatedAt,
  }));

  if (needCachePurge) {
    await purgeRegistryCache(url.origin);
  }

  return jsonResponse({ ok: true, statuses });
}

async function handleWithdrawSubmission(request, env) {
  if (!env.MARKET_DB) return dbNotConfiguredResponse();

  const token = env.GITHUB_BOT_TOKEN;
  const upstreamRepo = getUpstreamRepo(env);
  if (!token) {
    return jsonResponse(
      { ok: false, error: "服务端未配置 GITHUB_BOT_TOKEN 密钥，请联系市场维护者" },
      500
    );
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: "请求体不是有效的 JSON" }, 400);
  }

  const pluginId = String(body?.pluginId || "").trim();
  const manageToken = String(body?.manageToken || "").trim();
  if (!PLUGIN_ID_RE.test(pluginId)) {
    return jsonResponse({ ok: false, error: `插件 ID "${pluginId}" 格式无效` }, 400);
  }

  const auth = await verifyPluginOwner(env.MARKET_DB, pluginId, manageToken);
  if (!auth.ok) {
    return jsonResponse({ ok: false, error: auth.error }, 403);
  }

  const subRow = await getSubmissionRowSafe(env.MARKET_DB, pluginId);
  if (
    !subRow ||
    (subRow.status !== "pending_review" && subRow.status !== "changes_requested")
  ) {
    return jsonResponse(
      {
        ok: false,
        error: subRow
          ? `当前投稿状态为 "${subRow.status}"，仅待审或需修改状态支持撤回`
          : "未找到可撤回的待审投稿记录",
      },
      409
    );
  }

  const defaultBranch = await githubGetDefaultBranch(token, upstreamRepo);
  const now = Date.now();

  if (Number.isInteger(subRow.pr_number) && subRow.pr_number > 0) {
    let pr = null;
    try {
      pr = await githubApi(token, "GET", `/repos/${upstreamRepo}/pulls/${subRow.pr_number}`);
    } catch (err) {
      if (err?.status !== 404) throw err;
    }
    if (pr?.merged === true) {
      await updateSubmissionStatusSafe(env.MARKET_DB, pluginId, "published", null, now);
      return jsonResponse(
        {
          ok: false,
          error: "该投稿已合并上线，无法撤回，如需下线请使用紧急下架",
        },
        409
      );
    }
  }

  const upstreamState = await githubGetFileJsonState(
    token,
    upstreamRepo,
    defaultBranch,
    `plugins/${pluginId}.json`
  );
  if (upstreamState.state === "error") {
    return jsonResponse(
      { ok: false, error: "暂时无法确认线上插件状态，请稍后重试" },
      502
    );
  }

  if (Number.isInteger(subRow.pr_number) && subRow.pr_number > 0) {
    await githubClosePrSafe(token, upstreamRepo, subRow.pr_number);
  }
  if (subRow.branch_name) {
    try {
      await githubDeleteBranch(token, upstreamRepo, subRow.branch_name);
    } catch {
      // Non-fatal branch cleanup error
    }
  }

  if (upstreamState.state === "exists") {
    await updateSubmissionStatusSafe(env.MARKET_DB, pluginId, "published", null, now);
    return jsonResponse({
      ok: true,
      pluginId,
      status: "published",
      releasedId: false,
      message: "已撤回待审更新并关闭关联 PR（线上已发布版本不受影响）。",
    });
  }

  await updateSubmissionStatusSafe(env.MARKET_DB, pluginId, "withdrawn", null, now);
  await env.MARKET_DB.prepare(`DELETE FROM plugin_owners WHERE plugin_id = ?1`)
    .bind(pluginId)
    .run();

  return jsonResponse({
    ok: true,
    pluginId,
    status: "withdrawn",
    releasedId: true,
    message: "已撤回待审投稿并关闭关联 PR，插件 ID 已释放可供重新使用。",
  });
}

async function handleAdminVerify(request, env) {
  const authError = requireAdmin(request, env);
  if (authError) return authError;
  return jsonResponse({ ok: true, configured: true });
}

async function handleAdminQueue(request, env) {
  const authError = requireAdmin(request, env);
  if (authError) return authError;

  const pendingMap = new Map();
  const yankedMap = new Map();
  const subMetaMap = new Map();
  const seenPrNumbers = new Set();

  if (env.MARKET_DB) {
    try {
      const subRes = await env.MARKET_DB.prepare(
        `SELECT plugin_id, name, version, kind, author_name,
                pr_number, pr_url, status, feedback, updated_at
         FROM plugin_submissions
         ORDER BY updated_at DESC`
      ).all();
      const rows = Array.isArray(subRes?.results) ? subRes.results : [];
      for (const row of rows) {
        subMetaMap.set(row.plugin_id, row);
        if (row.status === "pending_review" || row.status === "changes_requested") {
          pendingMap.set(row.plugin_id, {
            pluginId: row.plugin_id,
            name: row.name || row.plugin_id,
            version: row.version || "",
            kind: row.kind || "plugin",
            author: row.author_name || "Community Developer",
            status: row.status,
            prNumber: Number.isInteger(row.pr_number) ? row.pr_number : null,
            prUrl: row.pr_url || null,
            feedback: row.feedback || null,
            updatedAt: Number(row.updated_at || 0),
          });
          if (Number.isInteger(row.pr_number)) {
            seenPrNumbers.add(row.pr_number);
          }
        }
      }
    } catch {
      // Gracefully fall back when plugin_submissions table is not migrated yet
    }

    try {
      const statsRes = await env.MARKET_DB.prepare(
        `SELECT plugin_id, yanked_reason, updated_at
         FROM plugin_stats
         WHERE health_status = 'yanked'
         ORDER BY updated_at DESC`
      ).all();
      const rows = Array.isArray(statsRes?.results) ? statsRes.results : [];
      for (const row of rows) {
        const sub = subMetaMap.get(row.plugin_id);
        yankedMap.set(row.plugin_id, {
          pluginId: row.plugin_id,
          name: sub?.name || row.plugin_id,
          version: sub?.version || "",
          kind: sub?.kind || "plugin",
          author: sub?.author_name || "Community Developer",
          status: "yanked",
          prNumber: Number.isInteger(sub?.pr_number) ? sub.pr_number : null,
          prUrl: sub?.pr_url || null,
          feedback: row.yanked_reason || sub?.feedback || null,
          updatedAt: Number(row.updated_at || sub?.updated_at || 0),
        });
      }
    } catch {
      // Gracefully fall back when plugin_stats table is not initialized yet
    }
  }

  if (env.GITHUB_BOT_TOKEN) {
    const upstreamRepo = getUpstreamRepo(env);
    try {
      const prs = await githubApi(
        env.GITHUB_BOT_TOKEN,
        "GET",
        `/repos/${upstreamRepo}/pulls?state=open&per_page=100`
      );
      if (Array.isArray(prs)) {
        for (const pr of prs) {
          if (Number.isInteger(pr?.number) && seenPrNumbers.has(pr.number)) {
            continue;
          }
          const extracted = extractPrMeta(pr);
          if (!extracted.hasValidPluginId || extracted.actionType === "yank") {
            continue;
          }
          const existing = pendingMap.get(extracted.pluginId);
          if (existing) {
            if (!existing.prNumber && extracted.prNumber) {
              existing.prNumber = extracted.prNumber;
              existing.prUrl = extracted.prUrl;
              seenPrNumbers.add(extracted.prNumber);
              continue;
            }
            pendingMap.set(`pr:${extracted.prNumber}`, {
              pluginId: extracted.pluginId,
              name: extracted.name,
              version: extracted.version,
              kind: extracted.kind,
              author: extracted.author,
              status: extracted.status,
              prNumber: extracted.prNumber,
              prUrl: extracted.prUrl,
              feedback: extracted.feedback,
              updatedAt: extracted.updatedAt,
            });
          } else {
            pendingMap.set(extracted.pluginId, {
              pluginId: extracted.pluginId,
              name: extracted.name,
              version: extracted.version,
              kind: extracted.kind,
              author: extracted.author,
              status: extracted.status,
              prNumber: extracted.prNumber,
              prUrl: extracted.prUrl,
              feedback: extracted.feedback,
              updatedAt: extracted.updatedAt,
            });
          }
          if (Number.isInteger(extracted.prNumber)) {
            seenPrNumbers.add(extracted.prNumber);
          }
        }
      }
    } catch {
      // Keep D1 queue visible even if GitHub API is temporarily unavailable
    }
  }

  const pending = Array.from(pendingMap.values()).sort(
    (a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0)
  );
  const yanked = Array.from(yankedMap.values()).sort(
    (a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0)
  );

  return jsonResponse({ ok: true, pending, yanked });
}

async function handleAdminModerate(request, url, env) {
  const authError = requireAdmin(request, env);
  if (authError) return authError;

  const token = env.GITHUB_BOT_TOKEN;
  const upstreamRepo = getUpstreamRepo(env);
  if (!token) {
    return jsonResponse(
      { ok: false, error: "服务端未配置 GITHUB_BOT_TOKEN 密钥，请联系市场维护者" },
      500
    );
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: "请求体不是有效的 JSON" }, 400);
  }

  const pluginId = String(body?.pluginId || "").trim();
  const action = String(body?.action || "").trim();
  const reason =
    typeof body?.reason === "string" && body.reason.trim()
      ? body.reason.trim().slice(0, 500)
      : null;
  const requestedPr = Number(body?.prNumber);

  if (!PLUGIN_ID_RE.test(pluginId)) {
    return jsonResponse({ ok: false, error: `插件 ID "${pluginId}" 格式无效` }, 400);
  }
  if (!ALLOWED_MOD_ACTIONS.has(action)) {
    return jsonResponse({ ok: false, error: `不支持的治理操作 "${action}"` }, 400);
  }

  const subRow = env.MARKET_DB ? await getSubmissionRowSafe(env.MARKET_DB, pluginId) : null;
  const hasExplicitPr = Number.isInteger(requestedPr) && requestedPr > 0;
  const targetPrNumber = hasExplicitPr
    ? requestedPr
    : Number.isInteger(subRow?.pr_number) && subRow.pr_number > 0
      ? subRow.pr_number
      : null;

  const defaultBranch = await githubGetDefaultBranch(token, upstreamRepo);
  const now = Date.now();

  if (action === "approve") {
    let prMeta = null;
    if (targetPrNumber) {
      let pr = null;
      try {
        pr = await githubApi(token, "GET", `/repos/${upstreamRepo}/pulls/${targetPrNumber}`);
      } catch (err) {
        if (err?.status !== 404) throw err;
        if (hasExplicitPr) {
          return jsonResponse(
            { ok: false, error: `未找到 PR #${targetPrNumber}` },
            404
          );
        }
      }
      if (pr) {
        prMeta = extractPrMeta(pr);
        if (!pr.merged) {
          if (pr.state === "closed") {
            return jsonResponse(
              { ok: false, error: `PR #${targetPrNumber} 已关闭且未合并，无法直接审核通过` },
              409
            );
          }
          await githubApi(
            token,
            "PUT",
            `/repos/${upstreamRepo}/pulls/${targetPrNumber}/merge`,
            { merge_method: "squash" }
          );
        }
        const headBranch = pr.head?.repo?.full_name === upstreamRepo ? pr.head?.ref : null;
        if (headBranch || subRow?.branch_name) {
          try {
            await githubDeleteBranch(token, upstreamRepo, headBranch || subRow.branch_name);
          } catch {
            // Non-fatal branch cleanup error
          }
        }
      }
    }

    const manifestState = await githubGetFileJsonState(
      token,
      upstreamRepo,
      defaultBranch,
      `plugins/${pluginId}.json`
    );
    if (manifestState.state === "error") {
      throw manifestState.error || new Error(`无法读取 plugins/${pluginId}.json 状态`);
    }
    const manifestData = manifestState.file?.data || null;
    const keepYanked =
      prMeta?.actionType === "yank" || manifestData?.status === "yanked";

    if (keepYanked) {
      let existingStats = null;
      if (env.MARKET_DB) {
        try {
          existingStats = await env.MARKET_DB.prepare(
            `SELECT health_status, yanked_reason
             FROM plugin_stats
             WHERE plugin_id = ?1`
          )
            .bind(pluginId)
            .first();
        } catch {
          existingStats = null;
        }
        const yankReason =
          manifestData?.yankedReason ||
          existingStats?.yanked_reason ||
          subRow?.feedback ||
          "已下架";
        await setPluginStatsYanked(env.MARKET_DB, pluginId, yankReason, now);
        await upsertSubmissionSafe(env.MARKET_DB, {
          pluginId,
          name: subRow?.name || manifestData?.name || prMeta?.name || pluginId,
          version: subRow?.version || manifestData?.latestVersion || prMeta?.version || "",
          kind: subRow?.kind || manifestData?.kind || prMeta?.kind || "plugin",
          authorName:
            subRow?.author_name ||
            manifestData?.author?.name ||
            prMeta?.author ||
            "Community Developer",
          prNumber: targetPrNumber ?? subRow?.pr_number ?? null,
          prUrl: subRow?.pr_url || prMeta?.prUrl || null,
          branchName: subRow?.branch_name || null,
          status: "yanked",
          feedback: yankReason,
          now,
        });
      }

      await purgeRegistryCache(url.origin);
      return jsonResponse({
        ok: true,
        pluginId,
        action,
        status: "yanked",
        message: prMeta
          ? `已合并下架同步 PR #${targetPrNumber}，插件保持下架状态。`
          : "插件当前为下架状态，未恢复上架。",
      });
    }

    let indexUpdated = false;
    let indexUpdateWarning = null;
    let prunedReleases = [];
    let pruneWarning = null;
    if (manifestData && typeof manifestData === "object") {
      try {
        const indexResult = await updateRegistryIndexInRepo(
          token,
          upstreamRepo,
          defaultBranch,
          pluginId,
          "upsert",
          null,
          null,
          manifestData
        );
        indexUpdated = Boolean(indexResult?.updated);
      } catch (err) {
        indexUpdateWarning = err?.message || "写入 dist/registry.json 失败";
      }

      try {
        const pruneRes = await pruneOldPluginReleases(
          token,
          upstreamRepo,
          defaultBranch,
          pluginId,
          manifestData,
          MAX_RETAINED_RELEASES_PER_PLUGIN
        );
        prunedReleases = pruneRes.deleted || [];
      } catch (err) {
        pruneWarning = err?.message || "清理旧版本包失败";
      }
    }

    if (env.MARKET_DB) {
      await upsertSubmissionSafe(env.MARKET_DB, {
        pluginId,
        name: subRow?.name || manifestData?.name || prMeta?.name || pluginId,
        version: subRow?.version || manifestData?.latestVersion || prMeta?.version || "",
        kind: subRow?.kind || manifestData?.kind || prMeta?.kind || "plugin",
        authorName:
          subRow?.author_name ||
          manifestData?.author?.name ||
          prMeta?.author ||
          "Community Developer",
        prNumber: targetPrNumber ?? subRow?.pr_number ?? null,
        prUrl: subRow?.pr_url || prMeta?.prUrl || null,
        branchName: subRow?.branch_name || null,
        status: "published",
        feedback: null,
        now,
      });
      await restorePluginStats(env.MARKET_DB, pluginId, now);
    }

    await purgeRegistryCache(url.origin);
    const baseMessage = prMeta
      ? `已合并 PR #${targetPrNumber} 并标记为已上线`
      : "已标记为已上线";
    const prunedSuffix =
      prunedReleases.length > 0
        ? `（已清理 ${prunedReleases.length} 个更早旧版本包，保留最新 ${MAX_RETAINED_RELEASES_PER_PLUGIN} 个版本）`
        : "";
    const combinedWarning = [indexUpdateWarning, pruneWarning].filter(Boolean).join("；") || null;
    return jsonResponse({
      ok: true,
      pluginId,
      action,
      status: "published",
      indexUpdated,
      prunedReleases,
      ...(combinedWarning ? { warning: combinedWarning } : {}),
      message: indexUpdated
        ? `${baseMessage}，市场索引与缓存已同步更新${prunedSuffix}。`
        : indexUpdateWarning
          ? `${baseMessage}，但自动更新市场索引失败（${indexUpdateWarning}），请等待或检查 GitHub Actions 重建${prunedSuffix}。`
          : `${baseMessage}并刷新市场缓存${prunedSuffix}。`,
    });
  }

  if (action === "request_changes") {
    const finalReason = reason || "请根据维护者审核意见修改后重新提交。";
    let pr = null;
    if (targetPrNumber) {
      try {
        pr = await githubApi(token, "GET", `/repos/${upstreamRepo}/pulls/${targetPrNumber}`);
      } catch (err) {
        if (err?.status !== 404) throw err;
        if (hasExplicitPr) {
          return jsonResponse(
            { ok: false, error: `未找到 PR #${targetPrNumber}` },
            404
          );
        }
      }
      if (hasExplicitPr && (!pr || pr.state !== "open")) {
        return jsonResponse(
          {
            ok: false,
            error: `PR #${targetPrNumber} 当前状态为 ${pr?.state || "unknown"}${pr?.merged ? "（已合并）" : ""}，无法要求修改`,
          },
          409
        );
      }
    }

    if (pr && pr.state === "open") {
      await githubApi(
        token,
        "POST",
        `/repos/${upstreamRepo}/issues/${targetPrNumber}/comments`,
        {
          body: [
            "### 审核意见：需要修改",
            "",
            finalReason,
            "",
            "---",
            "*由 Universal Office 管理员控制台自动发送并关闭本 PR，修改后可在客户端重新提交。*",
          ].join("\n"),
        }
      );
      await githubClosePrSafe(token, upstreamRepo, targetPrNumber);
      const headBranch = pr.head?.repo?.full_name === upstreamRepo ? pr.head?.ref : null;
      if (headBranch || subRow?.branch_name) {
        try {
          await githubDeleteBranch(token, upstreamRepo, headBranch || subRow.branch_name);
        } catch {
          // Non-fatal branch cleanup error
        }
      }

      if (env.MARKET_DB) {
        const extracted = extractPrMeta(pr);
        await upsertSubmissionSafe(env.MARKET_DB, {
          pluginId,
          name: subRow?.name || extracted.name || pluginId,
          version: subRow?.version || extracted.version || "",
          kind: subRow?.kind || extracted.kind || "plugin",
          authorName: subRow?.author_name || extracted.author || "Community Developer",
          prNumber: targetPrNumber,
          prUrl: subRow?.pr_url || extracted.prUrl || null,
          branchName: subRow?.branch_name || pr.head?.ref || null,
          status: "changes_requested",
          feedback: finalReason,
          now,
        });
      }

      return jsonResponse({
        ok: true,
        pluginId,
        action,
        status: "changes_requested",
        message: `已在 PR #${targetPrNumber} 留言整改意见并关闭 PR。`,
      });
    }

    // No explicit PR and no open PR: treat as yank on live plugin (only if it exists)
    const [existingManifest, registryFile] = await Promise.all([
      githubGetFileJson(token, upstreamRepo, defaultBranch, `plugins/${pluginId}.json`),
      githubGetFileJson(token, upstreamRepo, defaultBranch, "dist/registry.json"),
    ]);
    if (!existingManifest?.data && !registryContainsPlugin(registryFile, pluginId)) {
      return jsonResponse(
        { ok: false, error: `未找到打开的 PR，且市场仓库中不存在插件 "${pluginId}"` },
        404
      );
    }

    if (env.MARKET_DB) {
      await setPluginStatsYanked(env.MARKET_DB, pluginId, finalReason, now);
    }
    let manifestData = existingManifest?.data || null;
    if (existingManifest?.data) {
      const putResult = await githubPutFileWithRetry(
        token,
        upstreamRepo,
        defaultBranch,
        `plugins/${pluginId}.json`,
        `chore(moderate): yank ${pluginId} pending changes`,
        (data) => {
          if (!data || typeof data !== "object") return null;
          const updated = {
            ...data,
            status: "yanked",
            yankedReason: finalReason,
          };
          delete updated.deprecatedReason;
          return {
            content: encodeUtf8Base64(JSON.stringify(updated, null, 2) + "\n"),
            data: updated,
          };
        },
        { initialSha: existingManifest.sha, initialData: existingManifest.data }
      );
      if (putResult?.data) manifestData = putResult.data;
    }
    await updateRegistryIndexInRepo(
      token,
      upstreamRepo,
      defaultBranch,
      pluginId,
      "yank",
      finalReason,
      registryFile
    );
    if (env.MARKET_DB) {
      await upsertSubmissionSafe(env.MARKET_DB, {
        pluginId,
        name: subRow?.name || manifestData?.name || pluginId,
        version: subRow?.version || manifestData?.latestVersion || "",
        kind: subRow?.kind || manifestData?.kind || "plugin",
        authorName:
          subRow?.author_name || manifestData?.author?.name || "Community Developer",
        prNumber: subRow?.pr_number ?? null,
        prUrl: subRow?.pr_url ?? null,
        branchName: subRow?.branch_name ?? null,
        status: "yanked",
        feedback: finalReason,
        now,
      });
    }
    await purgeRegistryCache(url.origin);
    return jsonResponse({
      ok: true,
      pluginId,
      action,
      status: "yanked",
      message: "未检测到打开的 PR，已按整改下架处理并刷新市场缓存。",
    });
  }

  if (action === "yank") {
    const finalReason = reason || "管理员下架";
    const [existingManifest, registryFile] = await Promise.all([
      githubGetFileJson(token, upstreamRepo, defaultBranch, `plugins/${pluginId}.json`),
      githubGetFileJson(token, upstreamRepo, defaultBranch, "dist/registry.json"),
    ]);
    if (!existingManifest?.data && !registryContainsPlugin(registryFile, pluginId)) {
      return jsonResponse(
        { ok: false, error: `未在市场仓库或索引中找到插件 "${pluginId}"` },
        404
      );
    }

    if (env.MARKET_DB) {
      await setPluginStatsYanked(env.MARKET_DB, pluginId, finalReason, now);
    }
    let manifestData = existingManifest?.data || null;
    if (existingManifest?.data) {
      const putResult = await githubPutFileWithRetry(
        token,
        upstreamRepo,
        defaultBranch,
        `plugins/${pluginId}.json`,
        `chore(moderate): yank ${pluginId} via admin gateway`,
        (data) => {
          if (!data || typeof data !== "object") return null;
          const updated = {
            ...data,
            status: "yanked",
            yankedReason: finalReason,
          };
          delete updated.deprecatedReason;
          return {
            content: encodeUtf8Base64(JSON.stringify(updated, null, 2) + "\n"),
            data: updated,
          };
        },
        { initialSha: existingManifest.sha, initialData: existingManifest.data }
      );
      if (putResult?.data) manifestData = putResult.data;
    }
    await updateRegistryIndexInRepo(
      token,
      upstreamRepo,
      defaultBranch,
      pluginId,
      "yank",
      finalReason,
      registryFile
    );
    if (env.MARKET_DB) {
      await upsertSubmissionSafe(env.MARKET_DB, {
        pluginId,
        name: subRow?.name || manifestData?.name || pluginId,
        version: subRow?.version || manifestData?.latestVersion || "",
        kind: subRow?.kind || manifestData?.kind || "plugin",
        authorName:
          subRow?.author_name || manifestData?.author?.name || "Community Developer",
        prNumber: subRow?.pr_number ?? null,
        prUrl: subRow?.pr_url ?? null,
        branchName: subRow?.branch_name ?? null,
        status: "yanked",
        feedback: finalReason,
        now,
      });
    }
    await purgeRegistryCache(url.origin);
    return jsonResponse({
      ok: true,
      pluginId,
      action,
      status: "yanked",
      message: "已下架该插件，同步更新仓库清单与索引并刷新市场缓存。",
    });
  }

  if (action === "restore") {
    const [existingManifest, registryFile] = await Promise.all([
      githubGetFileJson(token, upstreamRepo, defaultBranch, `plugins/${pluginId}.json`),
      githubGetFileJson(token, upstreamRepo, defaultBranch, "dist/registry.json"),
    ]);
    if (!existingManifest?.data && !registryContainsPlugin(registryFile, pluginId)) {
      return jsonResponse(
        { ok: false, error: `未在市场仓库或索引中找到插件 "${pluginId}"` },
        404
      );
    }

    if (env.MARKET_DB) {
      await restorePluginStats(env.MARKET_DB, pluginId, now);
    }
    let restoredManifestData = existingManifest?.data || null;
    if (existingManifest?.data) {
      const putResult = await githubPutFileWithRetry(
        token,
        upstreamRepo,
        defaultBranch,
        `plugins/${pluginId}.json`,
        `chore(moderate): restore ${pluginId} via admin gateway`,
        (data) => {
          if (!data || typeof data !== "object") return null;
          const updated = { ...data };
          delete updated.status;
          delete updated.yankedReason;
          delete updated.deprecatedReason;
          return {
            content: encodeUtf8Base64(JSON.stringify(updated, null, 2) + "\n"),
            data: updated,
          };
        },
        { initialSha: existingManifest.sha, initialData: existingManifest.data }
      );
      if (putResult?.data) restoredManifestData = putResult.data;
    }
    await updateRegistryIndexInRepo(
      token,
      upstreamRepo,
      defaultBranch,
      pluginId,
      "restore",
      null,
      registryFile,
      restoredManifestData
    );
    if (env.MARKET_DB) {
      await updateSubmissionStatusSafe(env.MARKET_DB, pluginId, "published", null, now);
    }
    await purgeRegistryCache(url.origin);
    return jsonResponse({
      ok: true,
      pluginId,
      action,
      status: "published",
      message: "已恢复该插件上架状态并刷新市场缓存。",
    });
  }

  // action === "delete"
  const manifestFile = await githubGetFileJson(
    token,
    upstreamRepo,
    defaultBranch,
    `plugins/${pluginId}.json`
  );
  if (manifestFile?.data?.trustTier === "official") {
    return jsonResponse(
      { ok: false, error: "官方认证插件受保护，禁止通过治理接口删除" },
      403
    );
  }

  const registryFile = await githubGetFileJson(
    token,
    upstreamRepo,
    defaultBranch,
    "dist/registry.json"
  );
  if (registryFile?.data && Array.isArray(registryFile.data.plugins)) {
    const matched = registryFile.data.plugins.find((item) => item?.id === pluginId);
    if (matched?.trustTier === "official") {
      return jsonResponse(
        { ok: false, error: "官方认证插件受保护，禁止通过治理接口删除" },
        403
      );
    }
  }

  const deleteMsg = `chore(moderate): delete ${pluginId} via admin gateway`;
  if (manifestFile?.sha) {
    await githubDeleteFile(
      token,
      upstreamRepo,
      defaultBranch,
      `plugins/${pluginId}.json`,
      manifestFile.sha,
      deleteMsg
    );
  }

  const assetPrefix = `assets/${pluginId}/`;
  let cachedTree = null;
  const loadRepoTree = async () => {
    if (!cachedTree) {
      cachedTree = await githubListRepoTree(token, upstreamRepo, defaultBranch);
    }
    return cachedTree;
  };

  const releaseTargets = await listPluginReleaseTargets(
    token,
    upstreamRepo,
    defaultBranch,
    pluginId,
    loadRepoTree
  );

  for (const target of releaseTargets) {
    await githubDeleteFile(token, upstreamRepo, defaultBranch, target.path, target.sha, deleteMsg);
  }

  let assetTargets = [];
  let fallbackRecursiveAssets = false;
  try {
    const tree = await loadRepoTree();
    assetTargets = tree.entries
      .filter((entry) => entry?.type === "blob" && entry.sha && entry.path?.startsWith(assetPrefix))
      .map((entry) => ({ path: entry.path, sha: entry.sha }));
    if (tree.truncated) {
      fallbackRecursiveAssets = true;
    }
  } catch {
    fallbackRecursiveAssets = true;
  }

  for (const target of assetTargets) {
    await githubDeleteFile(token, upstreamRepo, defaultBranch, target.path, target.sha, deleteMsg);
  }
  if (fallbackRecursiveAssets) {
    await githubDeleteDirRecursive(
      token,
      upstreamRepo,
      defaultBranch,
      `assets/${pluginId}`,
      deleteMsg
    );
  }

  if (registryFile?.data && Array.isArray(registryFile.data.plugins)) {
    await updateRegistryIndexInRepo(
      token,
      upstreamRepo,
      defaultBranch,
      pluginId,
      "delete",
      reason,
      registryFile
    );
  }

  if (targetPrNumber) {
    await githubClosePrSafe(token, upstreamRepo, targetPrNumber);
  }
  if (subRow?.branch_name) {
    try {
      await githubDeleteBranch(token, upstreamRepo, subRow.branch_name);
    } catch {
      // Non-fatal branch cleanup error
    }
  }

  if (env.MARKET_DB) {
    await purgePluginFromD1(env.MARKET_DB, pluginId);
  }

  await purgeRegistryCache(url.origin);
  return jsonResponse({
    ok: true,
    pluginId,
    action: "delete",
    status: "deleted",
    message: "已彻底删除该插件的仓库文件、索引条目与 D1 记录，插件 ID 已释放。",
  });
}

async function handleAdminSyncD1(request, url, env) {
  const authError = requireAdmin(request, env);
  if (authError) return authError;

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: "请求体不是有效的 JSON" }, 400);
  }

  const pluginId = String(body?.pluginId || "").trim();
  const action = String(body?.action || "").trim();
  const reason =
    typeof body?.reason === "string" && body.reason.trim()
      ? body.reason.trim().slice(0, 500)
      : null;

  if (!PLUGIN_ID_RE.test(pluginId)) {
    return jsonResponse({ ok: false, error: `插件 ID "${pluginId}" 格式无效` }, 400);
  }
  if (!ALLOWED_SYNC_ACTIONS.has(action)) {
    return jsonResponse({ ok: false, error: `不支持的同步操作 "${action}"` }, 400);
  }

  const now = Date.now();
  if (env.MARKET_DB) {
    if (action === "delete") {
      await purgePluginFromD1(env.MARKET_DB, pluginId);
    } else if (action === "yank") {
      const finalReason = reason || "管理员下架";
      await setPluginStatsYanked(env.MARKET_DB, pluginId, finalReason, now);
      await updateSubmissionStatusSafe(env.MARKET_DB, pluginId, "yanked", finalReason, now);
    } else if (action === "restore") {
      await restorePluginStats(env.MARKET_DB, pluginId, now);
      await updateSubmissionStatusSafe(env.MARKET_DB, pluginId, "published", null, now);
    } else if (action === "deprecate") {
      await updateSubmissionStatusSafe(env.MARKET_DB, pluginId, "published", reason, now);
    }
  }

  await purgeRegistryCache(url.origin);
  return jsonResponse({
    ok: true,
    pluginId,
    action,
    d1Bound: Boolean(env.MARKET_DB),
    cachePurged: true,
  });
}

async function ensureFeedbackTable(db) {
  if (feedbackTableEnsured || !db) return;
  await db.batch([
    db.prepare(
      `CREATE TABLE IF NOT EXISTS feedback_reports (
         id INTEGER PRIMARY KEY AUTOINCREMENT,
         ticket_id TEXT NOT NULL UNIQUE,
         category TEXT NOT NULL
           CHECK (category IN ('bug', 'feature', 'plugin', 'ai_sync', 'developer')),
         title TEXT NOT NULL,
         description TEXT NOT NULL,
         plugin_id TEXT,
         sdk_ref TEXT,
         contact TEXT,
         device_hash TEXT NOT NULL,
         env_json TEXT NOT NULL DEFAULT '{}',
         logs_excerpt TEXT,
         screenshot_count INTEGER NOT NULL DEFAULT 0,
         screenshots_json TEXT,
         issue_number INTEGER,
         issue_url TEXT,
         status TEXT NOT NULL DEFAULT 'open'
           CHECK (status IN ('open', 'triaged', 'resolved', 'closed')),
         created_at INTEGER NOT NULL,
         updated_at INTEGER NOT NULL
       )`
    ),
    db.prepare(
      `CREATE INDEX IF NOT EXISTS idx_feedback_reports_device_created
         ON feedback_reports (device_hash, created_at)`
    ),
    db.prepare(
      `CREATE INDEX IF NOT EXISTS idx_feedback_reports_status_created
         ON feedback_reports (status, created_at)`
    ),
  ]);
  feedbackTableEnsured = true;
}

function generateFeedbackTicketId() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  let suffix = "";
  for (let i = 0; i < bytes.length; i += 1) {
    suffix += alphabet[bytes[i] & 31];
  }
  return `FB-${new Date().getUTCFullYear()}-${suffix}`;
}

function sanitizeFeedbackEnvironment(rawEnv) {
  if (!rawEnv || typeof rawEnv !== "object" || Array.isArray(rawEnv)) {
    return { obj: {}, json: "{}" };
  }
  const clean = {};
  const entries = Object.entries(rawEnv).slice(0, 32);
  for (const [rawKey, rawVal] of entries) {
    const key = String(rawKey || "").trim().slice(0, 64);
    if (!key) continue;
    if (typeof rawVal === "string") {
      clean[key] = rawVal.trim().slice(0, 256);
    } else if (typeof rawVal === "number" && Number.isFinite(rawVal)) {
      clean[key] = rawVal;
    } else if (typeof rawVal === "boolean") {
      clean[key] = rawVal;
    } else if (Array.isArray(rawVal)) {
      clean[key] = rawVal
        .slice(0, 40)
        .map((item) => String(item ?? "").trim().slice(0, 96))
        .filter(Boolean);
    }
  }
  let json = JSON.stringify(clean);
  if (json.length > 4096) {
    const trimmed = {};
    for (const [k, v] of Object.entries(clean)) {
      const candidate = { ...trimmed, [k]: v };
      if (JSON.stringify(candidate).length > 4096) break;
      trimmed[k] = v;
    }
    json = JSON.stringify(trimmed);
    return { obj: trimmed, json };
  }
  return { obj: clean, json };
}

function validateFeedbackScreenshots(rawScreenshots) {
  if (rawScreenshots === undefined || rawScreenshots === null) {
    return { ok: true, screenshots: [] };
  }
  if (!Array.isArray(rawScreenshots)) {
    return { ok: false, error: "screenshots 字段格式无效" };
  }
  if (rawScreenshots.length > MAX_FEEDBACK_SCREENSHOTS) {
    return {
      ok: false,
      error: `最多只能附带 ${MAX_FEEDBACK_SCREENSHOTS} 张截图`,
    };
  }
  const allowedMimes = new Set(["image/png", "image/jpeg", "image/webp"]);
  const normalized = [];
  for (let i = 0; i < rawScreenshots.length; i += 1) {
    const item = rawScreenshots[i];
    if (!item || typeof item !== "object") {
      return { ok: false, error: `第 ${i + 1} 张截图数据格式无效` };
    }
    const name = String(item.name || "").trim().slice(0, 160);
    const mimeType = String(item.mimeType || "").trim().toLowerCase();
    const dataUrl = String(item.dataUrl || "").trim();
    if (!name) {
      return { ok: false, error: `第 ${i + 1} 张截图缺少文件名` };
    }
    if (!allowedMimes.has(mimeType)) {
      return { ok: false, error: `第 ${i + 1} 张截图格式不受支持（仅支持 png/jpeg/webp）` };
    }
    if (
      !dataUrl ||
      dataUrl.length > MAX_FEEDBACK_SCREENSHOT_DATA_URL_LEN ||
      !FEEDBACK_DATA_URL_RE.test(dataUrl) ||
      !dataUrl.startsWith(`data:${mimeType};base64,`)
    ) {
      return { ok: false, error: `第 ${i + 1} 张截图内容无效或超过大小限制` };
    }
    normalized.push({ name, mimeType, dataUrl });
  }
  return { ok: true, screenshots: normalized };
}

function buildFeedbackGitHubIssuePayload({
  ticketId,
  category,
  title,
  description,
  pluginId,
  sdkRef,
  environment,
  logsExcerpt,
  screenshotCount,
}) {
  const categoryMeta = {
    bug: { label: "bug", display: "Bug 反馈" },
    feature: { label: "enhancement", display: "功能建议" },
    plugin: { label: "plugin", display: "插件问题" },
    ai_sync: { label: "ai-sync", display: "AI 与同步" },
    developer: { label: "developer", display: "开发者与 SDK" },
  };
  const meta = categoryMeta[category] || { label: "bug", display: category };
  const labels = ["user-feedback", meta.label];
  if (environment?.layoutMode === "mobile") {
    labels.push("mobile");
  }

  const singleLineTitle = title.replace(/[\r\n]+/g, " ").trim();
  const issueTitle = `[${meta.display}] ${singleLineTitle}`.slice(0, 240);

  const metaLines = [
    `- **工单编号**: \`${ticketId}\``,
    `- **反馈分类**: ${meta.display} (\`${category}\`)`,
  ];
  if (pluginId) {
    metaLines.push(`- **关联插件**: \`${pluginId}\``);
  }
  if (sdkRef) {
    metaLines.push(`- **SDK / 模块参考**: \`${sdkRef}\``);
  }
  if (screenshotCount > 0) {
    metaLines.push(`- **附带截图**：${screenshotCount} 张（保存在后台数据库）`);
  }

  const envEntries = Object.entries(environment || {});
  const envSection =
    envEntries.length > 0
      ? [
          "### 环境信息",
          "",
          ...envEntries.map(([k, v]) => {
            const formatted = Array.isArray(v)
              ? v.length > 0
                ? v.join(", ")
                : "(none)"
              : String(v);
            return `- **${k}**: \`${formatted.replace(/`/g, "'")}\``;
          }),
        ].join("\n")
      : "";

  const sections = [
    "### 反馈摘要",
    "",
    metaLines.join("\n"),
  ];

  if (envSection) {
    sections.push("", envSection);
  }

  sections.push("", "### 详细描述", "", description);

  if (logsExcerpt) {
    const cappedLogs =
      logsExcerpt.length > MAX_FEEDBACK_ISSUE_LOGS_CHARS
        ? `${logsExcerpt.slice(0, MAX_FEEDBACK_ISSUE_LOGS_CHARS)}\n... [truncated for GitHub Issue]`
        : logsExcerpt;
    const safeLogs = cappedLogs.replace(/```/g, "` ` `");
    sections.push(
      "",
      "<details>",
      "<summary>脱敏运行日志</summary>",
      "",
      "```text",
      safeLogs,
      "```",
      "",
      "</details>"
    );
  }

  sections.push("", "---", `*由 Universal Office 应用内问题反馈自动创建（单号：${ticketId}）*`);

  return {
    issueTitle,
    issueBody: sections.join("\n"),
    labels,
  };
}

async function handleFeedback(request, env) {
  const contentLengthHeader = request.headers.get("Content-Length");
  if (contentLengthHeader) {
    const declaredLen = Number(contentLengthHeader);
    if (Number.isFinite(declaredLen) && declaredLen > MAX_FEEDBACK_BODY_BYTES) {
      return jsonResponse({ ok: false, error: "请求体超过 2 MB 大小限制" }, 400);
    }
  }

  let rawText;
  try {
    rawText = await request.text();
  } catch {
    return jsonResponse({ ok: false, error: "读取请求体失败" }, 400);
  }

  if (new TextEncoder().encode(rawText).byteLength > MAX_FEEDBACK_BODY_BYTES) {
    return jsonResponse({ ok: false, error: "请求体超过 2 MB 大小限制" }, 400);
  }

  let body;
  try {
    body = JSON.parse(rawText);
  } catch {
    return jsonResponse({ ok: false, error: "请求体不是有效的 JSON" }, 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return jsonResponse({ ok: false, error: "请求体必须为 JSON 对象" }, 400);
  }

  const category = String(body.category || "").trim();
  const title = String(body.title || "").trim();
  const description = String(body.description || "").trim();

  if (!ALLOWED_FEEDBACK_CATEGORIES.has(category)) {
    return jsonResponse({ ok: false, error: `不支持的反馈分类 "${category}"` }, 400);
  }
  if (!title || title.length > 140) {
    return jsonResponse({ ok: false, error: "反馈标题不能为空且不能超过 140 字" }, 400);
  }
  if (!description || description.length > 4000) {
    return jsonResponse({ ok: false, error: "问题描述不能为空且不能超过 4000 字" }, 400);
  }

  let deviceHash = String(body.deviceHash || "").trim();
  if (!DEVICE_HASH_RE.test(deviceHash)) {
    const ip =
      request.headers.get("CF-Connecting-IP") ||
      (request.headers.get("X-Forwarded-For") || "").split(",")[0].trim() ||
      "anon";
    deviceHash = (await computeSha256HexString(ip)).slice(0, 32);
  }

  const pluginId =
    typeof body.pluginId === "string" && body.pluginId.trim()
      ? body.pluginId.trim().slice(0, 80)
      : null;
  const sdkRef =
    typeof body.sdkRef === "string" && body.sdkRef.trim()
      ? body.sdkRef.trim().slice(0, 120)
      : null;
  const contact =
    typeof body.contact === "string" && body.contact.trim()
      ? body.contact.trim().slice(0, 120)
      : null;

  const { obj: sanitizedEnv, json: envJson } = sanitizeFeedbackEnvironment(body.environment);
  const rawLogs = typeof body.diagnosticLogs === "string" ? body.diagnosticLogs.trim() : "";
  const logsExcerpt = rawLogs
    ? rawLogs.length > MAX_FEEDBACK_LOGS_CHARS
      ? rawLogs.slice(0, MAX_FEEDBACK_LOGS_CHARS)
      : rawLogs
    : null;

  const screenshotCheck = validateFeedbackScreenshots(body.screenshots);
  if (!screenshotCheck.ok) {
    return jsonResponse({ ok: false, error: screenshotCheck.error }, 400);
  }
  const screenshots = screenshotCheck.screenshots;
  const screenshotCount = screenshots.length;
  const screenshotsJson = screenshotCount > 0 ? JSON.stringify(screenshots) : null;

  const now = Date.now();
  let ticketId = generateFeedbackTicketId();
  let dbInserted = false;

  if (env.MARKET_DB) {
    try {
      await ensureFeedbackTable(env.MARKET_DB);

      const rateRow = await env.MARKET_DB.prepare(
        `SELECT COUNT(*) AS cnt
         FROM feedback_reports
         WHERE device_hash = ?1 AND created_at >= ?2`
      )
        .bind(deviceHash, now - FEEDBACK_RATE_LIMIT_WINDOW_MS)
        .first();

      if (Number(rateRow?.cnt || 0) >= FEEDBACK_RATE_LIMIT_MAX) {
        return jsonResponse(
          {
            ok: false,
            code: "RATE_LIMITED",
            error: "提交过于频繁，请 10 分钟后再试",
          },
          429
        );
      }

      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          await env.MARKET_DB.prepare(
            `INSERT INTO feedback_reports (
               ticket_id, category, title, description,
               plugin_id, sdk_ref, contact, device_hash,
               env_json, logs_excerpt, screenshot_count, screenshots_json,
               status, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 'open', ?13, ?13)`
          )
            .bind(
              ticketId,
              category,
              title,
              description,
              pluginId,
              sdkRef,
              contact,
              deviceHash,
              envJson,
              logsExcerpt,
              screenshotCount,
              screenshotsJson,
              now
            )
            .run();
          dbInserted = true;
          break;
        } catch (insertErr) {
          const msg = String(insertErr?.message || insertErr || "");
          if (attempt === 0 && /unique/i.test(msg)) {
            ticketId = generateFeedbackTicketId();
            continue;
          }
          throw insertErr;
        }
      }
    } catch (dbErr) {
      console.error("[feedback] D1 write failed:", dbErr?.message || dbErr);
    }
  }

  let issueNumber = null;
  let issueUrl = null;
  let githubSynced = false;

  const token = String(env.GITHUB_BOT_TOKEN || "").trim();
  if (token) {
    const feedbackRepo = String(env.FEEDBACK_REPO || "linyanyuan/universal-office").trim();
    const { issueTitle, issueBody, labels } = buildFeedbackGitHubIssuePayload({
      ticketId,
      category,
      title,
      description,
      pluginId,
      sdkRef,
      environment: sanitizedEnv,
      logsExcerpt,
      screenshotCount,
    });

    try {
      let createdIssue = null;
      try {
        createdIssue = await githubApi(token, "POST", `/repos/${feedbackRepo}/issues`, {
          title: issueTitle,
          body: issueBody,
          labels,
        });
      } catch (err) {
        if (err?.status === 422) {
          createdIssue = await githubApi(token, "POST", `/repos/${feedbackRepo}/issues`, {
            title: issueTitle,
            body: issueBody,
          });
        } else {
          throw err;
        }
      }

      if (createdIssue && typeof createdIssue === "object") {
        issueNumber = Number.isInteger(createdIssue.number) ? createdIssue.number : null;
        issueUrl = typeof createdIssue.html_url === "string" ? createdIssue.html_url : null;
        githubSynced = Boolean(issueNumber || issueUrl);
      }
    } catch (ghErr) {
      console.warn("[feedback] GitHub issue sync failed:", ghErr?.message || ghErr);
    }

    if (githubSynced && dbInserted && env.MARKET_DB) {
      try {
        await env.MARKET_DB.prepare(
          `UPDATE feedback_reports
           SET issue_number = ?2, issue_url = ?3, updated_at = ?4
           WHERE ticket_id = ?1`
        )
          .bind(ticketId, issueNumber, issueUrl, Date.now())
          .run();
      } catch (updateErr) {
        console.warn("[feedback] Failed to update issue metadata in D1:", updateErr?.message || updateErr);
      }
    }
  }

  if (!dbInserted && !githubSynced) {
    return jsonResponse(
      { ok: false, code: "FEEDBACK_UNAVAILABLE", error: "反馈服务暂不可用" },
      503
    );
  }

  return jsonResponse({
    ok: true,
    ticketId,
    issueNumber,
    issueUrl,
    githubSynced,
    createdAt: now,
  });
}

async function handleAdminFeedbackList(request, url, env) {
  const authError = requireAdmin(request, env);
  if (authError) return authError;
  if (!env.MARKET_DB) return dbNotConfiguredResponse();

  await ensureFeedbackTable(env.MARKET_DB);

  const statusParam = String(url.searchParams.get("status") || "").trim();
  const categoryParam = String(url.searchParams.get("category") || "").trim();
  const rawLimit = Number(url.searchParams.get("limit") || 50);
  const limit = Number.isFinite(rawLimit)
    ? Math.max(1, Math.min(100, Math.floor(rawLimit)))
    : 50;

  const conditions = [];
  const binds = [];

  if (statusParam && statusParam !== "all") {
    if (!ALLOWED_FEEDBACK_STATUSES.has(statusParam)) {
      return jsonResponse({ ok: false, error: `不支持的状态筛选 "${statusParam}"` }, 400);
    }
    binds.push(statusParam);
    conditions.push(`status = ?${binds.length}`);
  }

  if (categoryParam && categoryParam !== "all") {
    if (!ALLOWED_FEEDBACK_CATEGORIES.has(categoryParam)) {
      return jsonResponse({ ok: false, error: `不支持的分类筛选 "${categoryParam}"` }, 400);
    }
    binds.push(categoryParam);
    conditions.push(`category = ?${binds.length}`);
  }

  binds.push(limit);
  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const sql = `SELECT ticket_id, category, title, description, plugin_id, sdk_ref, contact,
                      env_json, logs_excerpt, screenshot_count, issue_number, issue_url,
                      status, created_at, updated_at
               FROM feedback_reports
               ${whereClause}
               ORDER BY created_at DESC
               LIMIT ?${binds.length}`;

  const res = await env.MARKET_DB.prepare(sql).bind(...binds).all();
  const rows = Array.isArray(res?.results) ? res.results : [];

  const items = rows.map((row) => ({
    ticketId: row.ticket_id,
    category: row.category,
    title: row.title,
    description: row.description,
    pluginId: row.plugin_id || null,
    sdkRef: row.sdk_ref || null,
    contact: row.contact || null,
    env: safeJsonParse(row.env_json || "{}", {}),
    logsExcerpt: row.logs_excerpt || null,
    screenshotCount: Number(row.screenshot_count || 0),
    issueNumber:
      row.issue_number !== null && row.issue_number !== undefined
        ? Number(row.issue_number)
        : null,
    issueUrl: row.issue_url || null,
    status: row.status,
    createdAt: Number(row.created_at || 0),
    updatedAt: Number(row.updated_at || 0),
  }));

  return jsonResponse({ ok: true, items });
}

async function handleAdminFeedbackStatus(request, env) {
  const authError = requireAdmin(request, env);
  if (authError) return authError;
  if (!env.MARKET_DB) return dbNotConfiguredResponse();

  await ensureFeedbackTable(env.MARKET_DB);

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: "请求体不是有效的 JSON" }, 400);
  }

  const ticketId = String(body?.ticketId || "").trim();
  const status = String(body?.status || "").trim();

  if (!ticketId || ticketId.length > 64) {
    return jsonResponse({ ok: false, error: "缺少有效的反馈工单编号 ticketId" }, 400);
  }
  if (!ALLOWED_FEEDBACK_STATUSES.has(status)) {
    return jsonResponse({ ok: false, error: `不支持的反馈状态 "${status}"` }, 400);
  }

  const now = Date.now();
  const res = await env.MARKET_DB.prepare(
    `UPDATE feedback_reports
     SET status = ?2, updated_at = ?3
     WHERE ticket_id = ?1`
  )
    .bind(ticketId, status, now)
    .run();

  if (Number(res?.meta?.changes || 0) === 0) {
    return jsonResponse({ ok: false, error: `未找到反馈工单 "${ticketId}"` }, 404);
  }

  return jsonResponse({
    ok: true,
    ticketId,
    status,
  });
}

async function enrichRegistryWithStats(rawText, env) {
  const registryObj = safeJsonParse(rawText, null);
  if (!registryObj || !Array.isArray(registryObj.plugins)) {
    return rawText;
  }

  const statsMap = new Map();
  if (env.MARKET_DB) {
    try {
      const res = await env.MARKET_DB.prepare(
        `SELECT plugin_id, downloads, rating_sum, rating_count,
                star_1, star_2, star_3, star_4, star_5,
                tag_counts, report_count_7d, health_status, yanked_reason, updated_at
         FROM plugin_stats`
      ).all();
      const rows = Array.isArray(res?.results) ? res.results : [];
      for (const row of rows) {
        statsMap.set(row.plugin_id, formatStatsRow(row));
      }
    } catch {
      // Gracefully fall back to static registry when schema is not initialized yet
    }
  }

  const yankedPlugins = {};
  const visiblePlugins = [];

  for (const plugin of registryObj.plugins) {
    if (!plugin || typeof plugin !== "object" || !plugin.id) continue;
    const stats = statsMap.get(plugin.id);
    const isYanked =
      plugin.status === "yanked" || stats?.healthStatus === "yanked";

    if (isYanked) {
      const reason = stats?.yankedReason || plugin.yankedReason || undefined;
      const updatedAt = stats?.updatedAt || undefined;
      yankedPlugins[plugin.id] = {
        ...(reason ? { reason } : {}),
        ...(updatedAt ? { updatedAt } : {}),
      };
      continue;
    }

    if (stats) {
      visiblePlugins.push({
        ...plugin,
        downloads: stats.downloads,
        ratingAvg: stats.ratingAvg,
        ratingCount: stats.ratingCount,
        ratingDist: stats.ratingDist,
        topTags: stats.topTags,
        healthStatus: stats.healthStatus,
        reportCount7d: stats.reportCount7d,
        ...(stats.yankedReason ? { yankedReason: stats.yankedReason } : {}),
      });
    } else {
      visiblePlugins.push(plugin);
    }
  }

  return JSON.stringify({
    ...registryObj,
    plugins: visiblePlugins,
    yankedPlugins,
  });
}

async function recordFallbackReleaseDownload(request, relPath, db) {
  try {
    const match = relPath.match(
      /^releases\/([a-z0-9][a-z0-9.-]{1,62})-(\d+\.\d+\.\d+(?:[-.][0-9a-zA-Z.]+)?)\.uop$/i
    );
    if (!match) return;
    const pluginId = match[1];
    const version = match[2];
    const ip =
      request.headers.get("CF-Connecting-IP") ||
      (request.headers.get("X-Forwarded-For") || "").split(",")[0].trim() ||
      "unknown";
    const dayKey = new Date().toISOString().slice(0, 10);
    const hash = await computeSha256HexString(`${ip}|${pluginId}|${dayKey}`);
    await recordInstallDedup(db, pluginId, `dl_${hash.slice(0, 32)}`, version, Date.now());
  } catch {
    // Non-critical fallback metric must never disrupt asset delivery
  }
}

async function handleMirror(request, url, env, ctx) {
  const upstreamRepo = (env.UPSTREAM_REPO || "linyanyuan/universal-office-registry").trim();
  const branch = (env.UPSTREAM_BRANCH || "main").trim();
  const relPath = url.pathname.replace(/^\/mirror\//, "").replace(/^\/+/, "");
  if (
    !relPath ||
    relPath.includes("..") ||
    !(
      relPath === "dist/registry.json" ||
      relPath.startsWith("releases/") ||
      relPath.startsWith("assets/")
    )
  ) {
    return jsonResponse({ ok: false, error: "Mirror path not allowed" }, 403);
  }

  const rawPrefix = `https://raw.githubusercontent.com/${upstreamRepo}/${branch}/`;
  const forceFresh =
    url.searchParams.has("fresh") ||
    url.searchParams.has("_t") ||
    (request.headers.get("Cache-Control") || "").includes("no-cache");

  if (relPath === "dist/registry.json") {
    const cache = caches.default;
    const cacheKey = new Request(`${url.origin}/mirror/dist/registry.json`, {
      method: "GET",
    });

    if (!forceFresh) {
      const cached = await cache.match(cacheKey);
      if (cached) {
        return cached;
      }
    }

    let upstreamResp = null;
    if (env.GITHUB_BOT_TOKEN) {
      const apiUrl = `https://api.github.com/repos/${upstreamRepo}/contents/dist/registry.json?ref=${encodeURIComponent(branch)}`;
      const apiResp = await fetch(apiUrl, {
        headers: {
          Accept: "application/vnd.github.raw+json",
          Authorization: `Bearer ${env.GITHUB_BOT_TOKEN}`,
          "User-Agent": "UniversalOffice-PublishGateway/1.0",
          "X-GitHub-Api-Version": "2022-11-28",
        },
        cache: "no-store",
      });
      if (apiResp.ok) {
        upstreamResp = apiResp;
      }
    }

    // Fallback to raw.githubusercontent.com if token absent or file > 1 MB
    if (!upstreamResp) {
      upstreamResp = await fetch(`${rawPrefix}${relPath}`, { cache: "no-store" });
    }

    if (!upstreamResp.ok) {
      return new Response("Upstream registry not found", {
        status: upstreamResp.status,
        headers: CORS_HEADERS,
      });
    }

    const mirrorBase =
      (env.PUBLIC_MIRROR_BASE_URL || "").trim().replace(/\/+$/, "") || url.origin;
    const text = await upstreamResp.text();
    const rewritten = text
      .split(rawPrefix)
      .join(`${mirrorBase}/mirror/`)
      .split("https://market.moyanlin.cn/mirror/")
      .join(`${mirrorBase}/mirror/`);
    const enriched = await enrichRegistryWithStats(rewritten, env);

    const cacheableResp = new Response(enriched, {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=20",
        ...CORS_HEADERS,
      },
    });
    if (ctx && typeof ctx.waitUntil === "function") {
      ctx.waitUntil(cache.put(cacheKey, cacheableResp.clone()));
    }

    if (forceFresh) {
      return new Response(enriched, {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
          ...CORS_HEADERS,
        },
      });
    }
    return cacheableResp;
  }

  // Immutable releases & assets: fast edge cache, with GitHub API fallback if raw CDN lags
  let upstreamResp = await fetch(`${rawPrefix}${relPath}`, {
    cf: { cacheTtl: 3600, cacheEverything: true },
  });
  if (!upstreamResp.ok && env.GITHUB_BOT_TOKEN) {
    const apiUrl = `https://api.github.com/repos/${upstreamRepo}/contents/${relPath}?ref=${encodeURIComponent(branch)}`;
    upstreamResp = await fetch(apiUrl, {
      headers: {
        Accept: "application/vnd.github.raw+json",
        Authorization: `Bearer ${env.GITHUB_BOT_TOKEN}`,
        "User-Agent": "UniversalOffice-PublishGateway/1.0",
        "X-GitHub-Api-Version": "2022-11-28",
      },
    });
  }
  if (!upstreamResp.ok) {
    return new Response("Upstream asset not found", {
      status: upstreamResp.status,
      headers: CORS_HEADERS,
    });
  }

  if (
    relPath.startsWith("releases/") &&
    env.MARKET_DB &&
    ctx &&
    typeof ctx.waitUntil === "function"
  ) {
    ctx.waitUntil(recordFallbackReleaseDownload(request, relPath, env.MARKET_DB));
  }

  const headers = new Headers(upstreamResp.headers);
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set("Cache-Control", "public, max-age=3600");
  return new Response(upstreamResp.body, {
    status: upstreamResp.status,
    headers,
  });
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    try {
      if (request.method === "GET" && url.pathname === "/health") {
        return jsonResponse({
          ok: true,
          service: "universal-office-publish-gateway",
          upstream: env.UPSTREAM_REPO || "linyanyuan/universal-office-registry",
          d1Bound: Boolean(env.MARKET_DB),
        });
      }

      if (request.method === "POST" && url.pathname === "/v1/metrics/install") {
        return await handleInstallMetric(request, env);
      }

      if (request.method === "POST" && url.pathname === "/v1/ratings") {
        return await handlePostRating(request, url, env);
      }

      if (request.method === "GET" && url.pathname === "/v1/ratings") {
        return await handleGetRatings(url, env);
      }

      if (request.method === "POST" && url.pathname === "/v1/report") {
        return await handleReport(request, url, env);
      }

      if (request.method === "POST" && url.pathname === "/v1/feedback") {
        return await handleFeedback(request, env);
      }

      if (request.method === "POST" && url.pathname === "/v1/submit") {
        return await handleSubmit(request, env);
      }

      if (request.method === "POST" && url.pathname === "/v1/submissions/status") {
        return await handleSubmissionsStatus(request, url, env);
      }

      if (request.method === "POST" && url.pathname === "/v1/submissions/withdraw") {
        return await handleWithdrawSubmission(request, env);
      }

      if (request.method === "POST" && url.pathname === "/v1/unpublish") {
        return await handleUnpublish(request, url, env);
      }

      if (request.method === "POST" && url.pathname === "/v1/admin/verify") {
        return await handleAdminVerify(request, env);
      }

      if (request.method === "GET" && url.pathname === "/v1/admin/queue") {
        return await handleAdminQueue(request, env);
      }

      if (request.method === "POST" && url.pathname === "/v1/admin/moderate") {
        return await handleAdminModerate(request, url, env);
      }

      if (request.method === "POST" && url.pathname === "/v1/admin/sync-d1") {
        return await handleAdminSyncD1(request, url, env);
      }

      if (request.method === "GET" && url.pathname === "/v1/admin/feedback") {
        return await handleAdminFeedbackList(request, url, env);
      }

      if (request.method === "POST" && url.pathname === "/v1/admin/feedback/status") {
        return await handleAdminFeedbackStatus(request, env);
      }

      if (request.method === "GET" && url.pathname.startsWith("/mirror/")) {
        return await handleMirror(request, url, env, ctx);
      }

      return jsonResponse({ ok: false, error: "Not Found" }, 404);
    } catch (err) {
      return jsonResponse(
        { ok: false, error: err instanceof Error ? err.message : String(err) },
        500
      );
    }
  },
};
