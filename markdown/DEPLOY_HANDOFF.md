# 公网部署改动交接与另一台电脑部署指南

> 用途：本机（`D:\PythonFiles\Language-learning`）完成了「公网访问部署」相关改造，**改动尚未提交推送**；
> 本文说明本次改了哪些文件、如何把改动交给另一台电脑，以及另一台电脑拉到代码后**必须手动补做**的每一步。
> 与之配套的方案说明见 [PUBLIC_DEPLOYMENT.md](./PUBLIC_DEPLOYMENT.md)。
> 换机基础环境（Node / MySQL / Python / 整包复制）见 [migrate-to-new-pc.md](../docs/migrate-to-new-pc.md)。

---

## 0. 一分钟速览

| 场景 | 要做什么 |
| --- | --- |
| **本机**（改完准备交接） | 按 §2 只 `git add` 白名单文件 → `git commit` → `git push`；**不要把 `.env`、`deploy/nginx/ssl/`、`db-backup-*.sql` 提交进去**（`.env` 含登录哈希/会话密钥与 DB 密码） |
| **另一台电脑**（全新或已有仓库） | 按 §3 拉取代码；再按 §4 逐项补全：环境软件 → 改绝对路径 → `npm ci && npm run build` → venv 依赖 → `.env` → MySQL 建库/导入/`llapp` 授权 → `set-auth-password.py` 设置登录凭据 → 证书 → 启动并验证 |
| **公网入口二选一** | ① nginx 80/443 直出（正式域名 + 证书 + 端口转发）；② Cloudflare Quick Tunnel（`http://127.0.0.1:8080` 源站，免域名，地址每次重启会变） |

> 一句话：**源码和配置模板走 Git，敏感文件（`.env` / 证书私钥）和构建产物（`dist` / `node_modules` / `.venv`）不走 Git，必须在另一台电脑上重新生成或手动安全传输。登录已改为自定义网页表单 + 签名 Cookie，不再是浏览器 Basic Auth 弹窗。**

---

## 1. 本次改动清单（提交前状态）

本机当前分支 `main`，有 6 个已修改文件 + 11 个未跟踪文件（截至 2026-12-15）：

```
 M .gitignore
 M README.md
 M markdown/DISK_INTERFACES.md
 M server/index.js
 M src/utils/pdfService.js
 M vite.config.js
?? deploy/nginx/locations.conf
?? deploy/nginx/nginx.conf
?? deploy/run-quick-tunnel.py
?? deploy/set-auth-password.py
?? deploy/start-production.py
?? deploy/start-public.py
?? deploy/stop-public.py
?? markdown/DEPLOY_HANDOFF.md
?? markdown/PUBLIC_DEPLOYMENT.md
?? public/login.html
?? server/auth.js
```

### 1.1 已修改文件

| 文件 | 改了什么 | 为什么 |
| --- | --- | --- |
| `server/index.js` | ① `app.set('trust proxy', 1)`；② `app.listen(PORT, '127.0.0.1', ...)`；③ 挂载 `authRouter` 到 `/api/auth` | ① 经 nginx 反代取真实客户端 IP；② 后端只监听回环，公网/LAN 只能经 nginx 入口，无法绕过鉴权直连 3000；③ 提供表单登录接口 |
| `src/utils/pdfService.js` | `PDF_SERVICE_URL = '/pdf-api'`（原 `http://127.0.0.1:5057`） | 公网/LAN 访问时浏览器必须请求同源地址，不能把请求打回用户自己电脑的 5057 |
| `vite.config.js` | `server.proxy` 新增 `/pdf-api → http://127.0.0.1:5057`，`rewrite` 去掉前缀 | 开发态（Vite 5173）保持同源行为，与 nginx 配置一致 |
| `.gitignore` | 新增忽略：`db-backup-*.sql`、`deploy/htpasswd`、`deploy/nginx/ssl/` | 防止数据库全量备份、旧 Basic Auth 文件、TLS 私钥被提交（现主要由 `.env` 存登录哈希） |
| `README.md` | 更新部署说明：默认开发态 + nginx 公网方案；端口表补 80/443、3000/5057 改绑定说明，链接到 `markdown/PUBLIC_DEPLOYMENT.md` | 文档与实现同步 |
| `markdown/DISK_INTERFACES.md` | 同步端口绑定、nginx 入口、`/pdf-api` 代理、`trust proxy` 等接口描述 | 磁盘/运行时接口权威清单同步 |

### 1.2 新增文件（未跟踪）

