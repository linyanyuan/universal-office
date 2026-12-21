/**
 * Universal Office — No-Login Plugin Publish Gateway & Mirror (Cloudflare Worker)
 *
 * Routes:
 *   GET  /health            -> Service health check
 *   POST /v1/submit         -> Verify .uop & SHA-256, create branch & open PR on upstream registry
 *   GET  /mirror/<path>     -> Optional China-friendly cached proxy to upstream raw files
 *
 * Required Wrangler secret:
 *   GITHUB_BOT_TOKEN        -> GitHub PAT with repo/contents & pull_requests write permission on UPSTREAM_REPO
 */

const PLUGIN_ID_RE = /^[a-z0-9][a-z0-9.-]{1,62}$/;
const SHA256_RE = /^[a-f0-9]{64}$/i;
const MAX_UOP_BYTES = 15 * 1024 * 1024;
const ALLOWED_ICON_EXTS = new Set(["svg", "png", "webp", "jpg"]);

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept",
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
    throw new Error(`GitHub API ${resp.status}: ${msg}`);
  }
  return parsed;
}

async function githubPutFile(token, repo, branch, filePath, base64Content, message) {
  let existingSha = undefined;
  try {
    const existing = await githubApi(
      token,
      "GET",
      `/repos/${repo}/contents/${filePath}?ref=${encodeURIComponent(branch)}`
    );
    existingSha = existing?.sha;
  } catch {
    // New file
  }

  return githubApi(token, "PUT", `/repos/${repo}/contents/${filePath}`, {
    message,
    content: base64Content,
    branch,
    ...(existingSha ? { sha: existingSha } : {}),
  });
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

  if (!PLUGIN_ID_RE.test(pluginId)) {
    return jsonResponse({ ok: false, error: `插件 ID "${pluginId}" 格式无效` }, 400);
  }
  if (!/^\d+\.\d+\.\d+([-.][0-9a-zA-Z.]+)?$/.test(version)) {
    return jsonResponse({ ok: false, error: `版本号 "${version}" 格式无效` }, 400);
  }
  if (!SHA256_RE.test(declaredSha)) {
    return jsonResponse({ ok: false, error: "缺少有效的 SHA-256 校验值" }, 400);
  }
  if (!uopBase64 || !metadata || typeof metadata !== "object") {
    return jsonResponse({ ok: false, error: "缺少插件包数据或元数据" }, 400);
  }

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

  // 1. Inspect upstream default branch & head SHA
  const repoInfo = await githubApi(token, "GET", `/repos/${upstreamRepo}`);
  const defaultBranch = repoInfo?.default_branch || "main";
  const baseRef = await githubApi(
    token,
    "GET",
    `/repos/${upstreamRepo}/git/ref/heads/${encodeURIComponent(defaultBranch)}`
  );
  const baseSha = baseRef?.object?.sha;
  if (!baseSha) {
    throw new Error("无法读取市场仓库主分支 SHA");
  }

  // 2. Create unique submission branch
  const suffix = Date.now().toString(36).slice(-5);
  const safeVer = version.replace(/[^0-9a-zA-Z.-]/g, "-");
  const branchName = `submit/${pluginId}-${safeVer}-${suffix}`;
  await githubApi(token, "POST", `/repos/${upstreamRepo}/git/refs`, {
    ref: `refs/heads/${branchName}`,
    sha: baseSha,
  });

  // 3. Commit .uop binary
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

  // 4. Optional custom icon upload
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

  // 5. Commit compliant plugins/<pluginId>.json
  const entryJson = {
    ...metadata,
    id: pluginId,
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
    `feat(plugin): publish ${pluginId} v${version} via gateway`
  );

  // 6. Open Pull Request for maintainer review
  const prTitle = `feat(plugin): ${entryJson.name || pluginId} (${pluginId} v${version})`;
  const prBody = [
    "## 免登录投稿网关自动提交",
    "",
    `- **插件名称**: ${entryJson.name || pluginId} (\`${pluginId}\`)`,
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
    "*由 Universal Office 免登录投稿网关自动校验并生成，维护者审核无误后直接 Merge 即可全球生效。*",
  ].join("\n");

  const pr = await githubApi(token, "POST", `/repos/${upstreamRepo}/pulls`, {
    title: prTitle,
    head: branchName,
    base: defaultBranch,
    body: prBody,
  });

  return jsonResponse({
    ok: true,
    submissionId: pr?.number ? `#${pr.number}` : branchName,
    prUrl: pr?.html_url || null,
    branchName,
    message: "已通过免登录通道校验并自动提交官方审核 PR，审核合并后即对全部用户上线。",
  });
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

  // For dist/registry.json:
  // 1) Use explicit Cloudflare Cache API (caches.default) for 20s edge caching on normal requests
  //    (because fetch() with Authorization headers is not cached by cf.cacheTtl).
  // 2) On cache miss OR manual refresh (?fresh=1), read via GitHub Contents API to completely
  //    bypass raw.githubusercontent.com's 5-minute Fastly CDN cache, and warm the edge cache.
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
    const rewritten = text.split(rawPrefix).join(`${mirrorBase}/mirror/`);

    const cacheableResp = new Response(rewritten, {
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
      return new Response(rewritten, {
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
        });
      }

      if (request.method === "POST" && url.pathname === "/v1/submit") {
        return await handleSubmit(request, env);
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
