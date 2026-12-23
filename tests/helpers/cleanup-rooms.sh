#!/bin/bash
# 只归档自动化测试建的群（固定前缀），绝不碰 general/announcements 与真实用户的群。
cd "$(dirname "$0")/../../.server"
AT=$(curl -s -m 10 -X POST http://localhost:4000/auth/login -H 'Content-Type: application/json' \
  -d '{"login":"alice","password":"ChatCraft!2026#dev"}' | python3 -c "import json,sys;print(json.load(sys.stdin)['token'])")
curl -s -m 10 -o /dev/null -X POST http://localhost:4000/api/connect/chatto.api.v1.ViewerService/ActivatePrivilegedRoles \
  -H "Authorization: Bearer $AT" -H 'Content-Type: application/json' -d '{"roleNames":["admin"]}'
./chatto operator room list --limit 300 --json 2>/dev/null | python3 -c "
import json,sys,re
TEST = re.compile(r'^(公开测试群|私密测试群|隐秘测试群|安全测试隐秘群|可见性实验群|权限测试群|创建者权限测试|授权诊断群|代理诊断|安全复验群|收权后建群测试|浏览器建群测试|成员验证群|旁观者建的群|可见性测试群|团建投票|产品讨论|诊断群|改名成功)')
for r in json.load(sys.stdin).get('rooms',[]):
    name = r.get('name') or ''
    if TEST.match(name) and not r.get('archived'):
        print(r['id'])
" | while read -r rid; do
  [ -z "$rid" ] && continue
  curl -s -m 10 -o /dev/null -X POST http://localhost:4000/api/connect/chatto.api.v1.RoomService/ArchiveRoom \
    -H "Authorization: Bearer $AT" -H 'Content-Type: application/json' -d "{\"roomId\":\"$rid\"}"
done
echo "rooms cleaned"