| 文件 | 作用 | 会入库？ |
| --- | --- | --- |
| `deploy/nginx/nginx.conf` | nginx 配置副本：80 跳 443、443 公网入口、`127.0.0.1:8080` Tunnel 源站（均含表单登录 `auth_request` + 限流），include 公共 locations | ✅ 是（配置模板） |
| `deploy/nginx/locations.conf` | 公共 location：`/login.html`、`/api/auth/*` 免鉴权；`/` 静态页、`/api/` → 3000、`/pdf-api/` → 5057 全部经 `auth_request` 校验签名 Cookie；`/healthz` 免鉴权；未登录页面 302 到登录页、API 返回 401 JSON | ✅ 是 |
| `server/auth.js` | 表单登录后端：`POST /api/auth/login` 校验 PBKDF2 凭据并下发签名 Cookie；`GET /api/auth/check` 给 nginx `auth_request` 用；`POST /api/auth/logout` 清除 Cookie；单 IP 失败次数限制 | ✅ 是 |
| `public/login.html` | 自定义登录页：用户名/密码输入框、直接粘贴、错误提示、登录后回跳；Vite 构建后落到 `dist/login.html` | ✅ 是 |
| `deploy/set-auth-password.py` | 设置登录用户名/密码：生成 PBKDF2 哈希、盐与 Cookie 签名密钥写入项目根 `.env`，不保存明文 | ✅ 是 |
| `deploy/start-public.py` | **公网部署一键启动**（对应 `scripts/start-all.py`）：MySQL(3306) → Express(3000) → PDF(5057) → nginx(80/443/8080) → Quick Tunnel（默认启，`--no-tunnel` 可关）；幂等跳过已运行服务，轮询端口与健康检查，打印公网地址 | ✅ 是 |
| `deploy/stop-public.py` | **公网部署一键停止**（对应 `scripts/stop-all.py`）：停隧道守护 + cloudflared → nginx → 后端 3000 → PDF 5057 → MySQL；支持 `--entry-only`、`--keep-db`；不触碰 Vite 5173 | ✅ 是 |
| `deploy/start-production.py` | 手动兼容入口：等价于 `start-public.py --no-tunnel`（只拉起 MySQL/3000/5057/nginx，不启 Quick Tunnel）；保留脚本，但不注册开机自启 | ✅ 是 |
| `deploy/run-quick-tunnel.py` | Cloudflare Quick Tunnel 守护脚本：拉起 `cloudflared tunnel --url http://127.0.0.1:8080`，抓取临时地址写入 `logs/quick-tunnel-url/quick-tunnel-url.txt`，退出自动重连 | ✅ 是 |
| `markdown/PUBLIC_DEPLOYMENT.md` | 公网访问方案完整说明（架构、落盘路径、账号、MySQL 降权、运维、验证、换机清单） | ✅ 是 |
| `markdown/DEPLOY_HANDOFF.md` | 本文：本次改动交接与另一台电脑拉取后的操作手册 | ✅ 是 |
| `deploy/htpasswd` | 旧 Basic Auth 文件（历史遗留，已不再参与鉴权） | ❌ 被 `.gitignore` 忽略 |
| `deploy/nginx/ssl/server.crt` / `server.key` | 自签占位证书（CN=learn.example.com） | ❌ 被 `.gitignore` 忽略 |
| `.env`（项目根） | 数据库密码 + `AUTH_USER` / `AUTH_PW_SALT` / `AUTH_PW_HASH` / `AUTH_SESSION_SECRET` | ❌ 被 `.gitignore` 忽略，含登录哈希，不提交 |

### 1.3 本机额外环境（不在仓库里，另一台电脑要自己准备）

- `C:\nginx\nginx.exe`（本机 1.27.3），配置文件放在 `C:\nginx\conf\nginx.conf`
- `C:\cloudflared\cloudflared.exe`（本机 2026.12.0），仅 Quick Tunnel 方案需要
- MySQL 应用账号 `llapp`@`127.0.0.1` 及授权、项目根 `.env`（`DB_USER=llapp` + `AUTH_*` 登录哈希/会话密钥）
- 最新迁移数据 `Z:\PythonProject\Languagedata\migration-bundle-20261216-191304.zip`（含全量 SQL + `server\.tts-cache` 音频缓存；项目根不再保留备份副本）
- **部署方式为手动启停，不设置开机自启**：使用 `deploy/start-public.py` / `deploy/stop-public.py`（见 §4.8、§4.10），不注册任务计划程序；需要 443 直出时使用 `start-public.py --no-tunnel`，不再保留旧入口脚本。

---

## 2. 本机：先提交并推送（推荐）

另一台电脑要「拉取本次修改」，前提是本机先把改动提交并推送到远端 `origin`（SSH）。
> 若另一台电脑不能访问 GitHub，跳到 §2.3 的离线转交方式。

### 2.1 提交前核对，确保敏感文件没被带入

```powershell
cd D:\PythonFiles\Language-learning
git status --short
git check-ignore -v deploy/htpasswd deploy/nginx/ssl/server.crt .env db-backup-20261216-191004.sql
```

预期：`deploy/htpasswd`、`deploy/nginx/ssl/*`、`.env`、`db-backup-*.sql` 都应命中 `.gitignore`。
若 `git status` 里出现这些文件，先停下来检查 `.gitignore`，**不要提交**。

### 2.2 只添加白名单文件并推送

```powershell
git add .gitignore README.md markdown/DISK_INTERFACES.md `
        markdown/PUBLIC_DEPLOYMENT.md markdown/DEPLOY_HANDOFF.md `
        server/index.js server/auth.js src/utils/pdfService.js vite.config.js public/login.html `
        deploy/nginx/nginx.conf deploy/nginx/locations.conf `
        deploy/set-auth-password.py deploy/start-production.py deploy/start-public.py `
        deploy/stop-public.py deploy/run-quick-tunnel.py

