# CPP 公开展品图谱 · 只读部署包

这是一个自包含的 Node 容器项目，不需要数据库，也不需要在运行时安装 npm 依赖。

## 启动

```bash
docker build -t cpp-graph-readonly .
docker run -d --name cpp-graph -p 43210:43210 cpp-graph-readonly
```

生产环境为只读：

- `READ_ONLY=1`
- `EVENT_KEYS=cp33`：免费 512MB 实例的紧凑版只加载 CP33（72,840 条）；实测 256MB V8 堆即可启动。若要恢复 6 场全量，需移除该变量并使用 2GB 内存方案。
- `NODE_OPTIONS=--max-old-space-size=320`：限制 V8 堆以适配 Render 免费实例
- 写入 API `/api/graph/ip`、`/api/graph/alias`、`/api/graph/add`、`/api/graph/undo` 返回 HTTP 403
- 不读取或写入 `graph-contributions.json`
- 页面隐藏新增 IP、添加别名和撤销入口
- 只读查询、搜索、标签、CSV 导出、图谱展示仍可用

## 托管平台

这个目录本身就是 Docker 构建上下文。

### Railway

1. 把本目录推送到 GitHub 仓库，或在 Railway 中选择从仓库部署。
2. New Project → Deploy from GitHub repo → 识别到 `Dockerfile`。
3. 平台会分配 HTTPS 域名。
4. 在 Networking → Custom Domain 填 `cp.你的域名`，按提示在 Cloudflare / DNS 平台添加 CNAME。
5. 若平台提供 Healthcheck Path，填 `/api/health`。

### Render

1. New → Web Service → 连接 GitHub 仓库。
2. Runtime 选择 Docker。
3. Dockerfile Path：`Dockerfile`。
4. Health Check Path：`/api/health`。
5. 部署后使用平台 HTTPS 地址；Custom Domain 添加子域名并按提示加 CNAME/CAA 记录。
6. 这是一个只读版本，不需要 Persistent Disk。

### Fly.io

在安装 `flyctl`、登录并进入本目录后，可按平台向导部署 Docker 应用；也可以用平台控制台导入仓库。

### Zeabur

导入 GitHub 仓库后选择 Docker 构建，平台会暴露 HTTP 端口；绑定自定义域名时按控制台给出的 CNAME/TXT 值配置。

平台菜单名称与免费额度可能变化，以你实际控制台为准。

## 域名

最省事的方式：

1. 域名接入 Cloudflare DNS（或直接使用域名注册商 DNS）。
2. 添加子域名 CNAME，例如 `cp.example.com` → 托管平台提供的域名。
3. 配置平台要求的域名验证与自动 HTTPS。
4. 验证 `https://cp.example.com/api/health`、`/api/meta`、`/api/search?event=cp33`、`/api/graph`。
5. 浏览器打开 `/graph.html` 并强刷。

## 更新数据

只读版的数据是发布快照。修改本地数据后重新构建、重新部署即可。需要同步的最小运行文件：

- `cpp-search/server.mjs`
- `cpp-search/public/`
- `cpp-search/graph.json`
- `cpp-search/tags.json`
- `cpp-search/streets.json`
- `datasets/cp28…cp33/*_all.jsonl.gz` 与各自 `manifest.json`

为适合 GitHub 单文件限制，快照文件以 gzip 存储；`server.mjs` 会优先读取明文 `.jsonl`，不存在时自动解压 `.jsonl.gz`。内容与明文版本一致。

本部署目录只包含这些运行时必需文件，不包含抓取原始页、SQLite 缓存、脚本、报告和备份。

## 本地只读测试

在原始工作区运行：

```powershell
$env:READ_ONLY='1'; $env:HOST='127.0.0.1'; $env:PORT='43211'; node cpp-search/server.mjs
```

预期：

- `GET http://127.0.0.1:43211/api/health` → 200
- `GET /api/graph` → `readOnly: true`
- `POST /api/graph/ip` → 403 `公开只读版本，不开放图谱编辑`
