"""把「饭来了」部署到原服务器的独立子区 /opt/fanlaile（原「果子来了」不受影响）。

用法：
    python deploy/deploy_fanlaile.py --key ~/.ssh/fruits_deploy
    python deploy/deploy_fanlaile.py --key ~/.ssh/fruits_deploy --check

做的事：
    1. 打包 fanlaile/（排除 node_modules / data / __pycache__ 等）
    2. 上传解压到 /opt/fanlaile
    3. 首次部署生成 config.env（随机 SECRET_KEY）
    4. 独立 venv 安装依赖 + 数据库迁移
    5. 把 frontend/dist 的四端页面分别发布到 /opt/fanlaile/www/fanlaile-{user,merchant,rider,admin}/
    6. 安装 nginx 子区片段与 systemd 服务 fanlaile（端口 8002）
    7. 重启并自检（四端子区首页 / 旧子区重定向 / 接口 / 原项目健康）
"""
import argparse
import base64
import os
import sys
import tarfile
import tempfile
import time
from pathlib import Path

try:
    import paramiko
except ImportError:
    raise SystemExit("需要 paramiko：pip install paramiko")

REPO = Path(__file__).resolve().parent.parent
SRC = REPO / "fanlaile"

EXCLUDE_NAMES = {"node_modules", "data", "__pycache__", ".venv", "venv", ".pytest_cache"}

REMOTE_SH = r'''#!/bin/bash
set -euo pipefail
APP=/opt/fanlaile
cd "$APP"
mkdir -p data media www nginx

# 1) 首次部署生成环境变量
if [ ! -f config.env ]; then
  SECRET=$(python3 -c "import secrets;print(secrets.token_urlsafe(48))")
  printf 'FANLAILE_SECRET_KEY=%s\nFANLAILE_DEBUG=0\nFANLAILE_ALLOWED_HOSTS=guozilaile.cn,www.guozilaile.cn,127.0.0.1,localhost\n' "$SECRET" > config.env
  chmod 600 config.env
fi

# 复用原项目同一套阿里云短信配置（只追加一次）
if [ -f /opt/fruits/deploy/.env ] && ! grep -q '^SMS_MODE=' config.env; then
  grep -E '^SMS_(MODE|ACCESS_KEY_ID|ACCESS_KEY_SECRET|SIGN_NAME|TEMPLATE_CODE|VALID_MINUTES|INTERVAL_SECONDS)=' /opt/fruits/deploy/.env >> config.env || true
  echo "已复制原项目短信配置到 config.env"
fi

# 2) 独立虚拟环境与依赖
if [ ! -x .venv/bin/python ]; then python3 -m venv .venv; fi
.venv/bin/pip install -q --upgrade pip
.venv/bin/pip install -q -r requirements.txt

# 3) 数据库迁移 + 初始化管理员与平台配置
.venv/bin/python manage.py migrate --noinput
.venv/bin/python manage.py seed

# 4) 发布四端独立页面到各自子区目录 www/fanlaile-{user,merchant,rider,admin}
if [ -d frontend/dist ]; then
  for end in user merchant rider admin; do
    dir="www/fanlaile-$end"
    rm -rf "$dir"
    mkdir -p "$dir"
    cp -r frontend/dist/. "$dir/"
    if [ ! -f "frontend/dist/$end.html" ]; then
      echo "缺少 frontend/dist/$end.html，请先在本地执行 npm run build" >&2
      exit 1
    fi
    mv "$dir/$end.html" "$dir/index.html"
    rm -f "$dir/user.html" "$dir/merchant.html" "$dir/rider.html" "$dir/admin.html"
  done
  rm -rf www/fanlaile
else
  echo "缺少 frontend/dist，请先在本地执行 npm run build" >&2
  exit 1
fi

# 5) nginx 子区片段 + systemd 服务
cp deploy/nginx-fanlaile.inc nginx/fanlaile.inc
cp deploy/fanlaile.service /etc/systemd/system/fanlaile.service
systemctl daemon-reload
systemctl enable fanlaile >/dev/null 2>&1 || true
systemctl restart fanlaile
nginx -t
systemctl reload nginx

sleep 2
echo "--- 服务状态 ---"
systemctl is-active fanlaile || true
echo "--- 本机健康检查 ---"
curl -s http://127.0.0.1:8002/fanlaile/api/health; echo
echo "--- HTTPS 四端子区首页 ---"
for end in user merchant rider admin; do
  printf '%s: ' "$end"
  curl -sk -o /dev/null -w '%{http_code}\n' "https://127.0.0.1/fanlaile-$end/" -H 'Host: guozilaile.cn'
done
echo "--- 旧 /fanlaile/ 重定向 ---"
curl -sk -o /dev/null -w '%{http_code} -> %{redirect_url}\n' https://127.0.0.1/fanlaile/ -H 'Host: guozilaile.cn'
echo "--- HTTPS 子区接口 ---"
curl -sk https://127.0.0.1/fanlaile/api/health -H 'Host: guozilaile.cn'; echo
echo "--- 原项目健康 ---"
curl -s http://127.0.0.1/api/health; echo
echo "--- 最近日志 ---"
journalctl -u fanlaile -n 5 --no-pager | tail -5
'''

