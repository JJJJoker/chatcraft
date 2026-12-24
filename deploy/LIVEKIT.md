# 音视频通话部署

ChatCraft 的通话分两层：

| 层 | 由谁负责 |
|---|---|
| 信令与鉴权 | **Chatto**：谁在通话、能不能进、参与者投影、下发媒体票据与 E2EE 密钥 |
| 媒体传输 | **LiveKit SFU**（WebRTC）：实际的音视频转发 |

所以要通话，除了 Chatto 还得跑一个 LiveKit 服务器。

## 一、装 LiveKit

```bash
# macOS（brew 有包，但国内网络可能拉不动 bottle）
brew install livekit

# 拉不动就从源码构建（Go 1.22+）
curl -L -o src.zip https://goproxy.cn/github.com/livekit/livekit/@v/v1.14.1.zip
unzip -q src.zip -d src
cd src/github.com/livekit/livekit@v1.14.1
GOPROXY=https://goproxy.cn,direct GOSUMDB=off go build -o ~/livekit-server ./cmd/server
```

> 注意：`go install github.com/livekit/livekit/cmd/server@版本` **不行**——它的 go.mod 带 replace 指令，必须拿源码本地构建。

## 二、配置 LiveKit

`config.yaml`：

```yaml
port: 7880
bind_addresses:
  - 127.0.0.1          # 公网部署改 0.0.0.0 并配好防火墙
rtc:
  tcp_port: 7881
  port_range_start: 50000
  port_range_end: 50100
  use_external_ip: false   # 公网部署设 true，或显式写 node_ip
  node_ip: 127.0.0.1
keys:
  devkeyXXXXXXXX: 你的密钥串   # api_key: api_secret
logging:
  level: info
turn:
  enabled: false           # 跨 NAT 复杂时建议开 TURN
```

启动：`./livekit-server --config config.yaml`

验证：`curl http://127.0.0.1:7880/` 返回 200。

## 三、让 Chatto 接上

`chatto.toml` 加一段（密钥与上面 `keys` 一致）：

```toml
[livekit]
enabled = true
url = 'ws://127.0.0.1:7880'
api_key = 'devkeyXXXXXXXX'
api_secret = '你的密钥串'
server_id = 'chatcraft-dev'    # 多个 Chatto 共用一个 LiveKit 集群时必须唯一
```

重启 Chatto。**启动要等投影恢复**，消息多时可能要几十秒，别过早判定失败。

验证签发：

```bash
curl -X POST http://localhost:4000/api/connect/chatto.api.v1.VoiceCallService/CreateCallToken \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"roomId":"房间id"}'
```

应返回 `{token, callId, e2eeKey}`。若返回 `voice calls are not configured`，说明 `[livekit]` 没生效。

## 四、告诉前端媒体地址

前端**不硬编码** LiveKit 地址，从 `/chatcraft-api/config` 读。网关按环境变量下发：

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

## 五、公网必须用 wss

**https 页面里 `ws://` 会被浏览器按混合内容拦掉。** 公网部署要给 LiveKit 配 TLS 反代：

```nginx
location /livekit/ {
    proxy_pass http://127.0.0.1:7880/;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_read_timeout 3600s;   # 通话是长连接
}
```

然后 `CHATCRAFT_LIVEKIT_PUBLIC_URL=wss://你的域名/livekit`。

媒体流走 UDP 50000-50100 与 TCP 7881，**这些端口要在防火墙放行**，否则能接通但没声音没画面。

## 通话端到端加密

Chatto 在 `CreateCallToken` 里一并下发 `e2eeKey`，客户端用它加密媒体帧后才上行，**SFU 只转密文**。

浏览器不支持 insertable streams 时会降级为不加密，此时 `state.encrypted === false`，界面显示「未加密」标签——不假装安全。

## 当前限制

- **本机开发默认 `ws://127.0.0.1:7880`**，只在 http 页面下可用。公网 https 试用需要按上面配 wss 反代，目前线上演示**未配**，所以公网页面点通话会提示「服务器没有配置公网音视频地址」。
- 没配 TURN，复杂 NAT 下可能连不通。
- 通话不落盘、不录制。想做录音要自己写插件，且必须明确告知参与者。
