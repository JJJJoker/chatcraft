# 音视频通话部署

ChatCraft 的通话分两层：

| 层 | 由谁负责 | 跑在哪 |
|---|---|---|
| 信令与鉴权 | **Chatto**：谁在通话、能不能进、参与者投影、下发媒体票据与 E2EE 密钥 | 跟 Chatto 一起（本项目在本机） |
| 媒体传输 | **LiveKit SFU**（WebRTC）：实际的音视频转发 | **必须公网可达** |

## 为什么 LiveKit 必须在公网

媒体流走 **UDP**，SSH 反向隧道只转发 TCP。所以 LiveKit 不能像网关那样藏在本机靠隧道暴露——它得直接跑在有公网 IP 的机器上。

但 Chatto 要用 API key/secret 向 LiveKit **签发票据**，而 Chatto 在本机。解法是只把「信令 HTTP」这一条引回本机：

```
浏览器 ──wss──> nginx(公网) ──> LiveKit 7880        # 信令
浏览器 ──UDP──> 公网IP:50000-50200                  # 媒体，直连
Chatto(本机) ──> 本机17890 ──ssh -L──> 服务器7880   # 签票据
```

**三条路径各走各的，别混。** 尤其别试图让媒体走隧道。

## 一、装 LiveKit

```bash
# macOS / Linux 有包就直接装
brew install livekit

# 国内网络拉不动 bottle 时从源码构建（Go 1.22+）
curl -L -o src.zip https://goproxy.cn/github.com/livekit/livekit/@v/v1.14.1.zip
unzip -q src.zip -d src
cd 'src/github.com/livekit/livekit@v1.14.1'
GOPROXY=https://goproxy.cn,direct GOSUMDB=off go build -o ~/livekit-server ./cmd/server
```

两个坑：

- **`go install github.com/livekit/livekit/cmd/server@版本` 不行**——它的 go.mod 带 replace 指令，必须拿源码本地构建。
- **架构要对**。服务器多是 x86_64，本机 Mac 是 arm64。交叉编译：

```bash
GOOS=linux GOARCH=amd64 CGO_ENABLED=0 \
GOPROXY=https://goproxy.cn,direct GOSUMDB=off \
go build -o livekit-server-linux-amd64 ./cmd/server
```

## 二、配置 LiveKit（公网服务器上）

`config.yaml`：

```yaml
port: 7880
bind_addresses:
  - 127.0.0.1          # 只监听本机，由 nginx 反代出去
rtc:
  tcp_port: 7881
  port_range_start: 50000
  port_range_end: 50200
  use_external_ip: false
  node_ip: 你的公网IP    # 关键：告诉客户端用这个地址连媒体
keys:
  ccprodXXXXXXXX: 你的密钥串   # api_key: api_secret
logging:
  level: info
turn:
  enabled: false       # 跨 NAT 复杂时建议开
```

`node_ip` 必须是**公网 IP**。写内网地址的话客户端能接通但没声音没画面。

用 systemd 常驻：

```ini
[Unit]
Description=LiveKit SFU for ChatCraft
After=network-online.target

[Service]
Type=simple
ExecStart=/root/livekit/bin/livekit-server --config /root/livekit/config.yaml
Restart=always
RestartSec=5
LimitNOFILE=65535

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl enable --now livekit
curl http://127.0.0.1:7880/     # 应返回 OK
```

## 三、nginx 反代 wss

```nginx
location /livekit/ {
    proxy_pass http://127.0.0.1:7880/;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 3600s;   # 通话是长连接
    proxy_send_timeout 3600s;
    proxy_buffering off;
}
```

**https 页面里 `ws://` 会被浏览器按混合内容拦掉**，所以公网必须 wss。

即使 server 块开了 `http2`，WebSocket 也会自动降到 HTTP/1.1，不用改。验证：

```bash
curl --http1.1 -D - -o /dev/null \
  -H "Connection: Upgrade" -H "Upgrade: websocket" \
  -H "Sec-WebSocket-Version: 13" -H "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==" \
  "https://你的域名/livekit/rtc?access_token=x"
# 期望 401（token 无效），说明反代通了
```

## 四、放行媒体端口

