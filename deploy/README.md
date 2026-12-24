# ChatCraft 部署：本机服务 + 反向隧道 + 远程 nginx

**现状：已上线** <https://yuntan.tth-test.top/chatcraft/>

大部分服务跑在本机，远程服务器做公网入口。**例外是 LiveKit**——媒体走 UDP，隧道只转 TCP，所以它必须直接跑在公网机器上。

```
浏览器 https://yuntan.tth-test.top/chatcraft/
   ↓
远程 nginx（116.62.47.225）
   ├─ /chatcraft/                     → 127.0.0.1:13700
   ├─ /chatcraft-api/config           → 127.0.0.1:13700（下发媒体地址）
   ├─ /livekit/                       → 本机 LiveKit 7880（wss 信令，不经隧道）
   └─ /api/ /auth/ /oauth/
      /.well-known/chatto /assets/files/  → 127.0.0.1:13700
   ↓ SSH 反向隧道（com.tth.servers-tunnel）
本机 gateway.mjs :13700
   ├─ /chatcraft/*  → app/dist 静态文件（SPA 回退）
   └─ API 前缀      → 本机 Chatto 127.0.0.1:4000（含 WebSocket 裸 TCP 转发）
   └─ /market/*     → 插件市场（官方只读 + 社区可写，见 ../market/README.md）

音视频另有两条独立路径（见 LIVEKIT.md）：
浏览器 ──UDP──> 116.62.47.225:50000-50200        媒体直连，不过隧道
本机 Chatto ──> 本机 17890 ──ssh -L──> 服务器 7880  签票据
```

## 为什么 API 也在根路径

`@chatto/client` 用绝对路径（`/api/connect`、`/auth/login`、`/api/realtime`），且密码登录要求服务器地址不带路径。所以 Chatto 不能挂在 `/chatcraft` 子路径下。做法是：公网只暴露 `/chatcraft` 这一个页面前缀，客户端硬编码的那几个 API 前缀同样经隧道回到本机网关，由网关转给本机 Chatto。**Chatto 本身不直接对外**。

## 密钥与一键部署

两把密钥，与 bit-workshop 共用：

| 用途 | 密钥 | 说明 |
|---|---|---|
| GitHub 推送 | `~/.ssh/id_ed25519` | `~/.ssh/config` 里 `Host github.com` 已绑定 |
| 服务器部署 | `~/.ssh/id_server` | 别名 `yuntan-server`（116.62.47.225） |

仓库本地也显式指定了推送密钥，不依赖全局默认：

```bash
git config core.sshCommand 'ssh -i ~/.ssh/id_ed25519 -o IdentitiesOnly=yes'
```

部署：

```bash
./deploy/publish.sh              # 构建 + 校验线上
./deploy/publish.sh --nginx      # 同时更新远端 nginx 片段并 reload
./deploy/publish.sh --restart    # 改了 gateway/register/market 时额外重启本机网关
```

前端更新**不需要**重启网关或 Chatto——网关直读 `app/dist`。只有改了 `gateway.mjs` / `register.mjs` / `market/server.mjs` 才要 `--restart`。

脚本结尾会校验四个线上路径（页面、市场索引、Service Worker、manifest），任一非 200 就报错退出。

## 路径布局

| 路径 | 内容 | 由谁提供 |
|---|---|---|
| `/chatcraft/` | **官方网站**（介绍、架构动图、试用入口） | `site/` 静态文件 |
| `/chatcraft/app/` | **Web 应用** | `app/dist`（SPA 回退） |
| `/market/` | 官方插件市场索引与包 | `market/server.mjs` |
| `/chatcraft-api/register` | 注册入口 | `deploy/register.mjs` |
| `/chatcraft-api/room-permission` | 群权限代理（校验成员身份后设房间级权限） | `deploy/room-permission.mjs` |
| `/api/` `/auth/` `/assets/` 等 | Chatto API 与资源 | 转发到本机 Chatto |

应用曾直接挂在 `/chatcraft/` 下。迁移后旧资源路径（`sw.js`、`manifest.webmanifest`、`icons/`、`assets/index-*`）会 301 到 `/chatcraft/app/…`，已安装的 PWA 与旧链接不会失效。

构建应用时 base 必须是 `/chatcraft/app/`（`publish.sh` 已处理）。

## 音视频服务

LiveKit 跑在**公网服务器**上（systemd `livekit.service`），不在本机。完整步骤见 [LIVEKIT.md](LIVEKIT.md)。

| 端口 | 位置 | 协议 | 用途 |
|---|---|---|---|
| 7880 | 服务器本机 | TCP | LiveKit 信令，由 nginx `/livekit/` 反代成 wss |
| 7881 | 服务器公网 | TCP | ICE over TCP 回退 |
| 50000-50200 | 服务器公网 | **UDP** | 媒体流主通道 |
| 17890 | 本机 | TCP | 正向隧道 → 服务器 7880，供 Chatto 签票据 |

**媒体端口要在云安全组与服务器防火墙两处放行。** 只改 iptables 不够，信令通了不代表能通话。

### 起隧道前先查占用

```bash
lsof -nP -iTCP:端口 -sTCP:LISTEN
```

本项目踩过两次坑：7890 被 ClashX 占着，`curl` 返回 200 让人误判隧道通了（那是代理回的）；换端口时又发现已有一条隧道在做同一件事。**判断隧道真通要看目标服务的特征响应**——LiveKit 根路径回 `OK`、`/rtc/validate` 回 401，不能只看状态码。

## 构建 base 的坑

