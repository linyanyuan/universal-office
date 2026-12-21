# Universal Office 免登录免梯子插件投稿网关（Cloudflare Worker）

部署本 Worker 并绑定一个自有域名后，国内开发者在 Universal Office 客户端内即可 **不开梯子、不注册 GitHub 账号** 一键投稿插件；同时还附带 `/mirror/*` 代理加速，让普通用户下载插件也免梯子。

## 5 分钟免费部署步骤

### 1. 准备一个 GitHub 机器人 Token
1. 打开 GitHub → **Settings → Developer settings → Personal access tokens → Fine-grained tokens**（或 Classic Token）。
2. 仅授权仓库 `universal-office-registry` 的 **Contents (Read & Write)** 与 **Pull requests (Read & Write)** 权限（Classic 勾选 `public_repo`）。
3. 复制生成的 Token（仅存于 Cloudflare 服务端密钥，绝不暴露在客户端）。

### 2. 登录并部署 Worker
在 `registry/worker` 目录执行：

```bash
npx wrangler login
npx wrangler secret put GITHUB_BOT_TOKEN
# 粘贴上一步复制的 Token 并回车

npx wrangler deploy
```

### 3. 绑定自定义域名（国内免梯子的关键！）
> 默认的 `*.workers.dev` 在国内无法直连，请务必绑定一个你托管在 Cloudflare DNS 下的自有域名。

1. 进入 Cloudflare 控制台 → **Workers & Pages** → 点击 `universal-office-publish-gateway` → **Settings → Domains & Routes → Add → Custom Domain**。
2. 填入你的子域名，例如：`market.your-domain.com`。
3. （推荐）将 `wrangler.toml` 中的 `PUBLIC_MIRROR_BASE_URL` 改为 `"https://market.your-domain.com"` 并重新执行一次 `npx wrangler deploy`。

### 4. 在 Universal Office 客户端生效
- **投稿网关地址**：`https://market.your-domain.com/v1/submit`
  - 可直接粘贴到客户端「发布插件 → 第 3 步 → 修改网关地址」，也可写入 `apps/universal-office/src/components/marketplace/PublishPluginModal.tsx` 中的 `DEFAULT_PUBLISH_GATEWAY_URL` 作为全局默认地址。
- **可选免梯子市场镜像源**：`https://market.your-domain.com/mirror/dist/registry.json`
  - 可在客户端「插件中心 → 市场源」添加，测试国内免梯子秒开市场与一键下载安装。

## 接口清单
- `GET /health`：健康检查。
- `POST /v1/submit`：接收客户端自动打包的 `.uop` + 元数据，服务端复验 ZIP 魔数与 SHA-256 后，在 `universal-office-registry` 自动创建分支并提审核 PR。
- `GET /mirror/<path>`：缓存代理 `dist/registry.json`、`assets/*`、`releases/*.uop`。