**这一步最容易漏。** 信令通了不代表能通话。

| 端口 | 协议 | 用途 |
|---|---|---|
| 7881 | TCP | ICE over TCP 回退 |
| 50000-50200 | UDP | 媒体流主通道 |

要在**云厂商安全组**和服务器防火墙**两处**都放行。只改 iptables 不够。

验证：通话时看服务器有没有 UDP 流量

```bash
sudo ss -unp | grep livekit
sudo journalctl -u livekit --since '3 min ago' | grep -c participant
```

## 五、让 Chatto 接上

Chatto 与 LiveKit 不同机时，先建**正向**隧道把信令引回本机：

```bash
ssh -N -L 127.0.0.1:17890:127.0.0.1:7880 root@你的服务器
```

> **起隧道前先查端口占用**：`lsof -nP -iTCP:端口 -sTCP:LISTEN`。
> 本项目踩过坑——7890 被 ClashX 占着，`curl` 返回 200 让人误以为隧道通了，其实那是代理回的。
> 也要先确认是否已有隧道在做同一件事，别重复创建。

`chatto.toml`：

```toml
[livekit]
enabled = true
url = 'ws://127.0.0.1:17890'   # 指向隧道；同机则直接 ws://127.0.0.1:7880
api_key = 'ccprodXXXXXXXX'
api_secret = '你的密钥串'
server_id = 'chatcraft-prod'   # 多个 Chatto 共用一个 LiveKit 集群时必须唯一
```

重启 Chatto。**启动要等投影恢复**，消息多时可能几十秒，别过早判定失败。

验证签发（注意要先 JoinCall，否则报 `no active voice call`）：

```bash
curl -X POST .../VoiceCallService/JoinCall -d '{"roomId":"房间id"}' -H "Authorization: Bearer $TOKEN"
curl -X POST .../VoiceCallService/CreateCallToken -d '{"roomId":"房间id"}' -H "Authorization: Bearer $TOKEN"
```

应返回 `{token, callId, e2eeKey}`。解开 JWT 看 `iss` 是否是你配的 api_key——**这能确认票据真的由目标 LiveKit 签发**，而不是本机那个。

常见错误：

| 返回 | 原因 |
|---|---|
| `voice calls are not configured` | `[livekit]` 段没生效 |
| `no active voice call for room` | 没先 JoinCall |

## 六、告诉前端媒体地址

前端**不硬编码**，从 `/chatcraft-api/config` 读。网关按环境变量下发：

```bash
# ~/Servers/chatcraft/livekit/public-url.env
CHATCRAFT_LIVEKIT_PUBLIC_URL=wss://你的域名/livekit
```

`run-gateway.sh` 会加载它。nginx 要转发这个端点：

```nginx
location = /chatcraft-api/config {
    proxy_pass http://127.0.0.1:13700;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

验证：`curl https://你的域名/chatcraft-api/config` 应返回 `{"livekitUrl":"wss://...","callsEnabled":true}`。

## 通话端到端加密

Chatto 在 `CreateCallToken` 里一并下发 `e2eeKey`，客户端用它加密媒体帧后才上行，**SFU 只转密文**。

浏览器不支持 insertable streams 时会降级为不加密，此时 `state.encrypted === false`，界面显示「未加密」标签——不假装安全。

## 当前线上状态

**已配好并验证**：`https://yuntan.tth-test.top/chatcraft/app/` 下可以直接通话。

- LiveKit 1.14.1 跑在公网服务器，systemd 常驻
- wss 反代 `/livekit/`，媒体端口已放行
- 端到端加密开启（`encrypted=true`）
- 32 项端到端断言在公网 https 下全过，含双向音视频轨确实建立

## 剩余限制

- **没配 TURN**。对称 NAT 或严格企业防火墙下可能连不通，需要开 `turn.enabled` 并配 3478/5349。
- **通话不落盘、不录制**。想做录音要自己写插件，且必须明确告知参与者。
- **依赖维护者本机**。Chatto 与隧道都在本机，本机关机则整个服务不可用——这不是高可用部署。
- **单机 LiveKit**。多人大会话需要多节点 + Redis，当前是单节点路由。