# 公网访问部署（方案 A：nginx 同源反代 + 表单登录 + TLS）

> 本文记录本机（Windows，项目根 `d:\PythonFiles\Language-learning`）已实施的公网访问方案。
> 目标：域名 + 公网 IPv4 下，浏览器只访问一个 HTTPS 入口，前端静态资源、主 API、PDF 服务全部同源；
> 入口由 nginx `auth_request` 调后端校验签名 Cookie，登录页为自定义网页表单；后端服务只监听 `127.0.0.1`，不直接暴露公网。
>
> 实施日期：2026-12-15。对应代码 HEAD：见 `git log -1`。

## 1. 架构与请求链路

```text
公网用户 ──HTTPS:443──> nginx（TLS + 限流 + auth_request 校验 Cookie）
                         ├── /login.html      → 自定义登录页（免鉴权，可粘贴账号密码）
                         ├── /api/auth/*      → http://127.0.0.1:3000  (登录/校验/登出，免鉴权)
                         ├── /                → dist/ 静态文件（需登录）
                         ├── /api/*           → http://127.0.0.1:3000  (Express，需登录)
                         └── /pdf-api/*       → http://127.0.0.1:5057/ (FastAPI，需登录，去掉前缀)
                                                    │
                                                    └── MySQL 127.0.0.1:3306（llapp 账号）
```

未登录访问页面 → nginx 302 到 `/login.html?next=<path>`；未登录访问 API/PDF → 401 JSON。
登录成功后后端下发 `HttpOnly; Secure; SameSite=Lax` 的签名 Cookie（`ll_session`，7 天有效），nginx 子请求 `/api/auth/check` 负责放行。
HTTP:80 统一 301 到 HTTPS。`/healthz` 免鉴权，仅用于探活。

### 关键改造（已落地）

| 文件 | 改动 | 原因 |
| --- | --- | --- |
| `src/utils/pdfService.js` | `PDF_SERVICE_URL = '/pdf-api'`（原 `http://127.0.0.1:5057`） | 公网下浏览器不能把请求打回用户本机 |
| `vite.config.js` | `server.proxy` 增 `/pdf-api → 127.0.0.1:5057`，rewrite 去前缀 | 开发态保持同源行为 |
| `server/index.js` | `app.set('trust proxy', 1)`；`app.listen(PORT, '127.0.0.1')` | 经反代取真实客户端 IP；禁止绕过网关直连 3000 |
| `.env` | `DB_HOST=127.0.0.1`、`DB_USER=llapp`、`DB_PASSWORD=<专用密码>`；`AUTH_USER` / `AUTH_PW_SALT` / `AUTH_PW_HASH` / `AUTH_SESSION_SECRET` | MySQL 不再用 root；登录凭据只存哈希，Cookie 用密钥签名 |
| `server/auth.js` | 登录 / 校验 / 登出接口，PBKDF2 校验 + 签名 Cookie + 单 IP 失败次数限制 | 替换 nginx Basic Auth，支持自定义登录页 |
| `public/login.html` | 自定义登录表单（用户名/密码输入框、错误提示、登录后回跳） | Vite 构建时复制到 `dist/login.html` |

FastAPI 侧仍是 `uvicorn.run(app, host="127.0.0.1", port=5057)`，CORS `*`：同源部署下 CORS 不参与，保留仅为本机 Vite 直连开发。

## 2. 本机落盘位置（实测路径）

