"""
Quick Tunnel 守护脚本（无需域名 / Cloudflare 账号的公网访问方案）。

工作内容：
  1. 拉起 C:\\cloudflared\\cloudflared.exe tunnel --url http://127.0.0.1:8080
     （指向 nginx 的 127.0.0.1:8080 源站，表单登录 Cookie 校验与静态/API/PDF 反代都在那层）
  2. 从 cloudflared 输出里抓取临时公网地址 https://<随机>.trycloudflare.com，
     写入 logs/quick-tunnel-url/quick-tunnel-url.txt（地址每次重启都会变，以本文件为最新）
  3. 进程退出（配额 429 / 网络中断）后自动重连，循环重试

不设置开机自启；手动启动：由 deploy/start-public.py 拉起（或单独）：
  pythonw "D:\\PythonFiles\\Language-learning\\deploy\\run-quick-tunnel.py"
停止：deploy/stop-public.py（或关闭该守护与 cloudflared.exe）
"""
import os
import re
import subprocess
import sys
import time

DEPLOY_DIR = os.path.dirname(os.path.abspath(__file__))
APP = os.path.dirname(DEPLOY_DIR)
LOGS = os.path.join(APP, "logs")
URL_FILE = os.path.join(LOGS, "quick-tunnel-url", "quick-tunnel-url.txt")
LOG_FILE = os.path.join(LOGS, "quick-tunnel.log")
CLOUDFLARED = os.environ.get("LL_CLOUDFLARED") or r"C:\cloudflared\cloudflared.exe"
TARGET = "http://127.0.0.1:8080"

# Quick Tunnel 域名形如 xxx-yyy-zzzwww.trycloudflare.com；要求至少两个连字符，
# 避免把错误信息里的 https://api.trycloudflare.com/tunnel 误当成公网地址。
URL_RE = re.compile(r"https://[a-z0-9]+(?:-[a-z0-9]+){2,}\.trycloudflare\.com")
NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0) if sys.platform.startswith("win") else 0


def log(msg):
    try:
        os.makedirs(LOGS, exist_ok=True)
        with open(LOG_FILE, "a", encoding="utf-8") as f:
            f.write(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] {msg}\n")
    except Exception:
        pass


def write_url(url):
    os.makedirs(os.path.dirname(URL_FILE), exist_ok=True)
    with open(URL_FILE, "w", encoding="utf-8") as f:
        f.write(url + "\n")
    log(f"public url: {url}")


def main():
    os.makedirs(LOGS, exist_ok=True)
    os.makedirs(os.path.dirname(URL_FILE), exist_ok=True)
    # 新守护启动时清掉旧地址，避免上次隧道失效后仍被误认为可用。
    try:
        with open(URL_FILE, "w", encoding="utf-8"):
            pass
    except Exception:
        pass
    log("quick tunnel supervisor started")
    while True:
        proc = None
        try:
            proc = subprocess.Popen(
                [CLOUDFLARED, "tunnel", "--url", TARGET, "--no-autoupdate"],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.PIPE,
                text=True,
                encoding="utf-8",
                errors="replace",
                creationflags=NO_WINDOW,
            )
            url_found = False
            for line in proc.stderr:
                m = URL_RE.search(line)
                if m:
                    url_found = True
                    write_url(m.group(0))
                if "429" in line or "failed" in line or "ERR" in line:
                    log(line.strip())
            proc.wait()
            if not url_found:
                log(f"cloudflared exited without url (code={proc.returncode}); retrying in 10s")
                time.sleep(10)
            else:
                log(f"cloudflared exited (code={proc.returncode}); reconnecting in 5s")
                time.sleep(5)
        except Exception as e:
            log(f"supervisor error: {e}")
            if proc is not None:
                try:
                    proc.kill()
                except Exception:
                    pass
            time.sleep(10)


if __name__ == "__main__":
    main()
