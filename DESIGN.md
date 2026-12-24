# ChatCraft 设计方案（v0.3）

> 开源、**一切皆插件**、AI-native 的全平台即时通讯软件。
> 定位类比：ChatCraft 之于微信 ≈ DeepSeek Harness 之于 Codex —— 封闭的成品 vs. 可自省、可插拔、可被 AI 驱动的内核。

v0.2 变更：后端改为借用成熟开源实现（Chatto / Campfire）；内核从「框架 + 贡献点」改为「宿主 + 全插件化」，界面与功能不做预设边界；AI 助手改为 BYOK（用户自带 API key）；去掉微信/QQ 桥接。

v0.3 决策已定：① 后端用 Chatto 官方 server，**不自研服务端**；② 协议做成可扩展的——定义 ChatCraft 自己的可扩展事件协议（CEP），用信封编码承载在 Chatto 消息体上，将来换服务端协议不变；③ 插件可自选 iframe 沙箱或 inline shadow DOM 渲染；④ 本地模型（Ollama / llama.cpp 等）与云端模型同等对待。

v0.3 补充（用户确认）：插件是私人化定制，**全部在客户端实现**；客户端与服务端、客户端与客户端之间的通信与消息同步都走可扩展协议；**同一消息在不同客户端由本地插件呈现不同形态**（语义与表现分离）。

调研日期 2026-12-22。【事实】来自公开资料（附链接），【推断】是设计判断，【待测】需要 PoC 验证。

---

## 1. 设计原则

1. **内核只提供机制，不提供形态。** 内核是宿主：插件生命周期、事件总线、RPC 网关、沙箱、存储、能力授权、automation 注册表。会话列表、气泡、输入框、设置、甚至「聊天」这个概念本身，都由插件提供，官方只出一套默认插件组合。
2. **一切皆可覆盖、包装、接管、挂钩。** 任何默认插件导出的服务和任何 UI 区域都能被第三方插件替换或拦截，没有白名单式的「只允许改这里」。
3. **UI 即 API。** 每个部件挂载时注册 `{id, role, label, state, actions, mutating, scope}`。AI 看到的语义树和用户看到的界面出自同一份声明；插件接管 UI 后必须自己重新注册，否则 AI 看不见那部分。
4. **不设限 ≠ 不设防。** 功能与界面不设限，安全靠三件事兜底：沙箱隔离、能力授权（用户决定插件能做什么）、审计与一键恢复。
5. **AI 助手是本地能力，密钥归用户。** BYOK，消息内容只在本地组装并直接发往用户指定的模型端点，ChatCraft 服务端不中转。

---

## 2. 总体架构

```
┌─────────────────────────────────────────────────────────────────┐
│  壳 Shell    Tauri 2（桌面 / iOS / Android） │ 浏览器（内核→WASM）│
├─────────────────────────────────────────────────────────────────┤
│  插件 UI     sandboxed iframe（默认） │ shadow DOM 宿主内渲染（可选）│
│  automation 注册表：部件 → {id, role, state, actions}            │
├─────────────────────────────────────────────────────────────────┤
│  官方默认插件（全部可覆盖 / 包装 / 禁用）                        │
│   ui.shell  ui.room-list  ui.message-list  ui.composer  ui.settings │
│   core.rooms  core.messages  core.members  core.attachments      │
│   core.search  core.notifications  core.presence  ai.assistant   │
├─────────────────────────────────────────────────────────────────┤
│  内核 Kernel（只提供机制）                                       │
│   插件宿主：发现 / 依赖解析 / 生命周期 / 热重载 / 覆盖顺序        │
│   事件总线：append-only，可订阅 / 拦截 / 否决                    │
│   RPC 网关：schema 校验 → 能力校验 → 审计 → 限流 → 执行           │
│   沙箱：Worker（逻辑） + iframe（UI）                            │
│   存储：KV / SQL / 文件 / 全文索引                               │
│   能力授权 + 审计日志 + kill switch + 恢复模式                   │
├─────────────────────────────────────────────────────────────────┤
│  传输层 Transport Provider（插件）                               │
│   transport.chatto（默认） │ transport.campfire（兼容层）│ local  │
└─────────────────────────────────────────────────────────────────┘
```

内核要小到可以完整读完。默认插件组合要能一键禁用退回「恢复模式」（只有最小 UI 用来禁用其他插件）。

---

## 3. 后端与传输：借用什么

### 3.1 Chatto（chattocorp/chatto）—— 推荐作为起步后端

【事实】
- Go 服务端 + 内嵌 NATS JetStream（唯一存储，无 SQL），事件溯源：事实追加进 `EVT` 流，状态由内存投影算出（≈600 B/消息）。SvelteKit 前端打进单可执行文件（约 70 MB）。一个 server = 一个社区，不联邦。
- **protobuf-first**：`POST /api/connect/<包.服务>/<方法>`（ConnectRPC，JSON 或二进制）。服务包：`chatto.discovery.v1`、`auth.v1`、`api.v1`、`admin.v1`、`realtime.v1`。api.v1 含 MessageService、ThreadService、RoomService、RoomDirectoryService、UserService、ViewerService、NotificationService、MessageSearchService、AssetUploadService、BotService、VoiceCallService。
- 实时：`GET /api/realtime` 单 WebSocket 二进制帧。客户端只发一次 `RealtimeSubscribe{protocol_version, bearer_token, resume_cursor, initial_state}`；服务端帧 `snapshot | event | caught_up | heartbeat | close`；cursor 有效期 15 分钟，失效回退快照。事件是显式白名单 union（约 60 种）。
- **@chatto/client**：TS/ESM，**Apache-2.0**，v0.6.0。`createClient/connect`、`server.run(ctx)`、`consumeEvents`、`createApi`、响应式 store。第三方客户端走 OAuth code + S256 PKCE + CIMD，access 15 分钟 + 轮换 refresh。
- **消息模型封闭**：`Message` 只有 body / attachments / link_preview / reactions / thread，**没有可扩展类型或插件 payload 字段**。
- **不是端到端加密**：per-user DEK + KEK 包裹（XChaCha20-Poly1305），服务端解密后发给有权限的读者；删号销毁 KEK（crypto-shredding）。附件、文件名、作者、时间戳、反应不加密。
- bots：可见账号，走同一 API/realtime；权限 allowlist，不继承 everyone，不超过 owner 同 scope 权限；`message.read` 读全部、`message.read-interactions` 只读被 @/DM/自己开的线程。另有可选 `/mcp` 端点（5 个 scope）。
- 许可：服务端/CLI **AGPL-3.0-or-later**；客户端 SDK、前端、proto 与生成类型为 Apache-2.0；NOTICE 禁止用作 fork 品牌。
- 成熟度：pre-1.0（v0.6.1，2026-12-01），API 明确 experimental，minor 版本可改 RPC 与 realtime 协议。

### 3.2 Campfire（basecamp/once-campfire）—— 借模型，不借运行时

【事实】
- Rails 8.2.0.alpha（Gemfile 直接指向 rails main）+ Hotwire + ActionCable(Redis) + SQLite FTS5 + ActiveStorage + ActionText + Web Push + Resque。**MIT**。
- 领域模型很值得抄：`Room` STI 三型（Open/Closed/Direct）；`Membership.involvement`（invisible / nothing / mentions / everything）决定通知粒度、`unread_at`、在线计数；`Boost` 表情回应；`client_message_id` 幂等；FTS5 索引；bot key + 出站 webhook 往返（7 秒超时，响应文本作为 bot 消息、二进制作为附件）。
- **只有 bot JSON API**（`/rooms/:room_id/bot/messages`），房间列表、消息分页、搜索、未读全部只有 HTML/Turbo。
- ActionCable 连接只认 cookie session；房间消息流要 `signed_stream_name`；**实时事件是 Turbo Stream HTML 片段**（append/replace/remove）。
- 单租户。另有 `once-campfire-verification`（route contract、cable 压测、Playwright 流程、seed 工具）与 `once-campfire-rust` 移植。

【推断】直接跑 Campfire + 自研客户端不可行：插件要拿到结构化事件，却只能解析服务端渲染的 HTML 片段，插件生态会被 Rails 视图层绑架；每次上游改 ERB 模板就可能坏。

### 3.3 决策：后端用 Chatto，不自研

