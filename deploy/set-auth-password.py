"""
设置公网表单登录凭据（写入项目根 .env，该文件已被 gitignore）。

用法：
  python deploy/set-auth-password.py <用户名> <密码>
  python deploy/set-auth-password.py            # 交互式输入（密码不回显）

只保存 PBKDF2-HMAC-SHA256 哈希与随机盐，不保存明文密码；
首次运行还会生成 AUTH_SESSION_SECRET（Cookie 签名密钥），已存在则保留。
"""
import getpass
import hashlib
import os
import secrets
import sys

ITERATIONS = 120_000
KEY_BYTES = 32
ENV_PATH = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), ".env")
KEYS = ("AUTH_USER", "AUTH_PW_SALT", "AUTH_PW_HASH", "AUTH_SESSION_SECRET")


def read_env():
    if not os.path.exists(ENV_PATH):
        return []
    with open(ENV_PATH, "r", encoding="utf-8") as f:
        return f.read().splitlines()


def set_key(lines, key, value):
    for i, line in enumerate(lines):
        if line.startswith(key + "="):
            lines[i] = f"{key}={value}"
            return
    if lines and lines[-1].strip():
        lines.append("")
    lines.append("# 公网表单登录（由 deploy/set-auth-password.py 生成，勿提交）")
    for key2 in KEYS:
        lines.append(f"{key2}=")
    for i, line in enumerate(lines):
        if line.startswith(key + "="):
            lines[i] = f"{key}={value}"
            return


def main():
    username = sys.argv[1] if len(sys.argv) > 1 else input("用户名: ").strip()
    password = sys.argv[2] if len(sys.argv) > 2 else getpass.getpass("密码: ")
    if not username or not password:
        print("FAIL: 用户名/密码不能为空")
        return 1

    lines = read_env()
    existing_secret = ""
    for line in lines:
        if line.startswith("AUTH_SESSION_SECRET="):
            existing_secret = line.split("=", 1)[1].strip()
            break
    secret = existing_secret or secrets.token_hex(32)
    salt = secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), bytes.fromhex(salt), ITERATIONS, KEY_BYTES
    ).hex()

    set_key(lines, "AUTH_USER", username)
    set_key(lines, "AUTH_PW_SALT", salt)
    set_key(lines, "AUTH_PW_HASH", digest)
    set_key(lines, "AUTH_SESSION_SECRET", secret)

    with open(ENV_PATH, "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(lines) + "\n")
    print(f"OK: 已更新 {ENV_PATH} 的 AUTH_USER / AUTH_PW_SALT / AUTH_PW_HASH / AUTH_SESSION_SECRET")
    print("提示：重启后端（node server/index.js）后生效，明文密码不会写入任何文件。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
