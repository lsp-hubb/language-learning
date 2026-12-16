"""
公网部署一键启动脚本（与 scripts/start-all.py 对应，无开机自启）。

启动顺序：
  MySQL(3306) -> Express 后端(3000) -> PDF 服务(5057) -> nginx(80/443 + 127.0.0.1:8080)
  -> Cloudflare Quick Tunnel 守护（默认启动，可用 --no-tunnel 跳过）

特性：
  - 全部路径自动推导（本脚本位于 <项目根>/deploy/），换机只需改 NGINX_DIR / cloudflared 路径；
  - 端口/进程已就绪则跳过，不重复拉起（幂等）；
  - 启动后轮询端口 + HTTP 健康检查（后端 /api/health、PDF /health、nginx /healthz）；
  - 不写计划任务、不设置开机自启；停止请运行同目录 stop-public.py。

用法：
  python "D:\\PythonFiles\\Language-learning\\deploy\\start-public.py"
  python "D:\\PythonFiles\\Language-learning\\deploy\\start-public.py" --no-tunnel
"""
import argparse
import os
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request

DEPLOY_DIR = os.path.dirname(os.path.abspath(__file__))
APP = os.path.dirname(DEPLOY_DIR)
LOGS = os.path.join(APP, "logs")
NGINX_DIR = os.environ.get("LL_NGINX_DIR") or r"C:\nginx"
CLOUDFLARED = os.environ.get("LL_CLOUDFLARED") or r"C:\cloudflared\cloudflared.exe"
TUNNEL_SCRIPT = os.path.join(DEPLOY_DIR, "run-quick-tunnel.py")
URL_FILE = os.path.join(LOGS, "quick-tunnel-url", "quick-tunnel-url.txt")
TUNNEL_LOG = os.path.join(LOGS, "quick-tunnel.log")

MYSQL_PORT = 3306
BACKEND_PORT = 3000
PDF_PORT = 5057
NGINX_PORTS = (80, 443, 8080)

DETACH = (
    subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP
    if sys.platform.startswith("win") else 0
)
NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0) if sys.platform.startswith("win") else 0
HIDDEN_FLAGS = subprocess.CREATE_NEW_PROCESS_GROUP | NO_WINDOW if sys.platform.startswith("win") else 0


def detect_node():
    for cand in ("node", "node.exe"):
        p = shutil.which(cand)
        if p:
            return p
    pf = os.environ.get("ProgramFiles") or r"C:\Program Files"
    for fallback in (
        os.path.join(pf, "nodejs", "node.exe"),
        r"C:\Program Files\nodejs\node.exe",
        r"D:\Program Files\nodejs\node.exe",
    ):
        if os.path.exists(fallback):
            return fallback
    return "node"


def detect_mysql_service():
    if not sys.platform.startswith("win"):
        return "mysql"
    try:
        out = subprocess.run(
            'sc query type= service state= all | findstr /I "MySQL"',
            shell=True, capture_output=True, text=True, timeout=15,
        ).stdout
        names = []
        for ln in out.splitlines():
            ln = ln.strip()
            if ln.startswith("SERVICE_NAME:"):
                names.append(ln.split(":", 1)[1].strip())
        for n in names:
            if n.upper() == "MYSQL80":
                return n
        return names[0] if names else "MySQL80"
    except Exception:
        return "MySQL80"


def detect_mysqld():
    if not sys.platform.startswith("win"):
        return None
    program_data = os.environ.get("ProgramData") or r"C:\ProgramData"
    for cand in (
        shutil.which("mysqld"),
        r"C:\Program Files\MySQL\MySQL Server 8.0\bin\mysqld.exe",
        r"D:\Program Files\MySQL\MySQL Server 8.0\bin\mysqld.exe",
    ):
        if cand and os.path.exists(cand):
            return cand
    # 常见安装盘符兜底
    for drive in ("C:", "D:", "E:"):
        cand = os.path.join(drive + "\\", "Program Files", "MySQL", "MySQL Server 8.0", "bin", "mysqld.exe")
        if os.path.exists(cand):
            return cand
    return None


def detect_my_ini():
    program_data = os.environ.get("ProgramData") or r"C:\ProgramData"
    candidates = [
        os.path.join(program_data, "MySQL", "MySQL Server 8.0", "my.ini"),
        r"C:\ProgramData\MySQL\MySQL Server 8.0\my.ini",
        r"D:\ProgramData\MySQL\MySQL Server 8.0\my.ini",
    ]
    mysqld = detect_mysqld()
    if mysqld:
        candidates.insert(0, os.path.join(os.path.dirname(os.path.dirname(mysqld)), "my.ini"))
    for cand in candidates:
        if cand and os.path.exists(cand):
            return cand
    return None


NODE = detect_node()
MYSQL_SVC = detect_mysql_service()


def port_up(port):
    out = subprocess.run("netstat -ano", capture_output=True, text=True).stdout
    return any(f":{port} " in ln and "LISTENING" in ln for ln in out.splitlines())