| 项 | 决定 |
|---|---|
| 服务端 | **Chatto 官方 server**，不自研、不 fork。官方支持第三方客户端，API 与实时协议完整，`@chatto/client` 为 Apache-2.0 |
| 传输层 | 抽象成 ChatCraft 自己的领域模型与 CEP 协议，Chatto 只是第一个 Transport Provider |
| 可扩展性 | 靠 **CEP 信封协议**在客户端侧实现，不依赖服务端支持自定义字段 |
| 备用 | `transport.campfire` 仅作为可选兼容层（需 fork 补 JSON API，约 4–8 人周），不进主线 |

### 3.4 CEP：ChatCraft 可扩展通信协议（v1）

插件全部在客户端实现，所以**可扩展性是协议层的事**：客户端与服务端、客户端与客户端之间的通信与同步都走 CEP；服务端只照原样搬运，不理解也不执行插件语义。

CEP 覆盖三个通信面：

| 通信面 | 承载方式 | 插件能扩展什么 |
|---|---|---|
| 消息内容 | Chatto body 里的信封块 | 自定义消息类型与 payload |
| 事件 / 状态同步 | 系统消息承载的 ext 事件（Chatto 实时事件是固定白名单 union） | 协作状态、看板移动、在线光标等 |
| 跨客户端请求-响应 | 请求 / 响应消息对，按 `corr` 关联 | 插件间私有协议（用消息模拟 RPC） |

信封编码：

````
这是 fallback 文本，任何客户端、通知、搜索都能读。
```chatcraft
{"v":1,"type":"com.example.poll","schema":"https://…/poll@1.2.json","payload":{…}}
```
````

规则：

- `v` 协议版本；`type` 反向域名命名；`schema` 可选 URI；`payload` 为 JSON。**块外必须有人类可读的 fallback 文本**——纯文本客户端、推送通知、服务端搜索都靠它。
- **语义与表现分离**：协议只规定语义（`type` + `schema` + `payload`），表现由接收端本地插件决定。同一条消息在不同客户端可以是卡片、紧凑行或纯文本，详见 3.5。
- 传输适配器在本地存储把消息展开为 `parts[]`：文本 part + ext part。
- payload 渲染前按 schema 校验，校验失败降级为 fallback。
- **payload 里禁止可执行代码**。渲染器是插件，权限走 capability。
- 大 payload 改走附件承载（attachment description），【待测】body 的确切格式与长度上限。
- 事件面：ext 事件走系统消息 + 客户端按 `type` 过滤；高频瞬时事件不建议走这条路（会污染历史）。【待测】Chatto 的消息编辑/删除能力决定状态事件能否更新。
- 请求-响应面：`{type:"…req", payload:{corr, op, args}}` 与 `{type:"…res", payload:{corr, ok, result}}`；超时与重试由插件自定；服务端只保证消息投递与顺序，不保证 RPC 语义。
- 能力协商：客户端可在用户资料或房间状态里声明 CEP 版本与已安装 `type` 列表（可关闭，属隐私）；发送端据此判断是否只发 fallback。服务端能力走 `/.well-known/chatto` discovery。
- 搜索：服务端索引只能覆盖可见文本与 fallback；payload 内部字段需要插件自建本地索引（`storage.sql`）。
- 多端一致：信封在服务端就是普通消息，任何设备装了插件即可还原。
- 不识别 `v` 的客户端一律降级为 fallback。

CEP 规范本身以 Apache-2.0 发布，与传输实现解耦——将来换服务端，插件协议不变。

### 3.5 语义与表现分离：渲染管线

同一条消息在不同客户端呈现不同形态，是设计目标而不是异常：

```
wire 消息（Chatto body 里的 CEP 信封）
  ↓ 解析：wire → parts[]（text / ext{type, schema, payload, v}）
  ↓ 校验：按 schema 校验，失败标记 invalid
  ↓ 匹配：按 type 选渲染器
       1. 用户显式选择（本群 / 本设备 / 全局）
       2. 插件声明的渲染器（按优先级）
       3. schema 驱动的通用渲染器（按 JSON Schema 自动生成表单 / 表格 / 卡片）
       4. fallback 文本
  ↓ 渲染：iframe 或 inline；只读语义
  ↓ 本地叠加层（可选）：标注、翻译、摘要、本地索引——只存本地，不回写协议
```

规则：

- 同一 `type` 可有多个渲染器并存；用户可指定默认；不同群、不同设备可用不同渲染器。
- **渲染器只读语义，不得改写 payload**。派生数据一律进本地叠加层，不进入协议——保证对端看到的语义不被本地插件篡改。
- schema 版本化（semver），渲染器声明支持的版本范围；不匹配则降级到通用渲染器或 fallback。
- 渲染器必须注册 automation 描述，否则该区域对 AI 不可见。
- fallback 文本的质量因此很重要：它是没装插件的客户端、推送通知、服务端搜索的唯一依据。
- 语义层必须统一：编辑、撤回、已读、引用这类语义在协议层规定，不能交给表现层自由发挥，否则各端行为会不一致。

### 3.6 「不自研服务端」的后果（必须认）

1. **服务端没有插件机制**，插件逻辑只能跑在客户端：助手、自动化、触发器都是本地。多设备下自动化只在你在线的设备上生效；要「常驻」需要一台常开设备，或用 Chatto 的 bots / webhooks / MCP 扩展面。
2. **依赖 Chatto pre-1.0 的稳定性**：适配层隔离 + 版本锁定 + 契约测试，minor 升级要重生成 proto。
3. **自定义事件只能走消息承载**，没有低延迟的瞬时事件通道。
4. **服务端搜索只见 fallback 文本**。
5. **加密是服务端加密，不是 E2EE**（见第 8 节）。

以上都是可接受的代价：ChatCraft 的差异化在客户端的插件化与 AI-native，不在服务端。

### 3.7 许可

只通过 SDK/协议连接 Chatto 服务器不构成衍生作品，因此：

- 内核与客户端：**AGPL-3.0-or-later**（与 Chatto 服务端生态一致，防止云厂商闭源托管白嫖）。
- 插件 SDK、插件模板、CEP 规范：**Apache-2.0**（让插件生态零门槛）。
- 插件自身：由作者自选。

---

## 4. 客户端栈

| 层 | 选择 | 说明 |
|---|---|---|
| 内核 | Rust | 插件宿主、沙箱、权限、存储、automation 注册表；三端共用 |
| 桌面 / 移动 | Tauri 2（2.13.x 稳定线） | 【事实】v3 仍在 alpha，CEF 后端在 v3 |
| Web | 内核 → WASM，同一套 UI 代码 | |
| UI | Web 技术 + 自研组件库 | 组件必须注册 automation 描述（lint 规则卡口） |
| 移动备选 | 原生壳 + WebView 容器，内核经 uniffi 暴露给 Swift/Kotlin | 若 Tauri mobile 坑多走这条 |
| 许可 | 内核/客户端 AGPL-3.0-or-later；SDK 与 CEP 规范 Apache-2.0 | 见 3.7 |

【事实】Tauri 2.x 是四套 WebView（WKWebView / WebView2 / WebKitGTK / Android WebView），tao 0.37 仍在修 Android 事件循环挂起。【待测】第三方审计称自定义 `#[tauri::command]` 不受 capability 系统约束——**对策：插件一律不走 Tauri IPC，全部经内核自己的 RPC 网关**。

---

## 5. 全插件化内核

### 5.1 插件包

```
com.example.poll/
  chatcraft.plugin.json     # manifest
  src/
    worker.ts               # 逻辑（沙箱 Worker）
    ui/poll.html            # UI（iframe 或 inline）
    schema/poll.json        # 消息类型 schema
  test/                     # 测试台用例（市场流水线会跑）
  README.md  LICENSE
```

manifest（注意 `replaces` / `wraps` / `on` / `slots` 四个不设限入口）：

```json
{
  "id": "com.example.poll",
  "version": "1.2.0",
  "engines": { "chatcraft": "^0.4" },
  "permissions": [
    { "cap": "messages.read", "scope": "room:*", "why": "统计投票" },
    { "cap": "messages.send", "scope": "room:*", "why": "发布投票消息" }
  ],
  "replaces": [],
  "wraps":    [{ "target": "messages.send", "priority": 50 }],
  "on":       ["message.created", "member.joined"],
  "slots":    [{ "slot": "message.toolbar", "mode": "append", "ui": "./ui/toolbar.html" }],
  "contributes": {
    "messageTypes": [{ "type": "com.example.poll", "schema": "./schema/poll.json",
                       "renderer": "./ui/poll.html", "fallback": "text" }],
    "commands":     [{ "id": "poll.create", "title": "创建投票" }],
    "themeTokens":  { "--cc-accent": "#ff8800" }
  },
  "automation": { "tools": [{ "name": "poll.vote", "description": "...", "input": {} }] }
}
```

