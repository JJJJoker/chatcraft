#!/bin/bash
# ChatCraft 部署：构建前端 → 推到服务器 → 更新远端 nginx（如需）。
#
# 密钥与 bit-workshop 共用：
#   GitHub  ~/.ssh/id_ed25519   （推送代码）
#   服务器  ~/.ssh/id_server    （部署，别名 yuntan-server 见 ~/.ssh/config）
#
# 用法：
#   ./deploy/publish.sh              构建 + 部署前端
#   ./deploy/publish.sh --nginx      同时更新远端 nginx 片段并 reload
#   ./deploy/publish.sh --restart    额外重启本机网关（改了 gateway/register/market 时用）
#
# 注意：本机网关与 Chatto 由 launchd 常驻，前端更新不需要重启它们。

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
KEY="${CC_KEY:-$HOME/.ssh/id_server}"
HOST="${CC_HOST:-yuntan-server}"
REMOTE_INC="${CC_REMOTE_INC:-/etc/nginx/inc}"

SSH=(ssh -i "$KEY" -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=15 "$HOST")
SCP=(scp -i "$KEY" -o IdentitiesOnly=yes -o BatchMode=yes)

WITH_NGINX=0
RESTART=0
for arg in "$@"; do
  case "$arg" in
    --nginx) WITH_NGINX=1 ;;
    --restart) RESTART=1 ;;
    *) echo "未知参数：$arg" >&2; exit 2 ;;
  esac
done

echo "==> 构建前端（base=/chatcraft/app/）"
cd "$ROOT/app"
npx vite build --base=/chatcraft/app/

if [ "$RESTART" = 1 ]; then
  echo "==> 重启本机网关"
  launchctl kickstart -k "gui/$(id -u)/com.tth.chatcraft-gateway"
  sleep 4
fi

if [ "$WITH_NGINX" = 1 ]; then
  echo "==> 更新远端 nginx 片段"
  "${SCP[@]}" "$ROOT/deploy/nginx-chatcraft-path.conf" "$HOST:$REMOTE_INC/chatcraft-path.conf"
  "${SSH[@]}" 'nginx -t && systemctl reload nginx'
fi

echo "==> 校验线上"
for path in chatcraft/ chatcraft/style.css chatcraft/app/ market/index.json chatcraft/app/sw.js chatcraft/app/manifest.webmanifest; do
  code=$(curl -s -m 15 -o /dev/null -w '%{http_code}' "https://yuntan.tth-test.top/$path")
  printf '    %-32s %s\n' "$path" "$code"
  [ "$code" = 200 ] || { echo "线上校验失败：$path" >&2; exit 1; }
done

echo "==> 完成 https://yuntan.tth-test.top/chatcraft/"