git status --short          # 再确认一次，只应看到上述 17 个文件为 A/M
git commit -m "feat: 公网部署方案（nginx同源反代+表单登录+Quick Tunnel）并同步文档"
git push                    # 等价于 git push origin main；远端为 SSH，如提示 behind 先 git pull --rebase
```

### 2.3 可选：另一台电脑不走 GitHub 的离线转交

先在本机完成上面的 `git commit`（不 push），然后二选一：

**方式 A：Git bundle（保留提交历史，推荐）**

```powershell
# 本机：打包最近提交（假设远端基线为 origin/main，可按需换成具体 commit）
git bundle create ll-public-deploy.bundle origin/main..main
# 把 ll-public-deploy.bundle 拷到另一台电脑后：
git fetch ../ll-public-deploy.bundle main:refs/remotes/bundle/main
git merge --ff-only bundle/main
```

**方式 B：直接拷贝改动文件**（另一台电脑已有旧版仓库时）
按 §1 的 17 个文件清单逐个复制：改过的 6 个覆盖对应位置，新增的 `deploy/`（不含 `htpasswd`、`ssl/`）、`server/auth.js`、`public/login.html`、`markdown/PUBLIC_DEPLOYMENT.md`、`markdown/DEPLOY_HANDOFF.md` 放到对应目录。
注意：`.env`（含登录哈希/会话密钥与 DB 密码）与 `deploy/nginx/ssl/` 是敏感文件，**不要随源码包明文拷来拷去**；在另一台电脑按 §4.5 创建 `.env`、按 §4.7 生成登录凭据与证书。旧 `deploy/htpasswd` 已不再使用。

---

## 3. 另一台电脑：拉取改动

### 3.1 已克隆过本仓库

```bash
cd <项目路径>/Language-learning
git status -sb                 # 先确认工作区干净；有本地改动先提交或 stash
git fetch origin
git checkout main
git pull --ff-only origin main
```

- 若提示分叉/无法快进，确认没有未提交改动后 `git pull --rebase origin main`。
- 若 `git pull` 卡在 HTTPS，把远端改成 SSH（本项目约定）：
  `git remote set-url origin git@github.com:lsp-hubb/language-learning.git`
- 新电脑首次使用 SSH：`ssh-keygen -t ed25519 -C "you@example.com"`，把 `~/.ssh/id_ed25519.pub` 加到 GitHub → Settings → SSH Keys。

### 3.2 全新电脑

```bash
git clone git@github.com:lsp-hubb/language-learning.git
cd language-learning
```

（若必须先走 HTTPS 且公司/校园网屏蔽 443，可用 `ssh -T -p 443 git@ssh.github.com` 配置 `~/.ssh/config` 后仍用 SSH 地址。）

### 3.3 拉取后核对

```powershell
git log --oneline -1
Test-Path deploy\nginx\nginx.conf, deploy\nginx\locations.conf, deploy\start-public.py, deploy\stop-public.py, deploy\set-auth-password.py, deploy\run-quick-tunnel.py, server\auth.js, public\login.html, markdown\PUBLIC_DEPLOYMENT.md
Select-String -Path vite.config.js -Pattern "'/pdf-api'"
Select-String -Path src\utils\pdfService.js -Pattern "PDF_SERVICE_URL"
Select-String -Path deploy\nginx\locations.conf -Pattern 'auth_request /api/auth/check'
```

以上文件都应存在且内容为本次新版。**注意：此时另一台电脑还缺 `.env`、`deploy/nginx/ssl/*`、`dist/`、`node_modules/`、`.venv/`，直接启动会失败，按第 4 节补齐；登录凭据需在 `.env` 中配置，不再需要 `deploy/htpasswd`。**

---

## 4. 另一台电脑：拉取后必须补全的步骤

> 顺序建议按 4.1 → 4.9 执行。每完成一项可对照 §5 的验证清单。

### 4.1 安装前置软件

| 软件 | 版本（本机实测） | 另一台电脑要点 |
| --- | --- | --- |
| Node.js | v24.14.0（要求 `^20.19.0 \|\| >=22.12.0`） | 满足 engines 即可，自带 npm |
| Python | 3.11.3 | 建议装到 PATH；venv 建在**项目父目录**的 `.venv` |
| MySQL | 8.0（本机 8.0.46） | 作为 Windows 服务，服务名建议 `MySQL80` |
| nginx | 1.27.3 | 解压绿色包到如 `C:\nginx`（`deploy/start-public.py` 默认 `NGINX_DIR = C:\nginx`；443 直出用 `--no-tunnel`，旧入口 `start-production.py` 复用同一逻辑但不设开机自启） |
| cloudflared | 2026.12.0 | 仅 Quick Tunnel 方案需要，放如 `C:\cloudflared\cloudflared.exe` |
| Git | 任意较新版 | 使用 SSH 连接 GitHub |

Python 依赖（PDF 服务与朗读 TTS 用）：`fastapi`、`uvicorn[standard]`、`PyMuPDF`、`reportlab`、`pywin32`（可选）、`edge-tts`（朗读必需）。

### 4.2 修正写死的绝对路径

本项目配置里有几处写死了本机路径，**另一台电脑的项目根路径或软件安装目录不同时必须改**：

| 文件 | 位置 / 特征 | 本机值 | 另一台电脑改成 |
| --- | --- | --- | --- |
| `deploy/nginx/nginx.conf` | 证书两行（`ssl_certificate` / `ssl_certificate_key`） | `D:/PythonFiles/Language-learning/deploy/nginx/ssl/...` | 新项目根 + `/deploy/nginx/ssl/...`（nginx 接受正斜杠） |
| `deploy/nginx/locations.conf` | `auth_request /api/auth/check` 与 `location = /api/auth/check` → `http://127.0.0.1:3000` | 已内置 | 新机不用改路径，只需确保后端 3000 正常；不再有 `auth_basic_user_file` |
| `.env` | `AUTH_USER` / `AUTH_PW_SALT` / `AUTH_PW_HASH` / `AUTH_SESSION_SECRET`（由 `set-auth-password.py` 生成） | 已配置本机凭据 | 新机运行 `python deploy\set-auth-password.py <用户名> <密码>` 重新生成；明文密码不要写入仓库 |
| `deploy/nginx/nginx.conf` | 两处 `include ".../locations.conf"` | `D:/PythonFiles/Language-learning/deploy/nginx/locations.conf` | 新项目根 + `/deploy/nginx/locations.conf` |
| `deploy/nginx/locations.conf` | `root "D:/PythonFiles/Language-learning/dist";` | 同左 | 新项目根 + `/dist` |
| `deploy/start-public.py` | `NGINX_DIR = os.environ.get("LL_NGINX_DIR") or r"C:\nginx"` | `C:\nginx` | 新机 nginx 实际目录（可改代码常量或用环境变量 `LL_NGINX_DIR` 覆盖） |
| `deploy/start-public.py` | `detect_python()` 自动探测 `<项目父目录>\.venv\Scripts\python.exe` → PATH 的 `python`，并用 import 校验 PDF 依赖；使用 `python.exe` + 无窗口方式启动 PDF 服务 | `D:\PythonFiles\.venv\Scripts\python.exe` | 保持 venv 在项目父目录即可自动命中；无需再改 `PYTHONW`（`stop-public.py` 同理只依赖 `NGINX_DIR`，也支持 `LL_NGINX_DIR`） |
| `deploy/start-public.py` / `deploy/run-quick-tunnel.py` | 两者均为 `CLOUDFLARED = os.environ.get("LL_CLOUDFLARED") or r"C:\cloudflared\cloudflared.exe"` | 同左 | 新机 cloudflared 实际路径（仅 Tunnel 方案需要）；改代码常量或启动前设环境变量 `LL_CLOUDFLARED` 即可；`start-public.py --no-tunnel` 时不会校验/启动隧道 |

PowerShell 批量替换示例（把 `<新项目根>` 换为实际路径，用正斜杠）：

```powershell
$old = 'D:/PythonFiles/Language-learning'
$new = '<新项目根>'
(Get-Content deploy\nginx\nginx.conf -Raw -Encoding UTF8).Replace($old, $new) |
  Set-Content deploy\nginx\nginx.conf -Encoding UTF8 -NoNewline
(Get-Content deploy\nginx\locations.conf -Raw -Encoding UTF8).Replace($old, $new) |
  Set-Content deploy\nginx\locations.conf -Encoding UTF8 -NoNewline
```

> 其他与本机相关的硬编码（非本次公网改动，但换机后按需处理）：
> `server/index.js` 的 `PYTHON_HOME`（默认 `D:\PythonFiles\.venv`，可在 `.env` 里覆盖）；
> `scripts/bat/start-all.bat` / `stop-all.bat` 的 `PROJECT_DIR`、`VENV_PY`；
> `scripts/start-all.py` / `restart-backend.py` 的 Node 路径；
> `server/pdf_service.py` 的 `EXPORT_IMAGE_DIR = D:\EdgeDownload\外刊内容导出` 与 `VideoDemoPage.vue` 的同名导出目录；
> `vite.config.js` 的编辑器 EXE 候选路径。

### 4.3 安装 Node 依赖并生成 `dist`

```powershell
cd <项目路径>\Language-learning
npm ci                    # 若报错或没有 lock 文件则 npm install
npm run build             # 生成 dist/（nginx 静态托管目录，必须执行）
```

> `dist/` 在 `.gitignore` 中，拉取后**不会**存在；生产入口直接托管它，不构建会打不开前端页面。
> `public/login.html` 会由 Vite 一起复制到 `dist/login.html`，构建成功后可检查该文件是否存在。

### 4.4 重建 Python 虚拟环境

venv **不可跨机器复制**，在**项目父目录**创建：

```powershell
cd <项目父目录>
python -m venv .venv
.\.venv\Scripts\activate

pip install fastapi "uvicorn[standard]" PyMuPDF reportlab edge-tts
pip install pywin32        # 可选：编辑器置前
```

验证：

```powershell
python -c "import fitz, reportlab, fastapi, uvicorn, edge_tts; print('python deps OK')"
```

### 4.5 创建 `.env`

项目根 `.env` 被 gitignore，拉取后没有，需新建：

```ini
# MySQL 数据库连接配置
DB_HOST=127.0.0.1
DB_PORT=3306
DB_USER=llapp
DB_PASSWORD=<新机 MySQL 应用账号密码，见 4.6>
DB_NAME=language_learning

# 服务端端口
SERVER_PORT=3000
```

> 生产方案应用走降权账号 `llapp`，不再用 root；若新机暂时想先用 root 联调，可先填 root 后按 4.6 改回。
> `PYTHON_HOME`（可选）可在 `.env` 里写 `PYTHON_HOME=<项目父目录>\.venv`，覆盖代码默认值。
> 网页登录凭据不要手写到这里：建好 `.env` 后运行 `python deploy\set-auth-password.py <用户名> <密码>`，脚本会追加 `AUTH_USER` / `AUTH_PW_SALT` / `AUTH_PW_HASH` / `AUTH_SESSION_SECRET`，只保存哈希与密钥。若要在本机 HTTP 环境调试 Cookie，可另设 `AUTH_COOKIE_SECURE=0`（默认 `1`，公网 HTTPS 请保持默认）。

### 4.6 MySQL：建库、导入数据、建 `llapp` 账号

```powershell
# 1) 确保 MySQL80 服务在跑
sc query MySQL80
net start MySQL80

# 2) 建库并导入备份（db/language_learning.sql 不含 CREATE DATABASE/USE）
mysql -u root -p -e "CREATE DATABASE IF NOT EXISTS language_learning DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
mysql -u root -p language_learning < db\language_learning.sql
```

> ⚠️ 仓库里的 `db/language_learning.sql` 是较早的快照（本机 2026-11-10 导出，315 KB）；
> 最新全量数据已整理到 `Z:\PythonProject\Languagedata\migration-bundle-20261216-191304.zip`（含 SQL + 音频缓存），项目根目录的备份副本已清理。
> 若另一台电脑需要最新数据，安全传过去解压后导入（`mysql -u root -p -e "source D:/Language-learning/db-backup-20261216-191004.sql"`），不要走公开仓库。

建应用账号并授权（`ALTER` 给启动迁移用；`CREATE` / `REFERENCES` 给 `CREATE TABLE IF NOT EXISTS` 及其外键用，三个都不能省）：

```sql
CREATE USER IF NOT EXISTS 'llapp'@'127.0.0.1' IDENTIFIED BY '<新密码，同步写入 .env 的 DB_PASSWORD>';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, REFERENCES, ALTER, INDEX, CREATE TEMPORARY TABLES
  ON language_learning.* TO 'llapp'@'127.0.0.1';
FLUSH PRIVILEGES;
```

> 若漏给 `CREATE`，`/api/favorites` 会返回 500，文章卡片的收藏图标不会点亮；漏给 `REFERENCES` 会报外键权限错误。改完权限要重启后端连接池才生效。

验证：

```powershell
mysql -u llapp -p -e "USE language_learning; SHOW TABLES; -- 应看到 folders/articles/annotations/favorites/canvas_strokes 等表"
```

> 用旧数据库备份导入即可，不需要复制 `mysql-data/` 目录（那是本机 MySQL 数据目录，已 gitignore，跨机复用有版本/权限/路径前提，见 `docs/migrate-to-new-pc.md` §8）。

### 4.7 nginx 配置、表单登录凭据、TLS 证书

1. **放到 nginx 安装目录**（另一台电脑按实际目录调整）：

   ```powershell
   Copy-Item deploy\nginx\nginx.conf C:\nginx\conf\nginx.conf -Force
   ```

   `deploy/nginx/nginx.conf` 会 `include` 项目 `deploy/nginx/locations.conf`，所以不用再复制 locations.conf；但若项目路径改了，`locations.conf` 里的 `root` 与 `nginx.conf` 里的 include/证书路径已按 §4.2 替换。

2. **设置网页登录凭据**（不再生成 htpasswd）：

   ```powershell
   cd <项目路径>\Language-learning
   python deploy\set-auth-password.py llreader <密码>

   # 改密码后必须重启后端让新哈希生效（重启 node server/index.js）：
   python deploy\stop-public.py --entry-only
   python deploy\start-public.py
   ```

   脚本把 `AUTH_USER` / `AUTH_PW_SALT` / `AUTH_PW_HASH` / `AUTH_SESSION_SECRET` 写入项目根 `.env`（已 gitignore），明文密码不落盘。
   浏览器访问 `/login.html` 即可粘贴账号密码登录；服务端用 PBKDF2 校验，成功后下发 HttpOnly/Secure/SameSite=Lax 签名 Cookie。
   账号口令属于敏感信息，见 [PUBLIC_DEPLOYMENT.md](./PUBLIC_DEPLOYMENT.md) §4；对外公开部署前建议换新口令。
   旧 `deploy/htpasswd` 已不再使用，可保留或删除。

3. **TLS 证书**：`deploy/nginx/ssl/` 被 gitignore，另一台电脑没有。二选一：
   - 联调：用自签证书（可沿用旧电脑的 `server.crt/server.key`，或新生成），`curl` 需加 `-k`；
   - 正式上线：把 DNS A 记录指向新机公网 IP，申请受信任证书（Let's Encrypt / 云厂商免费证书），替换 `deploy/nginx/ssl/server.crt`、`server.key`，并把 `nginx.conf` 两处 `server_name learn.example.com;` 改成真实域名。

4. **校验并启动 nginx**：

   ```powershell
   Push-Location C:\nginx
   .\nginx.exe -t      # 语法校验，必须 OK
   Pop-Location
   ```

   （由 §4.8 的启动脚本拉起；也可先 `Push-Location C:\nginx; .\nginx.exe` 手动起，但建议统一交给脚本。）

### 4.8 一键启停（手动脚本，不设置开机自启）

公网部署提供与 `scripts/start-all.py` / `scripts/stop-all.py` 对称的两个脚本：

```powershell
cd <项目路径>\Language-learning

# 启动：MySQL(3306) -> 后端(3000) -> PDF(5057) -> nginx(80/443/8080) -> Quick Tunnel（默认）
python deploy\start-public.py
# 只要 443 直出、不启 Quick Tunnel：
python deploy\start-public.py --no-tunnel

# 停止：隧道守护+cloudflared -> nginx -> 后端 3000 -> PDF 5057 -> MySQL
python deploy\stop-public.py
# 只停公网入口（隧道+nginx），保留本机后端/PDF/MySQL：
python deploy\stop-public.py --entry-only
# 全停但保留 MySQL：
python deploy\stop-public.py --keep-db
```

- `start-public.py` 行为：MySQL 未起则 `net start MySQL80`（失败回退直接启 `mysqld`）→ 后端 3000（`node server/index.js`，日志 `logs/backend.log`）→ PDF 5057（自动探测可用的 `<项目父目录>\.venv\Scripts\python.exe`，日志 `logs/pdf_service.log`）→ nginx（`C:\nginx\nginx.exe`）→ 启动/复用 Quick Tunnel 守护并等待新的 `logs/quick-tunnel-url/quick-tunnel-url.txt` → 轮询端口与健康检查（`/api/health`、PDF `/health`、8080 `/healthz`）→ 打印公网地址。已运行的服务跳过，可重复执行（幂等）。
- `stop-public.py` 行为：按 §4.10 顺序停掉公网部署全部服务；**不触碰开发态 Vite 5173**；`--entry-only` 仅停隧道与 nginx；`--keep-db` 保留 MySQL。
- 两个脚本都**不注册任务计划、不设置开机自启**；需要时手动执行。
- 兼容旧入口：`deploy\start-production.py` 等价于 `start-public.py --no-tunnel`，仅作手动兼容脚本保留，不注册任务计划。
- 开发态仍用 `python scripts\start-all.py` / `stop-all.py`（额外启 Vite 5173），与公网脚本互不代替；注意 `stop-all.py` 会停 3000/5057/MySQL，正在公网使用中不要单独跑它。

### 4.9 公网访问方式二选一

**方案 A：nginx 443 直出（正式域名）**

1. 域名 DNS A 记录指向新机公网 IPv4；
2. 光猫/路由器把 80、443 转发到新机内网 IP，Windows 防火墙放行 80/443（`netsh advfirewall firewall add rule name="nginx80-443" dir=in action=allow protocol=TCP localport=80,443`）；
3. 按 §4.7 第 3 点换成受信任证书、改 `server_name`；
4. 外部访问 `https://<真实域名>/`。

**方案 B：Cloudflare Quick Tunnel（无需域名/公网 IP）**

```powershell
# 直接跑一键启动脚本即可（默认包含隧道）：
python "<项目路径>\Language-learning\deploy\start-public.py"
# 查询当前公网地址（每次重启隧道都会变，以该文件为准）
Get-Content <项目路径>\Language-learning\logs\quick-tunnel-url\quick-tunnel-url.txt
```

- 原理：cloudflared 把 `https://<随机>.trycloudflare.com` 经隧道转发到 nginx 的 `127.0.0.1:8080` 源站（同样经 `auth_request` 校验签名 Cookie），前端/API/PDF 与 443 入口共用 `locations.conf`。
- 本机守护进程 `deploy/run-quick-tunnel.py` 自带断线重连；`start-public.py` 会在没有守护时拉起它（检测到已在运行则复用），`stop-public.py` 会结束守护与 `cloudflared.exe`；**不设置开机自启**。
- 排查 DNS：新隧道域名刚生成时，本机/路由器 DNS 可能有 NXDOMAIN 负缓存；先用 `Resolve-DnsName <域名> -Server 1.1.1.1` 确认权威侧已有记录，`ipconfig /flushdns` 后等待缓存 TTL 过期再试；临时可用 `curl --resolve <域名>:443:<公网DNS解析出的IP>` 绕过本机 DNS 验证隧道本身。

### 4.10 公网服务启停速查（与开发态脚本的区别）

| 场景 | 命令 |
| --- | --- |
| 一键启动公网部署（含 Quick Tunnel） | `python deploy\start-public.py` |
| 只启动 443 直出，不启 Quick Tunnel | `python deploy\start-public.py --no-tunnel` |
| 一键停止全部公网服务（隧道/nginx/3000/5057/MySQL） | `python deploy\stop-public.py` |
| 只停公网入口（隧道 + nginx），保留本机后端/PDF/MySQL | `python deploy\stop-public.py --entry-only` |
| 全停但保留 MySQL | `python deploy\stop-public.py --keep-db` |
| 只看当前公网地址 | `Get-Content logs\quick-tunnel-url\quick-tunnel-url.txt` |
| 只启 443 直出（不启隧道） | `python deploy\start-public.py --no-tunnel` |
| 兼容旧入口（手动，不启隧道） | `python deploy\start-production.py` |

脚本行为与边界：

- `start-public.py`：MySQL → 3000 → 5057 → nginx(80/443/8080) → Quick Tunnel（默认）→ 端口/HTTP 健康检查；幂等跳过已运行服务与已存在的隧道守护，打印当前公网地址。日志：`logs/backend.log`、`logs/pdf_service.log`、`logs/quick-tunnel.log`、`logs/quick-tunnel-url/quick-tunnel-url.txt`。
- `stop-public.py`：停隧道守护与 `cloudflared.exe` → `nginx -s stop`（兜底按 80/443/8080 端口结束）→ 后端 3000 → PDF 5057 → MySQL；可用参数跳过部分停止；**不管 Vite 5173**。
- 原有 `scripts/start-all.py` / `stop-all.py` 只管 5173/3000/5057/MySQL，不管理 nginx 与隧道；`stop-all.py` 停掉 3000/5057/MySQL 会让运行中的 nginx 返回 502，不要混用。
- 公网脚本都**不设置开机自启**；`start-production.py` 仅作手动兼容入口保留，本机旧任务计划 `LanguageLearning-Production` 已删除。

补充验证（表单登录链路）：

```powershell
$base = 'https://127.0.0.1'
curl -s -k -o NUL -D - $base/ | Select-String '^HTTP|^Location'   # 未登录：302 /login.html?next=/
curl -s -k -o NUL -w "login_page=%{http_code}`n" $base/login.html    # 登录页：200
curl -s -k -w "`napi_noauth=%{http_code}`n" $base/api/health         # 未登录 API：401 JSON

# 正确登录后保存 Cookie 到临时文件（PowerShell 里密码用单引号）
$jar = "$env:TEMP\ll-cookies.txt"
curl -s -k -c $jar -H 'Content-Type: application/json' `
  -d '{"username":"llreader","password":"<密码>"}' $base/api/auth/login
curl -s -k -b $jar -o NUL -w "`nhome=%{http_code}`n" $base/           # 200
curl -s -k -b $jar -w "`napi=%{http_code}`n" $base/api/health         # 200
curl -s -k -b $jar -w "`npdf=%{http_code}`n" $base/pdf-api/health     # 200
curl -s -k -w "`nhealthz=%{http_code}`n" $base/healthz                # 200，免登录
```

手动兜底（脚本不可用或需只停某组件时）：

- 停 nginx：`Push-Location C:\nginx; .\nginx.exe -s stop; Pop-Location`
- 停隧道：结束命令行含 `run-quick-tunnel.py` 的 `python.exe` / `pythonw.exe` 进程，再结束 `cloudflared.exe`（`stop-public.py` 已自动处理）

---

## 5. 另一台电脑验证清单

```powershell
$base = 'https://127.0.0.1'
$jar = "$env:TEMP\ll-verify-cookies.txt"

# 未登录：页面 302 到登录页，API 401，healthz 200
curl -s -k -o NUL -D - $base/ | Select-String '^HTTP|^Location'
curl -s -k -w "`napi_noauth=%{http_code}`n" $base/api/health
curl -s -k -w "healthz=%{http_code}`n" $base/healthz

# 登录：错误密码 401，正确密码 200 + Set-Cookie
curl -s -k -w "`nwrong=%{http_code}`n" -H 'Content-Type: application/json' `
  -d '{"username":"llreader","password":"wrong"}' $base/api/auth/login
curl -s -k -c $jar -o NUL -w "login=%{http_code}`n" -H 'Content-Type: application/json' `
  -d '{"username":"llreader","password":"<密码>"}' $base/api/auth/login

# 登录后：页面/API/PDF 均 200
curl -s -k -b $jar -o NUL -w "home=%{http_code} bytes=%{size_download}`n" $base/
curl -s -k -b $jar -w "`napi=%{http_code}`n" $base/api/health
curl -s -k -b $jar -w "`npdf=%{http_code}`n" $base/pdf-api/health
curl -s -k -b $jar -c $jar -X POST -w "`nlogout=%{http_code}`n" $base/api/auth/logout

# HTTP 跳 HTTPS
curl -s -I http://127.0.0.1/ | Select-String '301|Location'
```

| 检查项 | 预期 |
| --- | --- |
| `http://127.0.0.1/` | 301 → `https://127.0.0.1/` |
| 未登录 `https://127.0.0.1/` | 302，`Location: /login.html?next=/` |
| `/login.html` | 200，出现用户名/密码输入框，可直接粘贴 |
| 未登录 `/api/health` | 401 JSON：`login required` |
| 错误密码登录 | 401 JSON：`用户名或密码错误` |
| 正确密码登录 | 200，下发 `ll_session` Cookie（HttpOnly / Secure / SameSite=Lax） |
| 登录后 `/` | 200（约 723 字节，`index.html`） |
| 登录后 `/api/health` | 200，`{"status":"ok","message":"MySQL 连接成功",...}` |
| 登录后 `/pdf-api/health` | 200，`{"ok":true,"engine":"pymupdf","version":"..."}` |
| `/healthz` | 200，`ok`（免鉴权） |
| 登出后 | 页面恢复 302 / API 恢复 401 |
| Quick Tunnel（若用） | 访问 `logs\quick-tunnel-url\quick-tunnel-url.txt` 中的地址，走同一套表单登录链路 |
| 浏览器操作 | 打开登录页粘贴账号密码 → 进入应用，查词、批注、朗读、导出 PDF/图片正常（PDF/图片落盘目录在 `server/pdf_service.py` 的 `EXPORT_IMAGE_DIR`，确认目标盘目录存在） |

> 自签证书下 curl 必须加 `-k`；换成正式证书后去掉 `-k`。密码只在登录页或 curl 请求体中使用，不要拼进 URL。

---

## 6. 常见问题

| 现象 | 原因 / 解决 |
| --- | --- |
| 另一台电脑 `npm run dev` 正常，但生产 443 首页 404 | 没执行 `npm run build` 生成 `dist/`，或 `locations.conf` 的 `root` 还是旧机路径 |
| nginx 启动报 `open() ... failed` / 找不到证书 | `deploy/nginx/nginx.conf` / `locations.conf` 仍是旧机绝对路径，按 §4.2 替换；`deploy/nginx/ssl/*` 是否已生成；新版已无 `auth_basic_user_file`，不再依赖 htpasswd |
| 打开页面报 502 Bad Gateway | 3000 或 5057 后端没起：`netstat -ano \| findstr "3000 5057"`，看 `logs/backend.log` / `logs/pdf_service.log` |
| `/api/health` 500 | MySQL 没启动、`.env` 的 `DB_*` 不对、或库未导入；先按 §4.6 验证 |
| PDF 导出失败 / 工具栏 PDF 按钮红灯 | 5057 未启动；或 venv 缺 `PyMuPDF/reportlab`：`pip install fastapi "uvicorn[standard]" PyMuPDF reportlab` |
| 浏览器请求 `/pdf-api` 404 或打到本机失败 | 确认拉取到的新版 `src/utils/pdfService.js` 是 `'/pdf-api'`，`vite.config.js` 和 nginx `locations.conf` 都含 `/pdf-api` 代理 |
| Quick Tunnel 地址打不开 / DNS 解析失败 | 隧道已重启地址变了（看 `logs/quick-tunnel-url/quick-tunnel-url.txt`）；或本机 DNS 负缓存，按 §4.9 排查 |
| cloudflared 进程还在，但公网地址打不开，`logs/quick-tunnel.log` 反复出现 `Unauthorized: Tunnel not found` | 服务端的 Quick Tunnel 注册已失效（长时间运行/异常后可能发生）；先 `python deploy\stop-public.py` 再 `python deploy\start-public.py` 重建隧道，读取 `logs/quick-tunnel-url/quick-tunnel-url.txt` 的新地址并复验 |
| `start-public.py` 报 `quick tunnel did not report a new URL within 30s`，日志出现 `quick tunnel provisioning failed with status 429` | Cloudflare 对短时间内反复创建 Quick Tunnel 限流；守护进程每 10s 自动重试，等待 1–2 分钟后看 `logs/quick-tunnel.log` 出现 `public url: ...`，再读取 `logs/quick-tunnel-url/quick-tunnel-url.txt`；期间不要反复重启隧道，旧地址在重试期间已不可用 |
| 3000/5057 在局域网/公网直接可访问（绕过鉴权） | 确认 `server/index.js` 已改为 `app.listen(PORT, '127.0.0.1', ...)` 且 `server/pdf_service.py` 仍 `host="127.0.0.1"` |
| 登录页打不开 / 404 | 没重新 `npm run build` 生成 `dist/login.html`；或 `locations.conf` 的 `location = /login.html` 被旧配置覆盖 |
| 登录接口返回 `503 登录凭据未配置` | `.env` 缺 `AUTH_*`；运行 `python deploy\set-auth-password.py <用户名> <密码>` 后重启后端 |
| 登录成功但刷新又回登录页 | 确认浏览器允许该站点的 Cookie；`AUTH_COOKIE_SECURE` 默认要求 HTTPS，本机 HTTP 调试可设 `0`；`AUTH_SESSION_SECRET` 变更后旧 Cookie 全部失效 |
| 登录后 API 仍 401 | 确认 nginx `locations.conf` 含 `auth_request /api/auth/check`，后端 `/api/auth/check` 带 Cookie 返回 200；改完配置需 `nginx -s reload` |
| 需要开机自动运行？ | 本部署不设置开机自启，按 §4.8 手动执行 `python deploy\start-public.py`；如确需自启，自行把任务计划指向 `deploy\start-public.py`（本手册不自动创建） |

---

## 7. 相关文档

- [PUBLIC_DEPLOYMENT.md](./PUBLIC_DEPLOYMENT.md) — 公网访问方案（nginx 同源反代 + 表单登录 + 签名 Cookie + TLS）详细说明与换机清单
- [migrate-to-new-pc.md](../docs/migrate-to-new-pc.md) — 换电脑基础环境部署（Node/MySQL/Python/整包复制）
- [GIT_GUIDE.md](./GIT_GUIDE.md) — Git 工作流与远端 SSH 约定
- [DISK_INTERFACES.md](./DISK_INTERFACES.md) — 磁盘 / 端口 / 路径接口权威清单