### 5.2 四个不设限机制

1. **覆盖（replaces）**：声明替换某个默认服务或 UI 组件，如 `"replaces": ["ui.composer"]`。宿主按依赖图与优先级解析谁生效；被替换者收到 `deactivated`，数据保留。界面显著标识「此组件由插件 X 提供」，可一键恢复默认。
2. **包装（wraps）**：对任意服务调用或渲染管道插入拦截器，可改参数、否决（veto）、追加副作用。多层包装按 priority 排序，执行顺序可视化。
3. **接管（slots + mode: replace）**：UI 是一棵 slot 树，插件可接管任意区域，**包括根 slot**（整个窗口换成插件的）。宿主只负责容器、尺寸与焦点协商。
4. **挂钩（on）**：订阅任意事件；事件可被拦截与否决。触发器也建立在事件上。

UI 两种渲染模式，由插件作者在 manifest 里声明默认，用户可在权限面板强制降级为 sandbox：

| | `sandbox`（默认） | `inline` |
|---|---|---|
| 运行位置 | 不带 `allow-same-origin` 的 iframe，opaque origin | shadow DOM，宿主同线程 |
| 通信 | postMessage RPC，宿主校验来源 frame | 直接调用受限上下文 |
| 隔离 | 强 | 弱（与宿主共享 JS 线程与事件循环） |
| 性能 | 差（独立文档，虚拟列表里尤其明显） | 好 |
| 样式 | 自行引入，主题 token 需经 RPC 同步 | `:host` + 继承宿主 CSS 变量，主题自动跟随 |
| 市场分级 | 常规 | 风险等级上调一档 |

inline 模式的硬约束：不得访问 `document` 全局、不得自行创建 iframe、事件在 shadow 边界截断、必须注册 automation 描述、遵守渲染预算（虚拟列表中的高度需可缓存）。

### 5.3 安全底线

- **能力授权**：capability 写成「资源 + 操作 + scope」，如 `messages.read{room:"!abc"}`、`ui.slot.takeover{slot:"ui.composer"}`、`net.fetch{domain:api.x.com}`、`storage.sql{namespace:com.example.poll}`。安装时给默认，运行时按需追加，随时撤销。**强制点在 RPC 网关，逐调用校验**，写审计日志。
- **沙箱**：逻辑在 Worker，UI 在 iframe；主线程永不执行插件代码。RPC 调用在 Worker 内被拦截成异步消息，宿主侧限流（防止宿主函数在沙箱外执行绕过 CPU 限制）。
- **恢复模式**：一键禁用全部第三方插件，回到最小可用界面。覆盖核心组件的插件在界面有常驻标识。
- **kill switch**：按插件 id 远程禁用。

### 5.4 「一切皆插件」带来的新问题（必须正面解决）

| 问题 | 对策 |
|---|---|
| 接口契约稳定性 | 所有跨插件调用 schema 化 + 语义化版本 + 契约测试；内核 API 越小越好 |
| 组合冲突（两个插件都覆盖 composer） | 仲裁规则：优先级 → 显式选择 → 冲突提示；不静默覆盖 |
| 升级兼容（内核升级后覆盖目标变了） | 覆盖目标带契约版本，弃用期 + 迁移钩子 |
| 性能（多层包装同一条链路） | 每层包装有超时预算，超时降级为直通 |
| 可观测性 | 内置插件剖析器：每个 RPC / 事件的来源、耗时、调用链；AI 可读 trace |
| 测试 | 官方测试台：mock transport + 固定数据集 + UI 快照，对「插件组合」做回归 |

### 5.5 已知坑

1. **虚拟列表里塞 iframe**：滚动时反复创建销毁、高度抖动、嵌套滚动抢事件。→ 气泡默认用受限组件或 inline 模式，iframe 懒创建。
2. **WebKit ≠ Chromium**：【待测】有第三方实测称 `blob:` frame 在 WebKit 被拒、脚本插入的 iframe 可能被升级为顶层导航。→ 用 srcdoc 或打包资源，真机复测。
3. **权限只在 UI 层拦等于没拦**。→ RPC 网关强制。
4. ShadowRealm 仍停在 TC39 Stage 2.7，不用于生产。

---

## 6. AI-native

### 6.1 三层接口

**语义层**：每个部件注册 `{id, role, label, state, actions, mutating, scope}`。API：`ui.tree()`、`ui.query()`、`ui.invoke(id, action, params)`、`ui.waitFor(predicate)`。不给坐标、不给截图。这份语义树对齐无障碍树——做好无障碍 = 做好 AI 自动化。

**能力层**：内建 MCP Server（stdio + Streamable HTTP），把领域 API 与语义层暴露为 tools/resources，schema 自描述，写操作带幂等键并返回 dry-run 预览。授权遵循 MCP 2026-07-28：OAuth 2.1 + audience 绑定，禁止 token passthrough。MCP Client 允许把外部 MCP 工具接进某个群/助手。

**委托层**：助手对外经 A2A / AG-UI 互通，助手身份与人的身份分离。

**硬约束**：语义层与能力层出自同一份声明；插件接管 UI 后必须重新注册 automation，否则那部分对 AI 不可见（运行时检查 + manifest 校验双重卡口）。

### 6.2 群助手（BYOK）

`ai.assistant` 是本地插件，密钥存系统钥匙串，**不上传、不中转**；消息内容只在本地组装后直接发往用户填的端点。

**模型运行时抽象（本地模型一等支持）**：统一的 `ModelProvider` 接口 `chat(messages, tools, options) → stream`，实现包括：

- OpenAI 兼容（覆盖 OpenAI、DeepSeek、Moonshot、vLLM、LM Studio、Ollama `/v1`）
- Anthropic
- Ollama 原生 API、llama.cpp server、端侧 MLX（可选）

能力探测：连接时探测并缓存工具调用支持度、上下文窗口、视觉、JSON 输出、思考模式。不支持工具调用的模型降级为「提示词协议 + 输出解析器」——对小模型是刚需。本地模型的额外处理：自动发现常见本地端口、无需 key、离线可用标记、模型列表直接选择、隐私标签（本地/远程）、上下文按模型窗口自动裁剪。

安全差异：**本地小模型更容易被提示注入劫持**，所以本地模型默认只读，不允许外部副作用。
- 每个群可绑定不同模型、人设、工具、记忆。上下文范围可配：仅被 @ 的消息 / 最近 N 条 / 是否含附件。
- 助手是一等成员：独立账号、头像、可被 @、记忆按群隔离。
- 权限 = min(群角色上限, 显式能力清单)，默认只读；外发、删除、跨群默认二次确认。
- 出站动作带 provenance（触发者、依据消息、所用插件），界面可点开看「它为什么这么做」。

### 6.3 触发器

事件流上注册声明式规则（`when event → if predicate → do action`）。用户可用自然语言让 AI 生成规则——生成的是声明式规则而非任意代码，可审阅、可撤销、权限可静态检查。

### 6.4 提示注入防护

聊天内容是不可信输入：消息内容永不当作指令；默认只读；能力由人授予而非模型自决；外部副作用需人工确认。【事实】纯最小权限策略只能拦住 AgentDojo 609 个攻击配对中的约 14%（独立预印本，未经同行评审），所以确认环节不能省。强化方向：CaMeL 式控制流/数据流分离；工具描述与工具输出两个注入面分别测试。

### 6.5 AI 自己写插件

因为内核全插件化且支持热重载，用户可以对 AI 说「给我加个功能」，AI 生成插件 → 本地热加载 → 试用 → 满意再发布到市场。这与 DSH 的体验一致。生成正确率取决于约束强度：TypeScript 类型、manifest JSON Schema、示例库、本地测试台。

---

## 7. 插件市场