CHECK_CMD = r'''
echo "--- fanlaile 服务 ---"; systemctl is-active fanlaile || true
echo "--- 本机接口 ---"; curl -s http://127.0.0.1:8002/fanlaile/api/health; echo
echo "--- HTTPS 四端首页 ---"
for end in user merchant rider admin; do
  printf '%s: ' "$end"
  curl -sk -o /dev/null -w '%{http_code}\n' "https://127.0.0.1/fanlaile-$end/" -H 'Host: guozilaile.cn'
done
echo "--- 旧 /fanlaile/ 重定向 ---"; curl -sk -o /dev/null -w '%{http_code} -> %{redirect_url}\n' https://127.0.0.1/fanlaile/ -H 'Host: guozilaile.cn'
echo "--- HTTPS 接口 ---"; curl -sk https://127.0.0.1/fanlaile/api/health -H 'Host: guozilaile.cn'; echo
echo "--- 原项目健康 ---"; curl -s http://127.0.0.1/api/health; echo
echo "--- nginx 片段 ---"; ls -la /opt/fanlaile/nginx/ 2>/dev/null || true
'''


def connect(host, user, password=None, key=None):
    client = paramiko.SSHClient()
    client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    kwargs = {"username": user, "timeout": 20, "banner_timeout": 30}
    if key:
        kwargs["key_filename"] = os.path.expanduser(key)
    else:
        kwargs["password"] = password
    client.connect(host, **kwargs)
    return client


def run(client, cmd, timeout=900, echo=True):
    chan = client.get_transport().open_session()
    chan.exec_command(cmd)
    deadline = time.time() + timeout
    while True:
        while chan.recv_ready():
            data = chan.recv(8192)
            if not data:
                break
            if echo:
                sys.stdout.write(data.decode("utf-8", "replace"))
                sys.stdout.flush()
        while chan.recv_stderr_ready():
            data = chan.recv_stderr(8192)
            if echo and data:
                sys.stdout.write(data.decode("utf-8", "replace"))
                sys.stdout.flush()
        if chan.exit_status_ready() and not chan.recv_ready():
            break
        if time.time() > deadline:
            print("\n[!] 超时")
            break
        time.sleep(0.2)
    return chan.recv_exit_status()


def make_tarball():
    path = Path(tempfile.gettempdir()) / "fanlaile_deploy.tar.gz"

    def flt(ti):
        name = os.path.basename(ti.name)
        rel = ti.name.replace("\\", "/").lstrip("./")
        if rel.startswith("frontend/node_modules"):
            return None
        if name in EXCLUDE_NAMES or name.endswith((".pyc", ".pyo")):
            return None
        return ti

    with tarfile.open(path, "w:gz") as tar:
        tar.add(SRC, arcname=".", filter=flt)
    print(f"打包完成 {path.name}（{path.stat().st_size / 1024:.0f} KB）")
    return path


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--host", default="47.102.132.175")
    ap.add_argument("--user", default="root")
    ap.add_argument("--password", default=os.environ.get("FRUITS_SSH_PASSWORD"))
    ap.add_argument("--key")
    ap.add_argument("--check", action="store_true")
    args = ap.parse_args()

    if not args.key and not args.password:
        raise SystemExit("请用 --key 或 --password 提供登录凭据")

    print(f"连接 {args.user}@{args.host} …")
    client = connect(args.host, args.user, args.password, args.key)
    print("登录成功 ✓")

    if args.check:
        run(client, CHECK_CMD)
        client.close()
        return 0

    tar = make_tarball()
    print("\n上传并解压到 /opt/fanlaile …")
    sftp = client.open_sftp()
    sftp.put(str(tar), "/tmp/fanlaile_deploy.tar.gz")
    sftp.close()
    if run(client, "mkdir -p /opt/fanlaile && tar -xzf /tmp/fanlaile_deploy.tar.gz -C /opt/fanlaile"):
        raise SystemExit("解压失败")

    encoded = base64.b64encode(REMOTE_SH.encode("utf-8")).decode()
    cmd = f"echo {encoded} | base64 -d > /tmp/deploy_fanlaile.sh && bash /tmp/deploy_fanlaile.sh 2>&1"
    code = run(client, cmd, timeout=1800)
    if code:
        print(f"[!] 部署脚本退出码 {code}")
    client.close()
    print(
        "\n完成。四端入口："
        "\n  用户端   https://guozilaile.cn/fanlaile-user/"
        "\n  商户端   https://guozilaile.cn/fanlaile-merchant/"
        "\n  外卖员端 https://guozilaile.cn/fanlaile-rider/"
        "\n  管理员端 https://guozilaile.cn/fanlaile-admin/"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