| 组件 | 路径 | 说明 |
| --- | --- | --- |
| nginx 程序 | `C:\nginx\nginx.exe`（1.27.3，从 nginx.org 绿色包解压） | 配置 `C:\nginx\conf\nginx.conf` |
| nginx 配置副本 | `<项目根>\deploy\nginx\nginx.conf` | 维护用；改完复制到 `C:\nginx\conf\nginx.conf` |
| TLS 证书（占位） | `<项目根>\deploy\nginx\ssl\server.crt` / `server.key` | 自签名，CN=learn.example.com；**正式上线必须替换** |
| 登录凭据 / 会话密钥 | `<项目根>\.env` 的 `AUTH_USER` / `AUTH_PW_SALT` / `AUTH_PW_HASH` / `AUTH_SESSION_SECRET` | 由 `deploy/set-auth-password.py` 生成，已 gitignore；明文密码不落盘 |
| 自定义登录页源码 | `<项目根>\public\login.html` | 构建后落到 `dist\login.html`，nginx 对匿名放行 |
| 前端产物 | `<项目根>\dist\` | `npm run build` 生成，nginx 直接托管 |
| 旧 Basic Auth 文件 | `<项目根>\deploy\htpasswd` | 历史遗留、已不再使用；可保留或删除（已被 gitignore） |
| 公网启停脚本 | `<项目根>\deploy\start-public.py` / `stop-public.py` | 启动：MySQL/3000/5057/nginx + Quick Tunnel（`--no-tunnel` 可关）；停止：全部公网服务（`--entry-only` / `--keep-db` 可选）；不启/不碰 Vite 5173；`start-production.py` 为兼容旧入口（等价 `start-public.py --no-tunnel`） |
| 数据库备份 | `<项目根>\db-backup-*.sql` | 降权前用 mysqldump 全量备份，已 gitignore |

## 3. HTTPS 与域名（上线前必须做）

当前配置里的 `learn.example.com` 和自签证书是**占位**，任何人直接访问都会看到证书告警。正式上线步骤：

1. 把 DNS 的 A 记录指向本机公网 IPv4，确认 80/443 已从光猫/路由器转发到本机。
2. 申请受信任证书（Let's Encrypt / 云厂商免费证书），拿到 `server.crt` 和 `server.key`。
3. 替换 `<项目根>\deploy\nginx\ssl\` 下两个文件。
4. 把 `deploy\nginx\nginx.conf` 中两处 `server_name learn.example.com;` 改成真实域名，复制到 `C:\nginx\conf\nginx.conf`。
5. `C:\nginx\nginx.exe -t` 校验后 `C:\nginx\nginx.exe -s reload`。

> 自签证书仅用于本机联调（`curl -k`），**不要**直接对公网用户提供。

## 4. 账号与口令

| 用途 | 值 | 备注 |
| --- | --- | --- |
| 网页登录（自定义表单） | 用户 `llreader` / 密码 `BSBSdKYYXN9BiGVSzL6I2qVb` | 页面在 `/login.html` 直接粘贴；服务端只保存 PBKDF2 哈希与盐（`.env`），改密码见 §6 |
| MySQL 应用账号 | 用户 `llapp` / 密码 `LlApp_2026_Pub!` | 仅 `127.0.0.1`，权限见 §5；写入 `.env` |
| MySQL root | 保持原密码，仅本机管理用 | 应用不再使用 |

> 以上口令为本项目部署时生成，属于敏感信息；不要提交到公开仓库。`.env` 已 gitignore；旧 `deploy/htpasswd` 不再参与鉴权。
> 不要把明文密码写进 `login.html` 或 URL：那等于公开口令。浏览器可在登录页提示“保存密码”，下次自动填入。

## 5. MySQL 降权细节

```sql
CREATE USER IF NOT EXISTS 'llapp'@'127.0.0.1' IDENTIFIED BY '<见 .env>';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, REFERENCES, ALTER, INDEX, CREATE TEMPORARY TABLES
  ON language_learning.* TO 'llapp'@'127.0.0.1';
FLUSH PRIVILEGES;
```

权限说明：

- `ALTER`：启动迁移需要把 `articles.notes` / `note_favorites` 等升级为 `MEDIUMTEXT`，缺了会导致 notes 升级不了。
- `CREATE`：`/api/init` 与 `ensureFavoritesTable()` / `_ensureCanvasTable()` 使用 `CREATE TABLE IF NOT EXISTS`；即使表已存在，MySQL 仍会检查 CREATE 权限。缺了会导致 `/api/favorites` 返回 500、文章卡片收藏图标不亮。
- `REFERENCES`：上述建表语句含外键 `FOREIGN KEY ... REFERENCES articles(id)`，缺了会报 `REFERENCES command denied`。
- 其它权限是日常读写与索引维护所需。若修改权限后后端仍报旧错误，重启后端让连接池用新权限重连（可只结束 3000 端口进程后跑 `start-public.py`，不会换隧道域名）。

## 6. 日常运维

```powershell
# 启动公网部署全部服务（MySQL/3000/5057/nginx + Quick Tunnel，手动启停，无开机自启）
python "D:\PythonFiles\Language-learning\deploy\start-public.py"
# 只要 443 直出、不启 Quick Tunnel：
python "D:\PythonFiles\Language-learning\deploy\start-public.py" --no-tunnel

# 停止全部公网服务（隧道/nginx/3000/5057/MySQL）
python "D:\PythonFiles\Language-learning\deploy\stop-public.py"
# 只停公网入口（隧道+nginx），保留本机后端/PDF/MySQL
python "D:\PythonFiles\Language-learning\deploy\stop-public.py" --entry-only
# 停全部但保留 MySQL
python "D:\PythonFiles\Language-learning\deploy\stop-public.py" --keep-db

# 查看当前 Quick Tunnel 公网地址
Get-Content "D:\PythonFiles\Language-learning\logs\quick-tunnel-url\quick-tunnel-url.txt"

# nginx 校验 / 重载（停止请用 stop-public.py 或 nginx -s stop）
Push-Location C:\nginx; .\nginx.exe -t; .\nginx.exe -s reload; Pop-Location