def wait_for_port(port, timeout=10, interval=1.0, label=None):
    name = label or f"port {port}"
    deadline = time.time() + timeout
    attempt = 0
    while True:
        attempt += 1
        if port_up(port):
            print(f"[public] {name} ready (port {port}, after {attempt} check(s))")
            return True
        if time.time() >= deadline:
            print(f"[public] {name} NOT ready (port {port}, timeout {timeout}s)")
            return False
        time.sleep(interval)


def wait_for_http_ok(url, timeout=10, interval=1.0, label="health", timeout_per_req=3):
    deadline = time.time() + timeout
    attempt = 0
    last = "no attempt"
    while True:
        attempt += 1
        try:
            with urllib.request.urlopen(url, timeout=timeout_per_req) as r:
                body = r.read().decode(errors="replace")
                if r.status == 200:
                    print(f"[public] {label} OK: {body} (after {attempt} check(s))")
                    return True
                last = f"HTTP {r.status}"
        except urllib.error.HTTPError as e:
            last = f"HTTP {e.code}"
        except Exception as e:
            last = str(e)
        if time.time() >= deadline:
            print(f"[public] {label} FAILED ({last}, timeout {timeout}s, {attempt} check(s))")
            return False
        time.sleep(interval)


def _open_log(logfile):
    if not logfile:
        return None
    os.makedirs(LOGS, exist_ok=True)
    return open(os.path.join(LOGS, logfile), "w", encoding="utf-8", errors="replace")


def launch(args, cwd=APP, label="", logfile=None):
    """后台启动 console 子进程（脱离终端，脚本退出后继续存活），输出写 logs/<logfile>。"""
    f = _open_log(logfile)
    out = f if f else subprocess.DEVNULL
    err = subprocess.STDOUT if f else subprocess.DEVNULL
    p = subprocess.Popen(args, cwd=cwd, creationflags=DETACH, stdout=out, stderr=err)
    suffix = f", log: logs/{logfile}" if logfile else ""
    print(f"[public] {label} launched (pid {p.pid}){suffix}")


def launch_hidden(args, cwd=APP, label="", logfile=None):
    """无黑框启动子进程（CREATE_NO_WINDOW + CREATE_NEW_PROCESS_GROUP）。

    不用 DETACHED_PROCESS：与 CREATE_NO_WINDOW 叠加在 Windows 上行为未定义，
    console 程序（python.exe）可能反而弹出黑框。
    """
    f = _open_log(logfile)
    out = f if f else subprocess.DEVNULL
    err = subprocess.STDOUT if f else subprocess.DEVNULL
    p = subprocess.Popen(args, cwd=cwd, creationflags=HIDDEN_FLAGS, stdout=out, stderr=err)
    suffix = f", log: logs/{logfile}" if logfile else ""
    print(f"[public] {label} launched hidden (pid {p.pid}){suffix}")


def _python_can_run_pdf(py):
    """校验 python 能真正导入 PDF 依赖（避免选中旧机残留/缺包 venv）。"""
    try:
        r = subprocess.run(
            [py, "-c", "import fastapi, uvicorn, fitz, reportlab"],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            creationflags=NO_WINDOW, timeout=30,
        )
        return r.returncode == 0
    except Exception:
        return False


def detect_python():
    """探测可用的 python.exe（用 python.exe 而非 pythonw.exe 以保留 uvicorn 日志）。"""
    for cand in (
        os.path.join(os.path.dirname(APP), ".venv", "Scripts", "python.exe"),
        shutil.which("python"),
    ):
        if cand and os.path.exists(cand) and _python_can_run_pdf(cand):
            return cand
    return "python"


