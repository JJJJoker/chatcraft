#!/bin/bash
# 建一个全新测试账号并加入 general，输出用户名
set -e
cd "$(dirname "$0")/../../.server"
NAME="t$(date +%s)$RANDOM"
printf '%s' 'ChatCraft!2026#dev' | ./chatto operator user create --login "$NAME" --display-name "$NAME" --password-stdin --json >/tmp/new-tester.json
ID=$(python3 -c "import json;print(json.load(open('/tmp/new-tester.json'))['member']['user']['id'])")
./chatto operator room member add --room-id RVJRKi35BMosHiP --user-id "$ID" >/dev/null
echo "$NAME"