# 改网页登录密码（生成 PBKDF2 哈希与盐，写入 .env；不保存明文）
python "D:\PythonFiles\Language-learning\deploy\set-auth-password.py" llreader <新密码>
# 改完必须重启后端（重新执行 start-public.py 或重启 node server/index.js）
```

- 公网部署**不设置开机自启**（不注册任务计划程序），需要时手动执行 `start-public.py`；停止用 `stop-public.py`。
- 开发态启停仍用 `scripts\start-all.py` / `stop-all.py`（会额外启 Vite 5173），不要与公网脚本混用停止逻辑。

## 7. 端到端验证记录（2026-12-15 实测）

| 检查项 | 命令/请求 | 结果 |
| --- | --- | --- |
| HTTP 跳 HTTPS | `curl -k http://127.0.0.1/` | 301 → `https://127.0.0.1/` |
| 未登录访问页面 | `curl -k -D - -o NUL https://127.0.0.1/` | 302，`Location: /login.html?next=/` |
| 登录页 | `curl -k https://127.0.0.1/login.html` | 200，含用户名/密码输入框 |
| 未登录访问 API | `curl -k https://127.0.0.1/api/health` | 401 JSON：`login required` |
| 登录（错误密码） | `curl -k -H 'Content-Type: application/json' -d '{...}' https://127.0.0.1/api/auth/login` | 401 JSON |
| 登录（正确密码） | `curl -k -c cookies.txt -H 'Content-Type: application/json' -d '{\"username\":\"llreader\",\"password\":\"***\"}' https://127.0.0.1/api/auth/login` | 200，下发 `ll_session` Cookie（HttpOnly/Secure/SameSite=Lax） |
| 登录后静态页 | `curl -k -b cookies.txt https://127.0.0.1/` | 200，723 字节 |
| 登录后主 API | `curl -k -b cookies.txt https://127.0.0.1/api/health` | 200，MySQL 连接成功 |
| 登录后 PDF 反代 | `curl -k -b cookies.txt https://127.0.0.1/pdf-api/health` | 200，`{"ok":true}` |
| 探活 | `curl -k https://127.0.0.1/healthz` | 200 `ok`，免鉴权 |
| 登出 | `curl -k -b cookies.txt -c cookies.txt -X POST https://127.0.0.1/api/auth/logout` | 200；随后再访问页面回到 302 / API 回到 401 |

> 自签证书下 curl 必须加 `-k`；换成正式证书后去掉。Cookie 也可在浏览器登录页粘贴账号密码后由浏览器自动管理。

## 8. 换电脑时的改动清单

1. **路径**：把 `deploy/nginx/nginx.conf` 里 `<项目根>` 全部替换为新机实际路径（证书、locations.conf、dist 三处），`locations.conf` 里的 `root` 同样要改；把 `C:\nginx` 改成新机 nginx 实际安装目录（`deploy/start-public.py` / `stop-public.py` 的 `NGINX_DIR`，也可用环境变量 `LL_NGINX_DIR` 覆盖）。
2. **Python**：`deploy/start-public.py` 自动探测 `<项目父目录>\.venv\Scripts\python.exe` → PATH 的 `python`，并校验 PDF 依赖；新机需保证虚拟环境在项目父目录且 `PyMuPDF/reportlab/fastapi/uvicorn/edge-tts` 可用。
3. **MySQL**：在新机建 `llapp`@`127.0.0.1` 并授权（§5），把新密码写入新机 `.env` 的 `DB_PASSWORD`；导入数据库备份（`mysql -uroot -p language_learning < db-backup-*.sql`）。root 密码按新机实际设置。
4. **域名与证书**：重新解析 A 记录、申请证书、替换 `ssl/` 下文件并改 `server_name`。
5. **表单登录凭据**：不要复制明文密码；在新机运行 `python deploy\set-auth-password.py <用户名> <密码>`，它会写入新机 `.env`（PBKDF2 哈希、盐、Cookie 签名密钥），然后重启后端。nginx 已不需要 `deploy/htpasswd`。
6. **启停方式**：不设置开机自启；日常使用 `python deploy\start-public.py` 启动、`python deploy\stop-public.py` 停止（参数见 §6），确认 `C:\nginx` 与 Python/Node 路径正确。
7. **验证**：按 §7 逐条跑一遍；特别注意未登录 302、登录 Cookie、登录后 `/pdf-api/health` 与静态资源 MIME。
8. **前端产物**：在新机 `npm ci && npm run build` 重新生成 `dist/`（不要直接复制旧 dist）。

> 另一台电脑「拉取本次未提交改动后」的逐步操作手册（含提交推送 / 离线转交、被 gitignore 文件的补全与命令）见 [DEPLOY_HANDOFF.md](./DEPLOY_HANDOFF.md)。
