#!/bin/bash
# 只删除自动化测试创建的账号（有固定前缀），绝不碰真实用户。
# 测试账号命名：t<时间戳><随机>（new-tester.sh）、same*、mailtest*、multi*、noemail、tester*、dave*、carol
cd "$(dirname "$0")/../../.server"
./chatto operator user list --limit 300 --json 2>/dev/null | python3 -c "
import json,sys,re
TEST = re.compile(r'^(t\d{10,}|same\d+[ab]?|mailtest\d+|multi\d+|noemail|tester\d+|dave\d*|carol)\$')
for u in json.load(sys.stdin).get('users',[]):
    login = u['user']['login']
    if TEST.match(login):
        print(u['user']['id'])
" | while read -r id; do
  [ -z "$id" ] && continue
  ./chatto operator user delete "$id" --yes >/dev/null 2>&1
done
echo "cleaned; remaining: $(./chatto operator user list --limit 50 --json | python3 -c "import json,sys;print([u['user']['login'] for u in json.load(sys.stdin)['users']])")"