应用有两种 base：
- **部署版** `/chatcraft/app/` —— 线上用
- **客户端版** 根 base —— `tauri build` 前用

两者都写进同一个 `app/dist`，**后跑的覆盖前面的**。跑完 `tauri build` 忘了补跑部署版，线上就会资源 404、页面白屏。

`publish.sh` 现在会校验 `dist/index.html` 的资源前缀，不是 `/chatcraft/app/assets/` 就报错退出。所以**发布一律走 `./deploy/publish.sh`**，别手动 rsync dist。

## 群权限代理

群主改自己群的可见性需要 `room.manage`，而普通用户没有这个权限。**绝不能给 everyone 授分组级 `room.manage`**——那会让任何用户改掉整个分组的权限。

所以由网关代为执行。配置管理凭据：

```bash
# ~/Servers/chatcraft/admin-credentials.env（权限 600，不进仓库）
CHATCRAFT_ADMIN_LOGIN=alice
CHATCRAFT_ADMIN_PASSWORD='...'
```

放 `~/Servers` 而不是 Desktop：macOS 隐私保护会让 launchd 读不到 Desktop 下的文件。`run-gateway.sh` 会 source 它。

代理的安全约束（都在服务端强制）：

- 用调用者自己的 token 核实他是该房间**成员**，非成员一律 403
- 作用域写死 `ROOM`，客户端传什么都不认
- 权限白名单：`room.list` / `room.join` / `room.manage` / `room.invite` / `room.remove-member`
- 管理凭据只在本进程内，绝不返回给客户端

nginx 需要 `location = /chatcraft-api/room-permission`（见 `nginx-chatcraft-path.conf`）。

## 注册入口

`POST /chatcraft-api/register`（`deploy/register.mjs`）：用本机 operator API 建号，绕开 Chatto 的邮箱唯一约束，**同一邮箱可注册多个账号**。参数 `{ login, password, displayName?, email? }`，成功后客户端走正常密码登录。

- operator socket 只在网关进程内用，不对外暴露。
- 校验用户名格式与密码长度；按真实客户端 IP（12 次/小时）与全局（60 次/小时）限速。
- 不代理任何管理操作。
- 新用户自动加入 `CHATCRAFT_DEFAULT_ROOMS`（默认 general）。

## 组成

| 位置 | 内容 |
|---|---|
| 本机 `deploy/gateway.mjs` | 网关：静态前端 + API 反代 + WebSocket 转发，监听 13700 |
| 本机 `~/Servers/chatcraft/run-chatto.sh` | 启动 Chatto（launchd `com.tth.chatto`） |
| 本机 `~/Servers/chatcraft/run-gateway.sh` | 启动网关（launchd `com.tth.chatcraft-gateway`） |
| 本机 `~/Servers/tunnel.sh` | 反向隧道端口表，已加 `13700`（launchd `com.tth.servers-tunnel`） |
| 远程 `/etc/nginx/conf.d/chatcraft-map.conf` | WebSocket 升级映射（http 层） |
| 远程 `/etc/nginx/inc/chatcraft-path.conf` | location 片段，被 `chatjudge.conf` 的 server 块 include |

启动脚本放在 `~/Servers/chatcraft/` 而不是项目目录：launchd 执行 Desktop 下的脚本会被 macOS 隐私保护拒绝（`Operation not permitted`）。

## 更新前端

```sh
cd ../app
npx vite build --base=/chatcraft/     # 产物直接写到 app/dist，网关立即生效
```

不用重启网关，也不用碰远程。

## 运维

```sh
# 状态
launchctl list | grep -E 'chatto|chatcraft-gateway|servers-tunnel'
curl -s https://yuntan.tth-test.top/.well-known/chatto

# 重启
launchctl kickstart -k gui/$(id -u)/com.tth.chatto
launchctl kickstart -k gui/$(id -u)/com.tth.chatcraft-gateway
launchctl kickstart -k gui/$(id -u)/com.tth.servers-tunnel

# 日志
tail -f ../.server/chatto.err.log
tail -f gateway.err.log
ssh -i ~/.ssh/id_server root@116.62.47.225 'tail -f /var/log/nginx/error.log'
```

## 从零重建

1. 本机：`cd ../.server && ./chatto run -c chatto.toml`（或用上面的 launchd）。
2. 本机：`node deploy/gateway.mjs 13700`。
3. 隧道：把 `13700` 加进 `~/Servers/tunnel.sh` 的 `PORTS`，重启 `com.tth.servers-tunnel`。
4. 远程：上传 `nginx-chatcraft-map.conf` 到 `/etc/nginx/conf.d/`，`nginx-chatcraft-path.conf` 到 `/etc/nginx/inc/`，在主站 server 块里 `include /etc/nginx/inc/chatcraft-path.conf;`，然后 `nginx -t && systemctl reload nginx`。

## 注意

- **依赖本机在线**：本机关机或隧道断开，公网就不可用。这是「服务在本地」的必然代价。
- **开放注册**：默认任何人可注册。要收紧，改 `.server/chatto.toml` 的 `auth.direct_registration = false`，或设 `max_verified_accounts` 上限。
- **建群权限**：Chatto 默认只有管理员能建频道房间。人人可建群需要跑一次 `.server/grant-permissions.sh`。
- **备份**：`.server/data` 与 `.server/chatto.toml` 一起备份；toml 里的加密密钥丢了数据就解不开。
- 远程还有一份 `install-server.sh` + `chatto.service` + `nginx-chatcraft.conf`，那是「把 Chatto 装在远程服务器上」的方案，当前没有采用，留作备选。