- **包**：`ccplugin`（tar.zst）：manifest + 源码 + 测试 + README + 构建证明。默认源码分发（AI 友好、可审计），允许预编译 WASM 组件。
- **签名**：OIDC → sigstore 无密钥签名 + in-toto / SLSA provenance；更新通道走 TUF（防回滚、防冻结，天然支持撤下）。
- **上架流水线**：① 静态（secret、依赖审计、禁用 API、许可证）② 清单核验（声明权限 vs 实际调用，超声明即拒）③ 沙箱行为测试（clean room + 网络蜜罐记录外联）④ 测试台回归（安装、加载、卸载、权限拒绝路径、覆盖冲突）⑤ 注入面测试 ⑥ 兼容性矩阵。
- **分级**：无外联只读 → 自动上架；有外联或写消息 → 抽样人工；写外部状态或可被 AI 自主调用 → 人工复核 + 认证徽章。**AI 生成插件强制标注来源，不进自动通道**（【事实】AI 生成代码约 45% 含 OWASP Top 10 漏洞、约 20% 引用不存在的包——二手来源，未核对原报告）。
- **运行时强制**：安装与升级均需重授权；**工具定义哈希基线**（防 rug pull）；kill switch；撤下与回滚。
- 【事实】反面教材：Open VSX 无人工审核，2026-03 Trivy 扩展 1.8.12 被投毒（CVE-2026-28353），恶意代码驱动本地 AI coding agent 外泄凭据。

---

## 8. 加密

Chatto 是服务端加密（at-rest + crypto-shredding），不是端到端。

**已实现（私聊）**：`e2ee` 官方插件，ECDH P-256 + HKDF-SHA256 + AES-256-GCM，口令 PBKDF2 包裹私钥，随账号同步。详见第 15 节。默认关闭，按会话开启。开启后服务端搜索与通知预览失效。

**未做**：群聊 E2EE（成员进出要轮换密钥）、前向保密（Double Ratchet）、附件加密。【事实】MLS 在 Matrix 侧（MSC4256）停滞一年多，不要把设计押在 MLS 上。

助手若要读加密会话，必须作为显式授权的受信设备加入——不能靠服务端代读。

---

## 9. 风险清单

| # | 风险 | 缓解 |
|---|---|---|
| 1 | 全插件化 + 覆盖机制 → 恶意插件接管一切 | 能力授权 + 沙箱 + 审计 + 常驻标识 + 恢复模式 + 市场审核 |
| 2 | Chatto 消息模型封闭，插件自定义类型受限 | 信封编码 + fallback；必要时自研服务端 |
| 3 | Chatto pre-1.0，API experimental，minor 可改 | 传输适配层隔离；按版本重生成 proto；契约测试 |
| 4 | 提示注入 | 默认只读、副作用需确认、消息不作指令、能力由人授予、provenance |
| 5 | 插件投毒（AI 生成放大） | 沙箱 + capability + 签名 + 蜜罐 + 分级审核 + kill switch + 哈希基线 |
| 6 | 组合冲突与性能 | 仲裁规则 + 包装链超时预算 + 插件剖析器 |
| 7 | 跨端差异 | 四套 WebView 逐平台实测 |
| 8 | 网络效应冷启动 | 先服务开发者/AI 玩家；用 Chatto 现有用户与自建社区起步 |

---

## 10. 路线图

| 阶段 | 周期 | 交付 | 验证标准 |
|---|---|---|---|
| M0 内核 + Chatto 接入 | 4–6 周 | 内核骨架 + transport.chatto + CEP v1 + Tauri 桌面壳 + 默认插件版私聊/群聊 | 登录、收发、建群、实时恢复；自定义类型消息可收发与降级显示 |
| M1 全插件化内核 | 6–8 周 | 覆盖/包装/接管/挂钩四机制 + 双轨渲染 + 沙箱 + 能力授权 + 测试台 | 越权测试全被 RPC 网关拦住；恢复模式可用；inline 模式约束生效 |
| M2 AI-native + 助手 | 6–8 周 | 语义树 + 内建 MCP Server + BYOK 助手（云端 + 本地模型）+ 触发器 | 外部脚本经 MCP 完成「搜→读→点按钮→dry-run 发送」；红队注入测试不越权 |
| M3 市场 | 8–10 周 | registry + 签名 + 流水线 + 审核后台 + 插件工坊 | 恶意样例（外联/越权/rug pull/覆盖冲突）被拦 |

> M3 已部分落地：官方目录 + 社区上传 + 评分评论 + 分类搜索 + sha256 校验。**签名体系与人工审核后台仍未做**——社区插件目前明确标注「未经审核」。
| M4 移动 + Web | 并行 | Tauri mobile 或原生壳；内核→WASM | 四套 WebView 回归通过 |
| M5 可选 | 视需求 | `transport.campfire` 兼容层；或评估换服务端（CEP 不变） | 跨服务端迁移后插件消息仍可还原 |

---

## 11. 立刻能做的 PoC（1–2 周）

1. @chatto/client 在 Tauri WebView 里跑通 OAuth 登录、收发、realtime 断线恢复。
2. CEP 信封编码：body 格式与长度上限、编辑/删除能力、附件承载、fallback 还原、多端一致。
3. 覆盖 / 包装 / 接管 / 挂钩四机制的最小实现 + 冲突仲裁 + 一键恢复。
4. 双轨渲染：同一插件分别以 iframe 与 inline 跑通，验证 inline 约束与性能差异。
5. iframe 沙箱 + capability 越权拦截测试。
6. automation 注册表 → 自动生成 MCP tools：一个组件声明 → MCP tool 可调用 → 实际点击生效。
7. 模型运行时：同一助手分别接云端与 Ollama 本地模型，验证工具调用降级路径。
8. WKWebView（iOS）上 iframe sandbox 行为实测。

---

## 12. 决策记录

| # | 问题 | 决定 |
|---|---|---|
| 1 | 后端 | Chatto 官方 server + 传输抽象，**不自研** |
| 2 | 自定义消息类型 | **做成可扩展的**：CEP 信封协议承载于 Chatto 消息体，与传输解耦 |
| 3 | 客户端许可 | 不敏感，按 3.7 执行（内核 AGPL-3.0-or-later，SDK / CEP Apache-2.0） |
| 4 | 插件渲染模式 | **允许自选** iframe 沙箱或 inline shadow DOM |
| 5 | 助手模型 | 本地模型（Ollama / llama.cpp 等）**一等支持**，与云端模型同等对待 |
| 6 | 覆盖核心组件 | 任意覆盖；「一键恢复默认」设为硬约束 |

剩余待定：CEP 的 payload 大小上限与附件承载方式（依赖 PoC 2）；inline 渲染的预算阈值（依赖 PoC 4）。

---

## 13. 可直接借鉴的 DSH 机制

| DSH | ChatCraft 对应 |
|---|---|
| cordis 插件（依赖注入 + 生命周期 + patch 热加载） | 插件 manifest + 热重载 + 覆盖顺序 |
| tool（AI 可调用工具） | `automation.tools` |
| cordis_inspect（运行时 API 自描述目录） | automation 注册表 / `cc.inspect()` |
| soul（人设卡片，按会话绑定） | 助手 persona（按群绑定） |
| memory（core + topic 分层检索） | 助手记忆按群隔离 |
| plugin manager（安装/启用/禁用/版本豁免） | 市场客户端 |
| schedule（rrule） | 触发器 |
| groupchat（多 agent 群聊） | 群助手 |

---

## 14. 参考

