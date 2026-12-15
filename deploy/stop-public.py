"""
公网部署一键停止脚本（与 scripts/stop-all.py 对应）。

停止顺序：
  Quick Tunnel 守护 -> cloudflared -> nginx(80/443/8080) -> Express(3000) -> PDF(5057) -> MySQL(3306)

说明：
  - 默认停止全部公网部署相关服务；不触碰开发态 Vite(5173)；
  - `--entry-only`：只停公网入口（隧道 + nginx），保留本机后端/PDF/MySQL；
  - `--keep-db`：保留 MySQL 不停止；
  - 按端口定位监听进程并用 taskkill 结束，MySQL 优先 `net stop`（管理员）否则强制结束 3306 进程。

用法：
  python "D:\\PythonFiles\\Language-learning\\deploy\\stop-public.py"
  python "D:\\PythonFiles\\Language-learning\\deploy\\stop-public.py" --entry-only
  python "D:\\PythonFiles\\Language-learning\\deploy\\stop-public.py" --keep-db
"""
import argparse
import os
import subprocess
import sys
import time

DEPLOY_DIR = os.path.dirname(os.path.abspath(__file__))
APP = os.path.dirname(DEPLOY_DIR)
NGINX_DIR = os.environ.get("LL_NGINX_DIR") or r"C:\nginx"

MYSQL_PORT = 3306
BACKEND_PORT = 3000
PDF_PORT = 5057
NGINX_PORTS = (80, 443, 8080)

NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0) if sys.platform.startswith("win") else 0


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


def is_admin():
    if not sys.platform.startswith("win"):
        return os.geteuid() == 0
    try:
        import ctypes
        return bool(ctypes.windll.shell32.IsUserAnAdmin())
    except Exception:
        return False


def port_up(port):
    try:
        out = subprocess.run("netstat -ano", capture_output=True, text=True, timeout=15).stdout
    except Exception:
        return False
    return any(f":{port} " in ln and "LISTENING" in ln for ln in out.splitlines())


def kill_by_port(port, label=""):
    try:
        out = subprocess.run("netstat -ano", capture_output=True, text=True,
                             timeout=15, shell=True).stdout
    except Exception as e:
        print(f"[public] netstat failed for {label}: {e}")
        return False
    pids = set()
    for ln in out.splitlines():
        if f":{port} " in ln and "LISTENING" in ln:
            parts = ln.split()
            pid = parts[-1]
            if pid.isdigit():
                pids.add(pid)
    if not pids:
        print(f"[public] {label} (port {port}) not running, skip")
        return False
    for pid in pids:
        try:
            subprocess.run(f"taskkill /PID {pid} /F", shell=True,
                           capture_output=True, text=True, timeout=15)
            print(f"[public] {label} (port {port}) killed pid {pid}")
        except Exception as e:
            print(f"[public] taskkill pid {pid} failed: {e}")
    return True


def find_tunnel_supervisors():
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


def stop_tunnel():
    pids = find_tunnel_supervisors()
    if pids:
        for pid in pids:
            try:
                subprocess.run(f"taskkill /PID {pid} /F", shell=True,
                               capture_output=True, text=True, timeout=15)
                print(f"[public] quick-tunnel supervisor killed pid {pid}")
            except Exception as e:
                print(f"[public] kill tunnel supervisor pid {pid} failed: {e}")
    else:
        print("[public] quick-tunnel supervisor not running, skip")
    # cloudflared（按镜像名结束所有 cloudflared.exe）
    res = subprocess.run("taskkill /IM cloudflared.exe /F", shell=True,
                         capture_output=True, text=True, timeout=15)
    if res.returncode == 0:
        print("[public] cloudflared killed")
    else:
        print("[public] cloudflared not running, skip")


def stop_nginx():
    nginx_exe = os.path.join(NGINX_DIR, "nginx.exe")
    if not any(port_up(p) for p in NGINX_PORTS):
        print("[public] nginx not running, skip")
        return
    if os.path.exists(nginx_exe):
        try:
            res = subprocess.run([nginx_exe, "-s", "stop"], cwd=NGINX_DIR,
                                 capture_output=True, text=True, timeout=15)
            if res.returncode != 0:
                msg = (res.stderr or res.stdout or "").strip()
                if msg:
                    print("[public] nginx -s stop:", msg)
            else:
                print("[public] nginx -s stop sent")
        except Exception as e:
            print("[public] nginx -s stop failed:", e)
        time.sleep(1.5)
    for port in NGINX_PORTS:
        if port_up(port):
            kill_by_port(port, "nginx")
    if not any(port_up(p) for p in NGINX_PORTS):
        print("[public] nginx stopped")
    else:
        print("[public] WARNING: nginx ports still listening:", [p for p in NGINX_PORTS if port_up(p)])


def stop_mysql():
    MYSQL_SVC = detect_mysql_service()
    if not port_up(MYSQL_PORT):
        print(f"[public] {MYSQL_SVC} not running, skip")
        return
    if is_admin():
        try:
            res = subprocess.run(f"net stop {MYSQL_SVC}", shell=True, capture_output=True,
                                 text=True, timeout=30)
            if res.returncode == 0:
                print(f"[public] {MYSQL_SVC} stopped")
            else:
                msg = (res.stderr or res.stdout or "").strip()
                if "没有启动" in msg or "not started" in msg or "service is not" in msg:
                    print(f"[public] {MYSQL_SVC} not running, skip")
                else:
                    print("[public] MySQL stop failed:", msg)
        except Exception as e:
            print("[public] MySQL stop error:", e)
    else:
        print(f"[public] {MYSQL_SVC}: no admin, forcing mysqld process kill...")
        if not kill_by_port(MYSQL_PORT, f"MySQL ({MYSQL_SVC})"):
            print(f"[public] {MYSQL_SVC} not running, skip")


def main():
    parser = argparse.ArgumentParser(description="Stop public deployment services (manual, no auto-start)")
    parser.add_argument("--entry-only", action="store_true",
                        help="stop only tunnel + nginx; keep backend/PDF/MySQL running")
    parser.add_argument("--keep-db", action="store_true",
                        help="do not stop MySQL")
    args = parser.parse_args()

    print(f"[public] project root : {APP}")

    # 1) 公网隧道（守护进程 + cloudflared）
    stop_tunnel()

    # 2) nginx 公网入口（80/443/8080）
    stop_nginx()

    if args.entry_only:
        print("[public] --entry-only: backend/PDF/MySQL left untouched; Vite 5173 not managed")
        print("[public] done")
        return

    # 3) 后端 / PDF（按端口）
    kill_by_port(BACKEND_PORT, "backend (express)")
    kill_by_port(PDF_PORT, "pdf-service (pymupdf)")

    # 4) MySQL
    if args.keep_db:
        print("[public] --keep-db: MySQL left running")
    else:
        stop_mysql()

    print("[public] Vite 5173 (dev) is not managed by this script")
    print("[public] done")


if __name__ == "__main__":
    main()
