#!/usr/bin/env bash
# 在服务器上安装 Chatto（ChatCraft 的聊天服务）。需要 root。
#
# 用法：
#   SMTP_PASSWORD='<QQ 邮箱授权码>' sudo -E ./install-server.sh
#
# 可选环境变量：
#   DOMAIN        默认 yuntan.tth-test.top
#   OWNER_EMAIL   默认 136327424@qq.com（用这个邮箱注册即成为服务器 owner）
#   SMTP_HOST     默认 smtp.qq.com
#   SMTP_PORT     默认 465
#   SMTP_TLS      默认 implicit
#   SMTP_USER     默认 136327424@qq.com
set -euo pipefail

DOMAIN="${DOMAIN:-yuntan.tth-test.top}"
OWNER_EMAIL="${OWNER_EMAIL:-136327424@qq.com}"
SMTP_HOST="${SMTP_HOST:-smtp.qq.com}"
SMTP_PORT="${SMTP_PORT:-465}"
SMTP_TLS="${SMTP_TLS:-implicit}"
SMTP_USER="${SMTP_USER:-136327424@qq.com}"
VERSION="0.6.1"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [ "$(id -u)" -ne 0 ]; then
  echo "请用 root 运行：sudo -E ./install-server.sh" >&2
  exit 1
fi
if [ -z "${SMTP_PASSWORD:-}" ]; then
  echo "需要 SMTP 授权码：SMTP_PASSWORD='...' sudo -E ./install-server.sh" >&2
  exit 1
fi

case "$(uname -m)" in
  x86_64) ASSET=chatto_Linux_x86_64.tar.gz ;;
  aarch64 | arm64) ASSET=chatto_Linux_arm64.tar.gz ;;
  *) echo "不支持的架构：$(uname -m)" >&2; exit 1 ;;
esac

echo "== 1/5 二进制"
install -d /opt/chatto
if [ ! -x /opt/chatto/chatto ]; then
  curl -fL --retry 3 -o /tmp/chatto.tar.gz \
    "https://github.com/chattocorp/chatto/releases/download/v${VERSION}/${ASSET}"
  tar xzf /tmp/chatto.tar.gz -C /tmp
  install -m 0755 /tmp/chatto /opt/chatto/chatto
fi
/opt/chatto/chatto version

echo "== 2/5 用户与目录"
id -u chatto >/dev/null 2>&1 || useradd -r -s /usr/sbin/nologin -d /var/lib/chatto chatto
install -d -o chatto -g chatto /var/lib/chatto
install -d /etc/chatto

echo "== 3/5 配置"
if [ ! -f /etc/chatto/chatto.toml ]; then
  (cd /etc/chatto && /opt/chatto/chatto init -c /etc/chatto/chatto.toml)
fi
SMTP_PASSWORD="$SMTP_PASSWORD" DOMAIN="$DOMAIN" OWNER_EMAIL="$OWNER_EMAIL" \
SMTP_HOST="$SMTP_HOST" SMTP_PORT="$SMTP_PORT" SMTP_TLS="$SMTP_TLS" SMTP_USER="$SMTP_USER" \
python3 - <<'PY'
import os
import pathlib
import re

path = pathlib.Path('/etc/chatto/chatto.toml')
text = path.read_text(encoding='utf-8')
env = os.environ


def replace(pattern, repl, flags=re.M):
    global text
    new, count = re.subn(pattern, lambda _m: repl, text, count=1, flags=flags)
    if count != 1:
        raise SystemExit(f'配置项没有匹配到，模板可能变了：{pattern}')
    text = new


def in_section(name, edits):
    """只在该段内替换，避免同名键互相干扰。"""
    global text
    head = re.search(rf'^\[{re.escape(name)}\]\n', text, re.M)
    if not head:
        raise SystemExit(f'配置里没有 [{name}] 段')
    start = head.end()
    nxt = re.search(r'^\[', text[start:], re.M)
    end = start + nxt.start() if nxt else len(text)
    body = text[start:end]
    for pattern, repl in edits:
        new_body, count = re.subn(pattern, lambda _m: repl, body, count=1, flags=re.M)
        if count != 1:
            raise SystemExit(f'[{name}] 段里没有匹配到：{pattern}')
        body = new_body
    text = text[:start] + body + text[end:]


# 公网地址、只监听本机、信任本机 nginx 转发
in_section('webserver', [
    (r"^url = 'http://localhost:4000'$", f"url = 'https://{env['DOMAIN']}'"),
    (r"^# bind_address = ''$", "bind_address = '127.0.0.1'"),
    (r"^# trusted_proxies = \[\]$", "trusted_proxies = ['127.0.0.1/32']"),
])

# 本机运维命令（建号、重置密码）
replace(
    r"^# \[operator_api\]\n# Enable the local operator API Unix socket\. Default: false\.\n"
    r"# enabled = false\n(?:# Unix socket path[^\n]*\n)?# socket_path = ''$",
    "[operator_api]\nenabled = true",
)

# 部署者邮箱注册后即 owner
in_section('owners', [
    (r"^emails = \[\]$", f"emails = ['{env['OWNER_EMAIL']}']"),
])

# 邮件：真实投递
in_section('smtp', [
    (r"^enabled = false$", 'enabled = true'),
    (r"^host = ''$", f"host = '{env['SMTP_HOST']}'"),
    (r"^port = 587$", f"port = {env['SMTP_PORT']}"),
    (r"^tls = 'mandatory'$", f"tls = '{env['SMTP_TLS']}'"),
    (r"^username = ''$", f"username = '{env['SMTP_USER']}'"),
    (r"^password = ''$", f"password = '{env['SMTP_PASSWORD']}'"),
    (r"^from = ''$", f"from = '{env['SMTP_USER']}'"),
])

path.write_text(text, encoding='utf-8')
os.chmod(path, 0o600)
print('chatto.toml 已按部署参数改好')
PY
chown chatto:chatto /etc/chatto/chatto.toml

echo "== 4/5 systemd"
install -m 0644 "$HERE/chatto.service" /etc/systemd/system/chatto.service
systemctl daemon-reload
systemctl enable --now chatto

echo "== 5/5 检查"
sleep 4
systemctl --no-pager --lines=15 status chatto || true
curl -fsS "http://127.0.0.1:4000/.well-known/chatto" && echo
echo "完成。nginx 配置见 nginx-chatcraft.conf，前端产物见 web-chatcraft.tar.gz。"
