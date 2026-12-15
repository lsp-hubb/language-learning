"""兼容旧入口：等价于 `python deploy/start-public.py --no-tunnel`。

旧版只拉起 MySQL / 3000 / 5057 / nginx（不启 Quick Tunnel）；完整公网一键脚本为
deploy/start-public.py，停止脚本为 deploy/stop-public.py。
"""
import os
import runpy
import sys

if __name__ == "__main__":
    script = os.path.join(os.path.dirname(os.path.abspath(__file__)), "start-public.py")
    sys.argv = [script, "--no-tunnel"]
    runpy.run_path(script, run_name="__main__")