def start_mysql():
    if port_up(MYSQL_PORT):
        print(f"[public] {MYSQL_SVC} already up")
        return
    try:
        subprocess.run(f"net start {MYSQL_SVC}", shell=True,
                       capture_output=True, text=True, timeout=30)
        if port_up(MYSQL_PORT):
            print(f"[public] {MYSQL_SVC} started via service")
            return
    except Exception:
        pass
    mysqld = detect_mysqld()
    ini = detect_my_ini()
    if not mysqld:
        print(f"[public] {MYSQL_SVC} start failed (may need admin); mysqld not found, skip")
        return
    args = [mysqld]
    if ini:
        args.append(f"--defaults-file={ini}")
    try:
        subprocess.Popen(args, creationflags=HIDDEN_FLAGS,
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        time.sleep(3)
        if port_up(MYSQL_PORT):
            print("[public] mysqld started directly (no admin needed)")
        else:
            print(f"[public] mysqld launched but {MYSQL_PORT} not listening yet")
    except Exception as e:
        print(f"[public] mysqld direct start failed: {e}")


def start_nginx():
    nginx_exe = os.path.join(NGINX_DIR, "nginx.exe")
    if port_up(80) and port_up(443):
        print("[public] nginx 80/443 already up")
        return
    if not os.path.exists(nginx_exe):
        print(f"[public] WARNING: nginx not found: {nginx_exe}; skip")
        return
    launch_hidden([nginx_exe], cwd=NGINX_DIR, label="nginx")
    wait_for_port(80, timeout=5, label="nginx 80")
    wait_for_port(443, timeout=5, label="nginx 443")
    wait_for_port(8080, timeout=5, label="nginx 8080 (tunnel source)")


def find_tunnel_supervisors():
    """查找正在运行的 run-quick-tunnel.py 守护进程 PID。"""
    if not sys.platform.startswith("win"):
        return []
    ps = (
        "Get-CimInstance Win32_Process | Where-Object { "
        "($_.Name -eq 'python.exe' -or $_.Name -eq 'pythonw.exe') -and "
        "$_.CommandLine -and $_.CommandLine -match 'run-quick-tunnel\\.py' "
        "} | ForEach-Object { $_.ProcessId }"
    )
    try:
        r = subprocess.run(
            ["powershell", "-NoProfile", "-Command", ps],
            capture_output=True, text=True, timeout=20, creationflags=NO_WINDOW,
        )
        return [int(x) for x in r.stdout.split() if x.isdigit()]
    except Exception:
        return []


def read_url_file():
    try:
        with open(URL_FILE, "r", encoding="utf-8") as f:
            return f.read().strip()
    except Exception:
        return ""


def start_tunnel():
    if not os.path.exists(TUNNEL_SCRIPT):
        print(f"[public] WARNING: tunnel supervisor not found: {TUNNEL_SCRIPT}; skip")
        return None
    if not os.path.exists(CLOUDFLARED):
        print(f"[public] WARNING: cloudflared not found: {CLOUDFLARED}; skip quick tunnel")
        return None
    sups = find_tunnel_supervisors()
    if sups:
        print(f"[public] quick tunnel supervisor already running (pid {', '.join(map(str, sups))})")
        url = read_url_file()
        if url:
            print(f"[public] quick tunnel url: {url}")
        return url
    old_url = read_url_file()
    launch_hidden([sys.executable, TUNNEL_SCRIPT], label="quick-tunnel")
    deadline = time.time() + 30
    while time.time() < deadline:
        url = read_url_file()
        if url and url != old_url:
            print(f"[public] quick tunnel url: {url}")
            return url
        time.sleep(1)
    url = read_url_file()
    print("[public] WARNING: quick tunnel did not report a new URL within 30s "
          f"(check {TUNNEL_LOG}; supervisor keeps retrying in background; "
          f"old url file is stale: {url or '<empty>'})")
    return None


def main():
    parser = argparse.ArgumentParser(description="Start public deployment services (manual, no auto-start)")
    parser.add_argument("--no-tunnel", action="store_true",
                        help="do not start Cloudflare Quick Tunnel (443 direct mode only)")
    args = parser.parse_args()

    os.makedirs(LOGS, exist_ok=True)
    print(f"[public] project root : {APP}")
    print(f"[public] node         : {NODE}")
    print(f"[public] mysql service: {MYSQL_SVC}")
    print(f"[public] nginx dir    : {NGINX_DIR}")

    # 1) MySQL
    start_mysql()
    wait_for_port(MYSQL_PORT, timeout=10, label="mysql")

    # 2) Express backend 3000
    if not port_up(BACKEND_PORT):
        launch([NODE, "server/index.js"], label="backend", logfile="backend.log")
        wait_for_port(BACKEND_PORT, timeout=10, label="backend")
    else:
        print(f"[public] backend {BACKEND_PORT} already up")

    # 3) PDF service 5057
    if not port_up(PDF_PORT):
        launch_hidden([detect_python(), os.path.join("server", "pdf_service.py")],
                      label="pdf-service", logfile="pdf_service.log")
        wait_for_port(PDF_PORT, timeout=10, label="pdf-service")
    else:
        print(f"[public] pdf-service {PDF_PORT} already up")

    # 4) nginx (80/443 public + 127.0.0.1:8080 tunnel source)
    start_nginx()

    # 5) health checks
    backend_ok = wait_for_http_ok(
        f"http://127.0.0.1:{BACKEND_PORT}/api/health",
        timeout=10, label="backend health",
    )
    pdf_ok = wait_for_http_ok(
        f"http://127.0.0.1:{PDF_PORT}/health",
        timeout=10, label="pdf health",
    )
    nginx_ok = wait_for_http_ok(
        "http://127.0.0.1:8080/healthz",
        timeout=10, label="nginx healthz (8080)",
    )

    # 6) Quick Tunnel (optional)
    url = None
    if args.no_tunnel:
        print("[public] quick tunnel skipped (--no-tunnel)")
    else:
        url = start_tunnel()

    # 7) summary
    for port in (MYSQL_PORT, BACKEND_PORT, PDF_PORT) + NGINX_PORTS:
        print(f"[public] port {port}:", "UP" if port_up(port) else "DOWN")
    print("[public] local https : https://127.0.0.1/ (self-signed cert: curl -k)")
    if args.no_tunnel:
        print("[public] public url  : (quick tunnel disabled; 443 direct only)")
    elif url:
        print(f"[public] public url  : {url}")
    else:
        print("[public] public url  : (not available; see logs/quick-tunnel.log)")
    if not (backend_ok and pdf_ok and nginx_ok):
        print("[public] WARNING: one or more health checks failed; see logs/")
    print("[public] done")


if __name__ == "__main__":
    main()