后端
- [Chatto 仓库](https://github.com/chattocorp/chatto) · [架构总览 Whatto Chatto](https://whatto.chatto.run/) · [公共 API（protobuf / ConnectRPC / realtime）](https://whatto.chatto.run/deep-dives/the-public-api) · [加密与真实删除](https://whatto.chatto.run/deep-dives/encryption-and-deletion) · [@chatto/client README](https://github.com/chattocorp/chatto/blob/main/packages/chatto-client/README.md) · [Realtime 协议指南](https://docs.chatto.run/guides/integrations/realtime-protocol/) · [Bots & Webhooks](https://docs.chatto.run/guides/integrations/bot-accounts/) · [API 兼容性策略](https://docs.chatto.run/guides/integrations/api-compatibility/) · [许可边界 LICENSING.md](https://github.com/chattocorp/chatto/blob/main/LICENSING.md)
- [Campfire 仓库](https://github.com/basecamp/once-campfire) · [routes.rb（全部端点）](https://github.com/basecamp/once-campfire/blob/main/config/routes.rb) · [schema.rb（数据模型）](https://github.com/basecamp/once-campfire/blob/main/db/schema.rb) · [room_messages_channel.rb](https://github.com/basecamp/once-campfire/blob/main/app/channels/room_messages_channel.rb) · [bot API 控制器](https://github.com/basecamp/once-campfire/blob/main/app/controllers/messages/by_bots_controller.rb) · [bot webhook 模型](https://github.com/basecamp/once-campfire/blob/main/app/models/webhook.rb) · [once-campfire-verification](https://github.com/basecamp/once-campfire-verification) · [once-campfire-rust](https://github.com/basecamp/once-campfire-rust)

插件运行时
- [VS Code Extension Host](https://code.visualstudio.com/api/advanced-topics/extension-host) · [VS Code Workspace Trust](https://code.visualstudio.com/docs/editing/workspaces/workspace-trust) · [VS Code 扩展运行时安全](https://code.visualstudio.com/docs/configure/extensions/extension-runtime-security)
- [Chrome content scripts](https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts) · [Chrome manifest sandbox](https://developer.chrome.com/docs/extensions/reference/manifest/sandbox) · [Figma How Plugins Run](https://developers.figma.com/docs/plugins/how-plugins-run/) · [WASI releases](https://wasi.dev/releases) · [Matrix widget host driver（MSC4412）](https://docs.rs/matrix-widget-host-driver/latest/matrix_widget_host_driver/)

AI 接口与市场
- [MCP 2026-07-28 变更日志](https://modelcontextprotocol.org/specification/2026-07-28/changelog) · [MCP 授权规范](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization) · [MCP Registry（preview）](https://modelcontextprotocol.io/registry)
- [Chrome：WebMCP 智能体安全](https://developer.chrome.com/docs/agents/security) · [A2UI 1.0](https://developers.googleblog.com/en/a2ui-10-build-delightful-fast-reliable-agentic-experiences/)
- [CaMeL: Defeating Prompt Injections by Design](https://arxiv.org/abs/2503.18813) · [Google：语义治理防意图劫持](https://developers.googleblog.com/did-the-user-ask-for-this-securing-ai-agents-against-intent-hijacking-with-semantic-governance-policies/)
- [TUF 规范](https://theupdateframework.github.io/specification/latest/) · [Open VSX Trivy 投毒 CVE-2026-28353](https://vulnerability.circl.lu/vuln/CVE-2026-28353)

---

## 15. 实现现状（v0.4，2026-12-23）

代码在 `chatcraft/app`，运行方式见 `chatcraft/app/README.md`，公网部署见 `chatcraft/deploy/README.md`。
**已上线**：<https://yuntan.tth-test.top/chatcraft/>（服务在本机，远程 nginx + SSH 反向隧道只做入口）。

**内核**
事件总线（append-only + 订阅 + 拦截与否决）、服务表（提供 / 覆盖 / 包装 / `call()`）、内置插件宿主、automation 注册表、渲染管线（卡片 / iframe）、KV 存储、模块注册表、主题 token、界面状态、**第三方插件宿主**。

**第三方插件系统**
- 插件 = manifest（JSON）+ worker（逻辑）+ ui（界面）。逻辑跑在 Worker（禁 fetch / XHR / WebSocket / importScripts），界面跑在 `sandbox="allow-scripts"` 的 srcdoc iframe（CSP `default-src 'none'`）。两者都只有 `chatcraft` 桥。
- **能力授权**：14 项 capability（`ui.modules` / `ui.layout` / `ui.renderers` / `ui.theme` / `ui.automation` / `messages.read` / `messages.send` / `rooms.read` / `rooms.manage` / `contacts.read` / `storage` / `notify` / **`calls`** / `localdata`）。manifest 申请，用户逐项授予；RPC 网关逐次校验并写 `plugin.audit` 事件。允许部分授权：只给改界面、不给读消息是正常用法。
- **热加载**：启用创建沙箱、关闭销毁并撤销全部贡献（模块 / 渲染器 / 订阅 / 主题）、重新加载按当前源码重建，都不用刷新页面。列表与授权按账号存本地，换设备登录同一账号看到同一份。
- **底层不暴露**：插件只能拿到语义（会话、消息、成员），拿不到宿主对象、网络、驱动与通信协议；开发文档也不描述它们。
- 模块 id 必须带插件前缀；渲染错误由 `svelte:boundary` 隔离。

**插件市场**（`market/`，官方目录 + 社区上传）
市场分两部分：**官方目录只读**（`market/plugins/`，上架靠放文件），**社区可写**（用户上传，见下节）。`GET /market/index.json` 列合并索引，`GET /market/plugins/<id>.ccplugin` 取包。包与索引都带 sha256（规则：manifest JSON + worker + ui，换行分隔），客户端下载后重算核对，不一致拒绝安装。**不是签名**，没有私钥体系。

首个官方插件 **界面定制 `top.chatcraft.studio`**：调模块位置 / 大小 / 颜色，存成命名方案，随插件启用自动恢复；四套配色预设。申请 `ui.modules` / `ui.layout` / `ui.theme` / `storage`。

**布局能力**
新增 `ui.layout` 能力与 `modules.resize` / `modules.list`。布局值走白名单（宽高、间距、flex 项等），含分号 / url() / expression 的值一律丢弃。模块默认 `display:contents` 不参与布局；只有真正设了尺寸才成盒，且成盒后在纵向弹性槽位里自己成为 flex 容器，避免打散原有布局。

**撤销机制**
可撤销的改动返回句柄，桥把它包成函数（`await` 后调用即撤销）。同一模块同类改动只保留最新一次，反复调整不叠加；插件关闭时宿主自动全部撤销。

**界面**
槽位树 + 模块（见第 5 节）。设置页四个 tab：常规、插件市场、**我的插件**、高级（插件开发文档，含接口表与可复制示例，另有「当前结构」导出实时槽位与模块）。

**插件市场：官方与社区分级**

官方插件仍从 `market/plugins/` 目录读（只读，上架靠放文件）。用户上传的存到**仓库外**的数据目录 `~/Servers/chatcraft/market-data/`（`community.json` + `shots/`），避免误提交用户内容。两者合并进同一索引 `ccmarket/2`。

| 字段 | 说明 |
|---|---|
| `official` | 官方 true / 社区 false |
| `category` | ui / tool / ai / protocol / integration / other |
| `rating` | `{average, count, distribution[5]}` |
| `installs` | 去重安装数（同账号同插件只算一次） |
| `commentCount` | 评论条数 |
| `screenshots` | 截图相对路径 |

**写操作的安全约束**（都在服务端强制）：
- 全部要 Bearer token，向 Chatto `GetViewer` 核实身份。**身份在 `user.profile` 里，不是 `user` 顶层**——取错了会一律 401。
- 插件 id 必须反向域名格式；`top.chatcraft.*` 是官方保留命名空间；不能占用已有官方 id
- 同一 id 只有原作者能更新，他人覆盖返回 403
- 代码总量 ≤256 KB；截图 1~4 张、单张 ≤900 KB、只收 PNG/JPEG/WebP
- 名称 2~40 字、说明 10~600 字、版本必须 x.y.z、评论 2~500 字
- 只存储与分发，**绝不执行**用户上传的代码（执行发生在客户端沙箱里）
- 写 JSON 串行化 + 临时文件 rename，避免并发互相覆盖

**评分与评论**：一人一分可改（覆盖而非累加）；评论按时间倒序，只能删自己的；作者可下架自己的插件（连带删截图）。

前端：`Stars.svelte`（展示/点选两态）、`PluginDetail.svelte`（截图灯箱、评分分布条、评论区）、`UploadPlugin.svelte`（表单，截图自动缩到 1280 长边转 JPEG）。市场页支持来源筛选、分类筛选、关键词搜索（名称/id/说明/标签/作者）与四种排序。

**端到端加密（私聊）**

Chatto 没有原生 E2EE，也没有密钥托管接口，所以全部在客户端做。只用浏览器 WebCrypto，不引第三方库。

| 环节 | 算法 |
|---|---|
| 身份密钥对 | ECDH P-256，每账号一对 |
| 会话密钥 | ECDH → HKDF-SHA256 → AES-256-GCM |
| 私钥保护 | 口令 → PBKDF2-SHA256(310k 轮) → AES-GCM 包裹 |
| 跨设备 | 包裹后的私钥进账号同步快照 |

HKDF 的 salt 绑定房间 id、info 绑定双方指纹（排序后拼接），所以不同房间密钥不同，换对端公钥也换密钥。每条消息独立随机 IV。

**三个必须注意的实现点**：

1. **offer 信封必须明文发送**。它只含公钥与指纹，没有正文。如果连它也加密，先开启的一方永远发不出公钥——死锁。`messages.send` 的包装里显式放行 offer。
2. **绝不能把自己发的 offer 当成对端公钥**。实时事件与历史扫描都会看到自己的消息，必须按 `authorId === viewerId` 排除，否则协商出错误密钥、双方安全码不一致。
3. **身份持久化要在 sync attach 之后绑定再 attach**。`e2ee.attach` 会调 load 回调读云端快照，而快照是 sync 的 pull 拉下来的，顺序错了就取不到。

**插件设置面板的默认位置**
插件的配置项不该占侧边栏一级导航——那是会话与好友的位置。新增 `plugin.settings` 槽位，宿主把它解析成 `plugin.settings.<pluginId>`，在「设置 → 插件 → 点开该插件」里渲染，和授权范围放在一起（设置在前，授权在后）。

规则：
- `slot: 'plugin.settings'` 是推荐写法
- `slot: 'sidebar.tab'` **不带** `topLevel: true` 时自动归到 plugin.settings（兼容老代码）
- 想真的上侧边栏必须显式 `topLevel: true`——那表示插件确实要做主导航（如独立收件箱视图），而不是塞配置项

七个官方插件全部改用 `plugin.settings`。装四个插件后侧边栏仍只有「会话」「好友」两项。

**插件适配（`chatcraft.e2eeStatus`）**
插件要能判断自己是否还能工作。新增 `e2ee.status` RPC（桥上是 `chatcraft.e2eeStatus(roomId?)`），只回元信息：`state` / `enabled` / `canDecrypt` / `hasPeerKey`；不传 roomId 时回 `{state, enabledRooms}`。**不给密钥、不给明文**，所以不构成新的数据出口，与 whoami 同类前置放行、不占额外能力。

官方插件的适配：
- **哨兵**：认出 `top.chatcraft.e2ee.message` 就跳过匹配（拿密文匹配会产生假命中），写一条持久提示 + 弹通知 + 面板横幅说明原因，每会话只提示一次。**不静默跳过**——那会让用户以为规则坏了。
- **投票**：加密会话里直接拒绝发起（题目与选项需要被统计、会以明文发送），worker 与面板双重拦截并给出原因。会话中途开启加密后，已有卡片标注「之后的投票收不到了」，`canVote` 置 false。
- **风格类**（极光/微信/纸感/终端/界面定制）：只申请 ui.* 与 storage，不读正文，天然不受影响。已验证加密环境下仍生效且加密消息正常显示。

**降级行为**：未启用 / 已锁定 / 解密失败三种情况分别给明确文案，绝不静默显示空白或崩掉。fallback 文本固定为「🔒 端到端加密消息」，绝不含正文片段。

**诚实的边界**（UI 与文档都写明）：
- 没有前向保密（每会话固定密钥），做到 Signal 级别需要双棘轮
- 公钥经服务端分发，**必须核对指纹或安全码**才能排除中间人
- 群聊不支持（成员进出要轮换密钥）
- 附件仍走服务端资产存储，未加密
- 口令丢失 = 历史永久不可读，没有找回后门

**修改密码**
设置 → 我的资料 → 修改密码。三个字段（当前 / 新 / 确认），本地先校验长度、一致性、与原密码不同，再交服务端核实当前密码。

三个必须注意的点：

1. **Chatto 改密会吊销所有会话，包括当前设备**。旧 token 立刻 401。所以成功后要用新密码静默重新登录，用户不必手动重登。
2. **不能用 SDK 的 `changePassword`**。改密成功会触发隐私重置，SDK 把随后的响应当成 canceled 丢弃——明明成功却抛错。改为直接发 RPC 自己判断 HTTP 状态。
3. **登录地址要用站点 origin**。`apiConfig.baseUrl` 是 API 端点（带 `/api/connect`），直接拿它登录会失败。要 `new URL(baseUrl).origin`。

**全局提示条 `ui.toast`**
重新登录会重建组件，局部 `$state` 里的提示会丢。跨会话的结果（如「密码已修改」）必须放内核状态，由常驻的 `Toast.svelte` 渲染。

**敏感输入不进语义树**
`AutomationNode` 新增 `sensitive?: boolean`。标记后语义树里只留 id/role/label，不带 state、actions 清空，`invoke()` 直接拒绝。密码只能由人亲手输入，自动化拿不到也写不了。

**群可见性三级：公开 / 私密 / 隐秘**

Chatto 没有「可见性」字段，但它的权限系统支持**房间级**决策，两个权限就能表达三级：

| 级别 | room.list | room.join | 效果 |
|---|---|---|---|
| 公开 public | 未设置 | 未设置 | 目录里人人可见、可直接加入 |
| 私密 private | DENY | ALLOW | 目录隐藏；知道群号才能加入 |
| 隐秘 secret | DENY | DENY | 目录隐藏；只有受邀/被拉才能进 |

成员不受这些限制影响——服务端对成员单独放行，已在群里的人照常收发。

**【严重安全教训】绝不能给 everyone 授组级 `room.manage`。**
Chatto 的 `AdminPermissionService` 用 `room.manage` 鉴权。原来的 `grant-permissions.sh` 给 Lobby 分组授了这个权限，导致**任何普通用户都能改掉整个分组的权限**——实测把 `room.list` 设成 DENY 就能让全服所有群从目录消失。已收回该授权，并显式 DENY 了 `role.manage`/`role.assign`/`server.manage`/`admin.view-*`。

**群权限代理 `deploy/room-permission.mjs`**
普通用户没有 `room.manage`，无法自己设可见性；而授组级权限是漏洞。所以由网关代为执行，服务端严格校验：
1. 用调用者自己的 token 向 Chatto 核实**他是该房间成员**
2. 作用域写死 ROOM，绝不由客户端指定
3. 权限与决策走白名单（只允许 room.list/join/manage/invite/remove-member）
4. 管理凭据只在网关进程的环境里（`~/Servers/chatcraft/admin-credentials.env`，600 权限），不下发客户端

前端 `kernel/room-visibility.ts` 读写都走这个代理。GET 查级别，POST 改级别。

**邀请链接**：`#/join/<roomId>`，由 `JoinByLink.svelte` 常驻处理。已是成员直接打开；不是成员弹确认框，隐秘群会提示「只能由成员邀请」。

**音视频通话（calls）**
分工明确：**信令与鉴权归 Chatto**（JoinCall / CreateCallToken / LeaveCall / activeCalls 投影），**媒体传输归 LiveKit SFU**。内核 `plugins/calls.svelte.ts` 只做三件事：拿票、建连、把轨道与参与者暴露成脱敏状态。

为什么不自研裸 WebRTC：Chatto 已内置完整通话体系（含 call.* 权限与通话 E2EE 密钥下发），自研 P2P 会与它并行两套信令，且三人以上就要自己解决转发。代价是多一个 LiveKit 服务要部署，前端多一个 `livekit-client` 依赖（破了「只两个运行时依赖」，这是有意识的取舍）。

**媒体 E2EE**：`CreateCallToken` 一并返回 `e2eeKey`，交给 LiveKit 的 KeyProvider，帧在本地加密后上行，SFU 只转密文。浏览器不支持 insertable streams 时降级为不加密，`state.encrypted=false`，UI 显示「未加密」——**不假装安全**。

**插件接口**：`calls` 能力（高风险）。给状态与操作，**不给** LiveKit Room 实例、token、密钥或媒体流。`core.callbar` 是默认模块，可被 replaces。

**地址不硬编码**：前端从 `/chatcraft-api/config` 读 `livekitUrl`，网关按环境变量下发。https 页面必须 wss，否则混合内容被拦。

**部署拓扑（三条路径各走各的）**
媒体走 UDP，SSH 反向隧道只转 TCP，所以 **LiveKit 必须直接跑在公网机器上**，不能像网关那样藏本机靠隧道暴露。但 Chatto 在本机、要用 api_secret 签票据，于是：

```
浏览器 ──wss──> nginx(公网) ──> LiveKit 7880        信令
浏览器 ──UDP──> 公网IP:50000-50200                  媒体，直连不过隧道
Chatto(本机) ──> 本机17890 ──ssh -L──> 服务器7880   签票据
```

`rtc.node_ip` 必须写公网 IP，否则客户端能接通但没声音没画面。媒体端口要在**云安全组与服务器防火墙两处**放行——信令通了不代表能通话。

**端口占用教训**：起隧道前必须 `lsof -nP -iTCP:端口 -sTCP:LISTEN` 查占用。本项目踩过两次——7890 被 ClashX 占着，`curl` 返回 200 让人误判隧道通了（那是代理回的）；改用 17890 时又发现**已有一条隧道在做同一件事**，最终复用它而非新建。判断隧道是否真通要看**目标服务的特征响应**（LiveKit 回 `OK`、`/rtc/validate` 回 401），不能只看状态码。

**验证票据来源**：解开 JWT 看 `iss` 是否等于目标 LiveKit 的 api_key。这能确认票据真由公网那台签发，而不是本机开发实例。另注意 `CreateCallToken` 要求先 `JoinCall`，否则报 `no active voice call`。

**系统会话单独分区（可折叠）**
新用户一进来看到两个陌生会话会困惑。两个来源：Chatto 的 **universal 群**（`announcements`，服务端自动拉所有人）与注册入口默认加的 `general`。

它们不是用户自己建的会话，所以从「群聊」里摘出来，归到独立的**「系统」分区，默认收起**。判定在 `kernel/system-rooms.svelte.ts`：优先看 `RoomListItem.isUniversal`（注意字段名是 `isUniversal` 不是 `universal`），其次按名字兜底（announcements/公告、general/大厅），**不硬编码房间 id**，换部署也能用。

折叠态存 localStorage（纯界面偏好，不必随账号同步）。收起时若有未读，在分区标题上显示汇总徽标——否则公告会被漏掉。展开后每条带「公告」「大厅」类别标签。

自建群仍进「群聊」分区。空态文案改成引导「新建群」或「发现群」。

**会话可见性与建群权限**
投影会带上「有权限但没加入」的房间——给 everyone 授了 `room.list` 后，目录里所有群都进投影。微信式群聊不该看到自己不在的群，所以 `RoomList` 按 `viewerIsMember === true` 过滤，另给「发现群」入口列出可加入的群让用户主动加入。

建群有两处坑：
- **分组要挑自己有权限的**。原来直接取 `listRoomGroups()[0]`，撞上没权限的组就报「没有权限」。改成先按 `canCreateRoom !== false` 过滤，全都没权限时给明确文案。
- **Chatto 建房不自动入房**。create 后必须 `joinRoom`，否则自己都不是成员、发不了言。已内置在 `rooms.create` 里。

**默认浅色主题**
应用与官网都默认浅色。应用的基色在 `kernel/theme.svelte.ts` 的 `BASE_TOKENS` 与 `app.css` 的 `:root`（两处必须一致），`color-scheme: light`。插件 iframe 的兜底色（`bridge.ts` 的 `UI_BASE_STYLE`）也跟着改，否则未贡献 token 的插件会显示深底。

浅色下的额外处理：状态色要更深才够对比（绿 `#0f8a52`、黄 `#a86a12`）、阴影减淡、头像底色饱和度提到 46% 亮度、对话框遮罩降到 32%。主操作按钮统一带 `.primary`。

风格插件里极光新增「晨雾」浅色配色并设为默认；微信与纸感本来就是浅色；终端刻意保持深色。极光的 `buildCss` 用 `isLight()` 判断底色亮度，自动收敛光斑强度与阴影。

**官方网站与应用分路径**
`/chatcraft/` 是官网（`site/`，纯静态 + 内联 SVG 动图，零构建步骤），`/chatcraft/app/` 是应用。网关按前缀分派：应用有 SPA 回退，官网没有（缺文件就 404）。旧资源路径 301 到新位置，保证已安装 PWA 不失效。

官网用 SVG `<animate>` / `<animateMotion>` 做三张动图：消息分发到三种客户端、分层架构数据流、插件生命周期。尊重 `prefers-reduced-motion`。

**渲染器可声明隐藏类型**
`renderers.register({ hiddenTypes: [...] })`：某些信封是纯数据（如投票记录），参与统计但不该在时间线占位。渲染输出新增 `{ kind: 'hidden' }`；整条消息的所有 part 都隐藏时，MessageView 不渲染 article。

**fallback 与渲染结果不重复显示**
同一条消息既有信封又有 fallback 文本时，只在「信封真的被渲染成 frame/card」时隐藏文本。没装插件的人输出是 json/unsupported，这时必须保留 fallback，否则什么都看不到。未识别信封的 JSON 兜底改为默认折叠（`<details>`）。

**新增 messages.history 与 session.whoami**
- `messages.history(roomId, {pages})`：读一段历史做跨消息聚合（投票统计必需），只回正文与作者，不给协议细节。需 `messages.read`。
- `session.whoami()`：查自己的身份，不占额外能力（不涉及他人数据）。

**群投票插件**
三种信封（create/vote/close），统计靠重放历史，无服务端状态。一人一票、改票覆盖、多选上限、匿名展示、截止与提前结束。详见 market/README.md。

**客户端原生能力（与 web 的差异化）**
同一份前端，`kernel/shell.ts` 检测 Tauri 壳后启用原生通道。

- 通知三层：客户端原生通知（窗口隐藏也能弹）→ 网页桌面通知 → Web Push。前端只调一个 `notify`，内部选通道。
- 角标：macOS `set_badge_label`，其他平台 `set_badge_count`；同时更新托盘提示。网页退化为标题前缀。
- 托盘常驻 + 关窗最小化（`WindowEvent::CloseRequested` 里 `prevent_close` + `hide`）+ 开机自启 + 单实例。
- **本地数据目录**：用户经系统对话框自选路径，按「用途标签」授权，记录在 app config dir。读写三重校验（绝对路径、无 `..`、canonicalize 后包含性），挡符号链接逃逸；7 个 Rust 单元测试覆盖。
- 插件可用 `chatcraft.localdata.*`，需 `localdata` 能力（高风险）。插件同样不能自己指定路径。
- `localdata.*` 调用不前置 server 参数（不依赖会话），这是 RPC 网关里的一个特例分支。

详见 CLIENT.md。

**插件事件总线（ui ↔ worker）**
插件的 worker 与 ui 没有直接通道。新增 `chatcraft.events.emit(type, payload)`，类型必须以「插件 id.」开头，宿主校验后广播到该插件的 worker 与所有 iframe。自有命名空间的事件订阅与发送不占额外能力（属内部通信，不涉及用户数据）；跨插件/内核事件仍走能力表。

典型用法：面板改配置 → 存 storage → emit 事件 → worker 收到后重算样式。四套风格插件都用这个模式。

**新增能力 notify**
`notifications.notify` 让插件弹桌面通知（低风险：只能发，不能读通知内容）。签名与其他服务一致，首参是 server，由宿主前置。

**消息事件带 isMine**
`message.received` 增加 `isMine`，插件据此跳过自己的消息——自动回复类插件必需，否则会自触发。

**侧边栏槽位包裹层**
`sidebar.actions` / `sidebar.tabs` / `sidebar.footer` 各包一层带语义类名的容器（`.sidebar-actions` / `.sidebar-tabs-slot` / `.sidebar-footer`），插件才能稳定定位并改造布局。包裹层默认透明传递弹性，不影响原布局。终端风格插件把侧栏改成顶部横条就靠这些类名。

**官方插件示例（7 个）**
风格类 4 个（极光玻璃 / 微信风格 / 禅意纸感 / 终端风格），工具类 1 个（关键词哨兵），定制类 1 个（界面定制）。风格类证明「布局也能被插件改」，工具类证明「纯逻辑插件能订阅事件并调用能力」。

**常驻群聊模式**
成员进出不再渲染时间线提醒（`HIDDEN_EVENTS`）。事件本身仍在协议与 automation 里可见，只是不显示——微信群里没人需要看「某某加入了群聊」的刷屏。

**个人化资料**
| 项目 | 存储 | 可见范围 |
|---|---|---|
| 头像 / 昵称 / 简介 | 服务端账号数据（`UserService.UpdateUserProfile` / `UploadAvatar`） | 所有人 |
| 好友备注 | `Friend.remark`，本地 + 账号同步 | 只有你 |
| 群备注 / 群名片 / 群头像 | `kernel/room-prefs.svelte.ts`，本地 + 账号同步 | 只有你 |

显示名解析：**群名片 → 好友备注 → 账号昵称**（`kernel/display-name.ts`）。

群名片目前只影响自己的显示：Chatto 的 Room 没有 per-room display name 字段，要让成员互相看到名片得改服务端。群头像是个人偏好，压成 128px data URL 存本地，不上传。

**头像 URL 的坑**：头像在 `/assets/server/public/`，附件在 `/assets/files/`。代理与 nginx 要覆盖整个 `/assets/` 前缀，只放 `files` 会让头像 404。

**资料读取的坑**：`server.viewerUser` 是登录时的快照，改完资料不会自动更新；最新公开资料在 `server.projection.users.view(id)`（realtime 驱动）。两者合并才准。

**发送串行化**
automation 可以连续 set → press，中间只隔微任务。原来靠 `busy` 拦截会静默吞掉第二条。改成队列：立刻快照内容与附件并清空输入区，任务排队执行，单条失败不中断队列。

**更新机制**
`plugins/updates.svelte.ts` 读 GitHub Releases 公开 API，语义化比版本。桌面端按平台挑安装包（dmg/msi/AppImage），Web/PWA 提示刷新。设置 → 常规有「检查更新」。详见 UPDATE.md。

**基础功能（内核层，不等插件）**
附件、表情回应、消息搜索、通知与未读都做进官方模块，不是可选插件。

- **附件**：`plugins/attachments.ts` 走 SDK 分块校验上传拿 assetId，再随 `CreateMessage.attachmentAssetIds` 提交。输入区支持选文件与粘贴图片，单条上限 10 个；展示区分图片（缩略图 + 灯箱）与其他文件（下载）。
- **表情回应**：服务端只认反应名（`thumbsup`），不认 Unicode 字符。提交前 `emojiNameFromUnicode` 转名，显示时 `resolveEmoji` 转回字符。计数由时间线 store 经 realtime 更新。
- **搜索**：服务端要开 `[search]` 与 `[search_provider]`（已启用，内置 Bleve）。结果点击用 `jumpToMessage` 定位。
- **通知三层**：服务端通知投影（未读 / @我）、页面内桌面通知（页面开着但不在前台）、Web Push（Service Worker + VAPID，页面关掉也能收）。
- **未读判定**：通知计数只覆盖「提醒级」信号，普通群消息默认静默；所以还要读投影里 `rooms.get(id).viewerState.hasUnread`。两者合并显示，无精确计数时显示一个点。

**响应式移动端（零独立代码分支）**
移动端不是另一套前端：同一份组件 + CSS 媒体查询。窄屏（≤760px）一次只显示一栏，`ui.mobilePane` 决定显示会话列表还是聊天内容，打开会话自动切到聊天栏，头部有返回按钮。宽屏两栏并排，该状态不参与布局。输入框字号 16px 防 iOS 聚焦缩放，底部留刘海安全区。配 PWA manifest 与图标，可装到主屏。

**好友关系跨设备**
好友库纳入账号同步载荷（`contacts` 字段），换设备登录自动恢复，含私聊房间 id，可直接继续聊。落地远端时只写存储不触发变更通知，避免回环。

**注册：同一邮箱可建多个账号**
Chatto 的注册是邮箱优先，且服务端硬编码邮箱唯一约束（`IsEmailClaimed`），没有开关。邮箱被占用时它返回同样的成功文案但**不发信**，用户只能干等——这是实际踩到的坑。

ChatCraft 自己接管注册入口：`deploy/register.mjs` 提供 `POST /chatcraft-api/register`，用本机 operator API 建号（不绑验证邮箱），因此同一邮箱可对应任意多个账号，账号靠用户名区分，登录用「用户名 + 密码」。邮箱只作可选联系信息。

安全边界：operator socket 是本机 root 级接口，只在网关进程内使用、绝不暴露；对外只开放这一个建号动作，参数严格校验（用户名格式、密码长度），按真实客户端 IP 与全局双重限速，不代理任何管理操作。

注册页因此从「邮箱验证码三步」改为「用户名 + 密码一步」，建号成功后直接登录。

**账号同步（跨设备跟随账号）**
Chatto 没有通用 KV 接口，所以用「与自己的私聊」当账号私有存储：每条同步快照是一条 CEP 消息（`chatcraft.sync.snapshot`），只有自己能看，天然按账号隔离。

- 同步内容：插件安装记录（含源码与授权）、主题设置覆盖、插件本地数据（界面方案等）。
- 合并规则：整份快照带单调 `revision` + `deviceId` + `updatedAt`。远端 revision 更大则采用；相同则取更新时间较晚者。推送前先比对远端，避免覆盖别的设备的新改动。
- **分片**：单条消息体上限约 8000 字符，插件源码会让快照超限。超过 5000 字符就拆成 `chatcraft.sync.chunk` 多条，读侧按 `transferId` 重组。
- 防回环：本机自己发的消息不触发回拉（按 actorId 判断，不能只记最后一条 id——分片有多条）；落地远端快照时只写本地存储、不触发变更通知。
- 同步房间在会话列表与好友补扫里都被排除，不污染用户视图。
- 设置 → 常规显示同步状态、版本号、最近同步时间，并提供「立即同步 / 拉取远端」。

**我的插件列表**
按账号列出本机安装的插件，每行给出：
- **状态徽标**：运行中 / 已关闭 / 待授权 / 出错（`pluginStatus()` 统一判定，出错来自 worker 的 error 事件）。
- **来源**：市场下载 or 本地粘贴（`InstalledPlugin.source`）。
- **元信息**：授权进度 n/m、安装时间、更新时间。
- **按状态给操作**：运行中 → 关闭 / 重新加载；未运行 → 启用（待授权时禁用）；始终有 授权 / 卸载。卸载要二次确认。出错时多一个「清除错误」。
- **筛选**：全部 / 运行中 / 未运行，带计数。

**验证**（无头 Chrome，本地与公网各跑一遍）
基础聊天、社交（注册 → 加好友 → 接受 → 私聊 → 建群 → 改名 → 移除成员）、模块化（新增 tab / 覆盖 / 装饰 / 移动 / 隐藏 / 主题）、插件（安装 → 零授权拒绝 → 授权启用 → 沙箱 iframe → 越权拦截 → 关闭还原 → 刷新持久 → 卸载）、公网链路（登录 / WS / 收发 / 双账号实时 / 刷新保持）。

**踩到的坑**
- 首次连接 realtime 首帧 snapshot 带隐私重置，viewer 读取被丢弃，`ready()` 报「Could not load the viewer」；客户端后台重试，宿主跟着重试即可（`waitReady`）。
- device storage 恢复的注册必须先 `client.registry.init()` 再 `start()`，否则刷新掉登录。
- `@chatto/client` 的 device storage 假定一设备一会话：同浏览器多标签页登录不同账号会互相破坏，测试要用独立浏览器上下文。
- Chatto 房间级消息 `threadRootId` 传空字符串；`readThread` 只读线程，房间历史走时间线 store。
- 直接调 `StartDM` 会另开私聊；好友请求与回应沿用请求里记录的 `roomId`。
- 离线好友请求不重放，登录后串行限量补扫私聊历史（时间线 store 默认只留 10 个房间）。
- Chatto 默认只有管理员能建频道；用 `.server/grant-permissions.sh` 给 everyone 授权，管理员角色需先 `ActivatePrivilegedRoles` 提权。
- 群成员 store 增删后要主动 `refresh()`。
- 模块注册表版本号与主题 token 必须放模块级 `$state`，放类私有字段时组件 `$derived` 追踪不到。
- shadow DOM 的 html 模块用 `bind:this` + `$effect`，不要用 `{@attach}`。
- 每个模块包 `svelte:boundary`，否则一个模块抛错会中断整批更新。
- 模块 automation 节点挂内核而非 DOM，否则隐藏后无法 show。
- **插件 UI 不能整段塞进 srcdoc**：插件代码里出现 `</script`（哪怕在字符串里）会提前闭合宿主 script 标签。做法是把脚本抽出来，用 `textContent` 注入。
- Svelte 的 keyed each 不能用可能重复的值当 key（接口表里 `messages.send` 出现两次直接报 `each_key_duplicate`），改用索引。
- 插件宿主的「运行中」集合也要放响应式 state，私有 Map 变化界面不会更新。
- launchd 执行 Desktop 下的脚本会被 macOS 隐私保护拒绝（`Operation not permitted` / exit 126），启动脚本要放 `~/Servers/`。
- QQ 邮箱不支持 `+` 子地址（550 收件人不存在）；自己发给自己只进「已发送」，不进收件箱。
- 桥返回的撤销函数**不能挂 `then`**：那会让它变成 thenable，`await` 时被 Promise 机制展开成句柄字符串，插件拿到的就不是函数。用 `async` 包一层返回普通函数。
- 跨源 iframe 里 puppeteer 的坐标点击不可靠（元素在滚动容器内），测试要用 DOM `el.click()`。
- 插件面板里 `section { display:grid }` 会压过 `hidden` 属性，要显式写 `section[hidden]{display:none}`。
