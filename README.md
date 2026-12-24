# ChatCraft

开源、**一切皆插件**、AI-native 的即时通讯客户端。

> ChatCraft 之于微信，就像可编程编辑器之于记事本：聊天只是它的默认形态，界面与行为都可以被替换。

**官网**：<https://yuntan.tth-test.top/chatcraft/>　·　**在线试用**：<https://yuntan.tth-test.top/chatcraft/app/>

[功能](#功能) · [插件效果展示](#插件效果展示) · [快速开始](#快速开始) · [插件开发](#插件开发) · [文档](#文档)

---

## 它是什么

一个完整的聊天软件——账号、群聊、私聊、好友、附件、表情回应、搜索、通知、多端同步都有。但它和别的 IM 有个根本区别：

**整个界面由模块叠出来，官方 UI 和第三方插件走完全相同的接口。** 插件可以新增 tab、覆盖内置输入框、把品牌挪到页脚、隐藏任何按钮、改任意模块的尺寸与配色，甚至把会话列表从侧边搬到顶部。不是「预留几个扩展点」，是同一套机制的自然结果。

同时它按 **AI-native** 的思路设计：每个界面部件注册语义描述，自动化不靠坐标或截图，插件新增的按钮自动进入同一棵语义树。

**已实现**：页面内语义树与动作调用（`kernel.automation`），敏感输入不进树也不接受写入。
**还没做**：外部 Agent 经 MCP 接入、自带 Key 的群助手、AI 生成插件流程。这些在 DESIGN.md 里是设计，不是已交付能力。

应用与官网都默认**浅色主题**。下面这些截图全部来自真实运行的应用，不是设计稿。

---

## 官方网站

<https://yuntan.tth-test.top/chatcraft/> —— 项目介绍、设计理念、架构动图与试用入口。纯静态页，内联 SVG 动画，零构建步骤。

![官网首页](docs/screenshots/site-hero.png)

Hero 区的动图演示了核心机制：**同一条消息在三种客户端呈现三种形态**——装了插件的看到可点选卡片，没装的看到文本，终端风格插件渲染成命令行样式。

架构区有两张动图：分层数据流与插件生命周期。另有「插件生态」区块讲官方与社区分级、自助发布与评分机制。

![官网插件生态区](docs/screenshots/site-ecosystem.png)

| 分层架构 | 插件的一生 |
|---|---|
| ![分层架构](docs/screenshots/site-architecture.png) | ![插件生命周期](docs/screenshots/site-lifecycle.png) |

所有动效尊重系统的「减少动效」偏好。源码在 [site/](site/)。

---

## 插件效果展示

### 一键换风格：四套官方界面插件

同一份聊天记录，装上不同插件就是完全不同的产品。**布局也变了，不只是换色。**

#### 极光玻璃 `top.chatcraft.aurora`

半透明毛玻璃面板、背景渐变光斑、圆角消息气泡。四套配色（晨雾浅 / 紫罗兰 / 深海 / 暮色），默认浅色。光斑、模糊、气泡、圆角、侧栏宽度都能单独开关。

![极光玻璃风格](docs/screenshots/style-aurora.png)

#### 微信风格 `top.chatcraft.wechat`

浅色底、微信绿、方形头像、整行高亮的会话列表。**自己发的消息靠右绿底，别人靠左白底**——和微信一致。浅色与深色两套。

![微信风格](docs/screenshots/style-wechat.png)

#### 禅意纸感 `top.chatcraft.zen`

侧栏收窄成书架目录，**消息区居中限宽 720px** 像阅读页，衬线正文、细分隔线、弱化头像。三套配色（宣纸 / 墨黑 / 苔绿）。适合长文讨论。

![禅意纸感风格](docs/screenshots/style-zen.png)

#### 终端风格 `top.chatcraft.terminal`

等宽字体、CRT 扫描线、全方角、命令行提示符装饰。**会话列表移到顶部变成横向 tab 条**——这是真正的布局改造，不是 CSS 换皮。三套磷光配色（绿 / 琥珀 / 冰蓝）。

![终端风格](docs/screenshots/style-terminal.png)

> 四套都支持随时关掉还原。所有改动返回撤销句柄，插件停用时宿主自动全部撤回，界面回到原样。

---

### 工具型插件：关键词哨兵 `top.chatcraft.sentinel`

监听消息里的关键词，命中后记日志、弹通知，可选自动回复。逻辑全跑在 Worker 里（没有 DOM、没有网络），界面只负责配置与展示。

**规则配置**：包含 / 整词 / 正则三种匹配，可限定会话、忽略自己的消息、区分大小写。

![关键词哨兵规则配置](docs/screenshots/sentinel-rules.png)

**命中记录**：下图左侧是命中列表，右侧能看到自动回复已经发出去了。自动回复有 8 秒冷却且默认跳过自己的消息，避免自触发刷屏。

![关键词哨兵命中记录](docs/screenshots/sentinel-hits.png)

---

### 端到端加密（私聊）

**服务器只存密文。** 它没有你的口令，也没有任何私钥，所以读不了正文。

在「设置 → 端到端加密」设一个口令启用。口令与登录密码独立。

![启用端到端加密](docs/screenshots/e2ee-setup.png)

启用后本机生成 ECDH 身份密钥对，私钥被口令包裹（PBKDF2 31 万轮 + AES-GCM）。

![已解锁状态](docs/screenshots/e2ee-unlocked.png)

在私聊的会话面板开启该会话加密，双方都开启后消息真正端到端加密：

![加密私聊](docs/screenshots/e2ee-chat.png)

面板给出对方指纹与**安全码**。用另一个渠道（电话、见面）核对这串数字，一致才能排除中间人。

![安全码与指纹](docs/screenshots/e2ee-panel.png)

**怎么实现的**

| 环节 | 算法 |
|---|---|
| 身份密钥对 | ECDH P-256 |
| 会话密钥 | ECDH → HKDF-SHA256 → AES-256-GCM |
| 私钥保护 | 口令 → PBKDF2-SHA256(310k 轮) → AES-GCM |
| 跨设备 | 包裹后的私钥进账号同步快照 |

全部用浏览器原生 WebCrypto，不引第三方库。HKDF 绑定房间 id 与双方指纹，所以不同房间密钥不同。每条消息独立随机 IV。

**换设备**：新设备登录同一账号会自动拿到身份（处于锁定态），输口令即可解开并读到全部加密历史。这条有专门的端到端测试。

**已有插件的适配**

加密后插件读到的是密文，依赖明文的功能会失效。内核给了 `chatcraft.e2eeStatus(roomId)` 让插件主动判断（只回元信息，不给密钥也不给明文）。

| 插件 | 加密会话里的行为 |
|---|---|
| 关键词哨兵 | 跳过匹配避免假命中，写提示 + 弹通知 + 面板横幅说明原因 |
| 群投票 | 拒绝发起并说明原因；中途开启加密的已有投票标注「之后的投票收不到了」 |
| 风格类 ×4 + 界面定制 | 只改 CSS，不读正文，不受影响 |

![哨兵在加密会话里的提示](docs/screenshots/e2ee-sentinel-adapt.png)

原则是**明确说出来，不静默跳过**——否则用户会以为插件坏了。

**做不到什么**（UI 里也写明了）

- **没有前向保密**：每会话一把固定密钥。Signal 级别需要双棘轮，不在本版范围。
- **公钥经服务器分发**：所以必须核对指纹或安全码，否则无法排除中间人。
- **群聊不支持**：成员进出要轮换密钥，本版只做私聊。
- **附件不加密**：仍走服务端资产存储。加密会话里请避免发敏感文件。
- **口令丢了就没了**：没有找回后门——这是 E2EE 的代价，不是缺陷。
- 加密会话里**服务端搜索与通知预览失效**（服务器只有密文）。

---

### 账号自服务：修改密码

设置 → 我的资料，填当前密码与新密码即可。

![修改密码](docs/screenshots/password-form.png)

本地先校验长度、两次一致、与原密码不同；服务端再核实当前密码。

![改密成功](docs/screenshots/password-done.png)

**改完本机自动用新密码重新登录**——因为 Chatto 改密会吊销所有会话（含当前设备）。其他设备需要手动重新登录。

密码输入框标记为敏感：语义树里不带值、不接受自动化写入，AI 与插件都拿不到。

---

### 音视频通话

群里可以直接发起通话，支持麦克风、摄像头、屏幕共享。

![通话中](docs/screenshots/call-two-peers.png)

**分两层**：信令与鉴权走 Chatto（谁在通话、能不能进、下发媒体票据），媒体传输走 **LiveKit SFU**（WebRTC）。

**通话默认端到端加密**：服务端下发密钥，媒体帧在本地加密后才上行，SFU 只转密文。浏览器不支持时降级为不加密，界面如实显示「未加密」而不是假装安全。

**插件可接管**：`calls` 能力（高风险）开放发起/加入/开关设备/读参与者状态，但拿不到媒体流本身、token 或密钥。想换通话界面就 `replaces` 掉 `core.callbar`；做通话字幕、录音提示、来电铃声都可以包装 `calls.*`。

**线上已可用**：<https://yuntan.tth-test.top/chatcraft/app/> 里直接就能打电话，端到端加密开着。

**自建要额外跑一个 LiveKit 服务器**，见 [deploy/LIVEKIT.md](deploy/LIVEKIT.md)。三个要点：

- **LiveKit 必须在公网**：媒体走 UDP，SSH 隧道只转 TCP，藏在本机靠隧道暴露行不通。
- **公网 https 必须 wss**：`ws://` 会被浏览器按混合内容拦掉。
- **媒体端口要放行**：UDP 50000-50200 与 TCP 7881，云安全组和服务器防火墙两处都要开。信令通了不代表能通话。

---

### 新用户看到什么

站点公告与公共大厅是服务端塞给所有人的，不是用户自己建的会话。它们归到**「系统」分区，默认折叠**——新用户进来列表是干净的。

| 默认收起 | 展开后 |
|---|---|
| ![系统会话收起](docs/screenshots/system-rooms-collapsed.png) | ![系统会话展开](docs/screenshots/system-rooms-expanded.png) |

收起时若有未读，标题上会显示汇总徽标，不会漏掉公告。展开后每条带「公告」「大厅」标签。自己建的群仍在「群聊」分区。

折叠状态记在本机，刷新后保留。

---

### 群可见性：公开 / 私密 / 隐秘

建群时选一级，之后在群管理面板随时可改。

![建群选可见性](docs/screenshots/visibility-create.png)

| 级别 | 谁能看到 | 谁能加入 |
|---|---|---|
| **公开群** | 所有人（「发现群」列表里） | 任何人直接加入 |
| **私人群** | 不在列表里 | 知道群号或邀请链接的人 |
| **隐秘群** | 不在列表里 | 只有受邀或被拉进去的人 |

群管理面板给出群号与邀请链接，一键复制；级别随时切换。

![群管理面板](docs/screenshots/visibility-panel.png)

「发现群」只列公开群，另有输入框凭群号加入私密群。

![发现群](docs/screenshots/visibility-discover.png)

**怎么实现的**：Chatto 没有可见性字段，但它的权限系统支持**房间级**决策——用 `room.list` 与 `room.join` 两个权限的组合就能表达三级。成员不受限制影响，已在群里的人照常收发。

写权限走网关代理 `/chatcraft-api/room-permission`：服务端先核实调用者是该群成员，再用服务端凭据设置**房间级**权限。作用域写死 ROOM、权限走白名单，客户端无法指定分组或实例级作用域。

> 为什么不让客户端直接改？因为 Chatto 的管理接口用 `room.manage` 鉴权，而给普通用户授**分组级** `room.manage` 会让任何人改掉整个分组的权限。这个坑我们踩过并修了，详见 DESIGN.md。

---

### 工具型插件：群投票 `top.chatcraft.poll`

群里发起可点选的投票。**装了插件的成员看到卡片，没装的看到题目文本**——这正是「语义在协议层统一，表现由接收端决定」。

发起后群里出现一张卡片，带实时票数与百分比进度条：

![群投票发起](docs/screenshots/poll-created.png)

别人点选后，所有人立刻看到更新的票数：

![群投票实时统计](docs/screenshots/poll-tally.png)

参与者视角：自己投的项高亮，多选可勾选后提交，也能撤票。

![群投票参与视角](docs/screenshots/poll-voted.png)

**没装插件的人**看到的是人类可读的题目与选项列表，技术载荷默认折叠：

![未装插件的兜底呈现](docs/screenshots/poll-fallback.png)

侧边栏有发起面板：填问题、加选项、选单选/多选、匿名、截止时间。

![投票发起面板](docs/screenshots/poll-panel.png)

**能力清单**：单选 / 多选（最多 N 项）、匿名、截止时间、随时改票或撤票、发起人提前结束、结束后锁定结果、实时百分比。

**怎么实现的**：三种 CEP 信封承载于普通消息体——

| type | 含义 |
|---|---|
| `top.chatcraft.poll.create` | 发起，payload 是完整题目定义 |
| `top.chatcraft.poll.vote` | 投票，payload 只带 pollId + 选项下标 |
| `top.chatcraft.poll.close` | 发起人提前结束 |

**统计靠重放消息历史，没有服务端状态。** 好处是换设备、后进群的人也能算出完整票数。票与结束消息声明为 `hiddenTypes`，参与统计但不在时间线占位，所以不会刷屏。

> 匿名只影响展示：原始投票消息里仍带作者 id。要真匿名需要服务端支持盲计票。

---

### 插件设置在哪

**设置 → 插件 → 点开对应插件**。设置面板和授权范围放在一起，不占侧边栏一级导航。

![插件设置在详情里](docs/screenshots/plugin-settings.png)

侧边栏只有「会话」「好友」——装多少插件都不会变多。

写插件时用 `slot: 'plugin.settings'`。确实要做主导航（比如一个独立收件箱视图）才显式声明 `topLevel: true` 上侧边栏。老代码写 `sidebar.tab` 但没声明 `topLevel` 的会被自动归位，不会挤占导航。

---

### 插件市场：官方与社区分级

![插件市场](docs/screenshots/market-list.png)

**分级**：官方插件由项目维护；社区插件由用户上传、未经审核，卡片上有明确标记。

**每个条目显示**：版本号、五星评分与评分人数、安装次数、评论数、分类、标签、作者。

**谁都能上传**：任何登录用户都能发布，不需要审核或白名单。非官方插件带 `@作者名` 标签并标注未经审核。

**id 必须唯一**：上传返回 403 的唯一原因是 id 已被别人占用——最常见的是照抄文档里的 `com.example.*`。换成 `com.yourname.xxx`。表单边填边预检，也可调 `GET /market/check-id?id=...`。

**筛选与搜索**：按来源（全部/官方/社区）、按分类（界面/工具/AI 功能/协议扩展/集成/其他）、关键词搜索（名称、id、说明、标签、作者都参与匹配），四种排序（最多安装/评分最高/最近更新/名称）。

![只看社区](docs/screenshots/market-community.png)

![按分类筛选](docs/screenshots/market-category.png)

**详情页**：截图灯箱、详细说明、权限清单、评分分布条、评论区。

![插件详情](docs/screenshots/market-detail.png)

一人一分可改（覆盖而非累加）；评论只能删自己的；作者可下架自己的插件。

![评分与评论](docs/screenshots/market-reviews.png)

**上传插件**：填 id、名称、版本、功能说明、分类、标签、权限清单，传代码与截图。

![上传表单](docs/screenshots/market-upload.png)

必填项都有校验：id 必须反向域名格式且不能占用官方命名空间，版本必须 `x.y.z`，说明 10~600 字，至少一张截图（自动缩到长边 1280 转 JPEG）。同一 id 只有原作者能更新。

> 服务端只存储与分发，**不执行任何用户代码**。执行发生在客户端沙箱里，受逐项能力授权约束。

---

### 官方示例插件

浏览、一键下载安装、sha256 校验、热加载。启用前需要的权限会一并授予，之后可随时改授权或关闭。

> sha256 挡的是传输损坏与内容被换掉，**不是发布者签名**——它不能证明谁发布的。换包后旧授权会被清空，需重新确认。

![官方插件市场](docs/screenshots/market.png)

### 我的插件列表

按账号列出本机安装的插件：状态徽标（运行中 / 已关闭 / 待授权 / 出错）、来源（市场 / 本地）、授权进度、安装时间。按状态给出可用操作，卸载需二次确认。

![插件列表](docs/screenshots/plugin-list.png)

---

### 移动端：同一份前端，零独立分支

窄屏靠 CSS 媒体查询变成一次一栏（列表 ⇄ 聊天），带返回按钮。没有独立的移动端代码。配 PWA manifest，可装到主屏。

| 会话列表 | 聊天内容 |
|---|---|
| ![移动端会话列表](docs/screenshots/mobile-list.png) | ![移动端聊天](docs/screenshots/mobile-chat.png) |

---

### 个人化资料

头像、昵称、简介存服务端，所有人可见；好友备注、群备注、群名片、群头像是个人视角，随账号同步。显示名解析顺序：**群名片 → 好友备注 → 账号昵称**。

![个人资料设置](docs/screenshots/profile.png)

---

### 客户端独有能力

网页版与客户端跑同一份代码，但客户端多了原生通知、托盘常驻、真实角标、开机自启，以及**本地文件目录**。在网页版打开「设置 → 客户端」会看到这张对比表：

![客户端能力对比](docs/screenshots/client-web.png)

| 能力 | 网页版 | 客户端 |
|---|---|---|
| 页面开着时通知 | ✅ | ✅ |
| **关掉窗口后收消息** | 需 Web Push | ✅ 托盘常驻直接收 |
| 系统级通知 | 浏览器代理 | ✅ 原生 |
| **Dock / 任务栏角标** | 只能改标题 | ✅ 真实数字 |
| 开机自启 / 单实例 | ❌ | ✅ |
| **本地文件目录** | ❌ | ✅ 自选路径读写 |

本地目录的授权模型：插件声明用途标签 → **弹系统对话框让用户自己选路径** → 记录授权 → 读写严格限制在该目录内。路径校验挡 `..` 与符号链接逃逸，有 Rust 单元测试覆盖。详见 [CLIENT.md](CLIENT.md)。

---

## 功能

### 聊天基础

- 群聊与私聊、好友请求与备注、建群与成员管理
- **会话列表只显示已加入的群**；「发现群」入口可主动加入其他群
- **系统会话单独分区且默认折叠**：站点公告与公共大厅不混进「群聊」，新用户列表干净；收起时有未读会在标题上提示
- **建群可选三级可见性**：公开群（人人可见可加入）、私人群（凭群号或邀请链接加入）、隐秘群（只有受邀成员能进）
- **修改密码**：设置 → 我的资料，验当前密码后改；本机自动用新密码重登，其他设备需重新登录
- **端到端加密（私聊）**：ECDH + AES-256-GCM，服务器只存密文；口令保护私钥，换设备输口令即可读历史
- **附件**：选文件或直接粘贴图片，单条最多 10 个；图片有缩略图与灯箱，其他文件可下载
- **表情回应**：消息下方快捷栏，点已有回应可取消
- **消息搜索**：全站或限当前会话，点结果跳到那条消息
- **通知三层**：未读徽标（@我 高亮）、桌面通知、Web Push
- **常驻群聊模式**：成员进出不刷屏，像微信群一样安静

### 跨设备同步

安装记录（含插件源码与授权）、主题设置、插件数据、好友库、群偏好都随账号走。换设备登录同一账号自动恢复，不用重新下载插件。聊天记录本身就在服务端（正文落盘加密）。

### 插件系统

- 逻辑跑在 Worker（禁网），界面跑在 sandboxed iframe
- 逐项能力授权，每次调用都校验并记审计日志
- 随时启用 / 关闭 / 热加载 / 卸载，关闭即撤销全部改动
- 官方市场：一键安装，sha256 校验

---

## 快速开始

### 只跑前端（连已有服务器）

```bash
cd app
npm install
npm run dev            # http://127.0.0.1:5173
```

登录页填服务器地址即可。公网体验地址已内置为默认值。

线上路径：`/chatcraft/` 是官网，`/chatcraft/app/` 是应用。

### 跑一套自己的服务端

后端用 [Chatto](https://chatto.chat) 官方 server，不自研。

```bash
mkdir -p .server && cd .server
./chatto config init -c chatto.toml     # 按提示填 domain、SMTP 等
./chatto run -c chatto.toml

cd ../app && npm install && npm run dev
```

需要开启的配置（都在 `chatto.toml`）：

```toml
[search]
enabled = true              # 消息搜索

[search_provider]
enabled = true              # 内置 Bleve 索引

[push]
enabled = true              # Web Push
vapid_public_key = '...'    # openssl ecparam -name prime256v1 -genkey
vapid_private_key = '...'
vapid_subject = 'mailto:you@example.com'

[webserver]
allowed_origins = ['https://your.domain', 'http://127.0.0.1:5173']
```

`allowed_origins` 很关键：附件与头像的签名 URL 必须与页面同源，否则浏览器会按 ORB 拦掉。

### 注册说明

Chatto 原生注册是邮箱优先且邮箱唯一。ChatCraft 自己接管了注册入口（`deploy/register.mjs`，用 operator API 建号），所以**同一邮箱可以注册多个账号**，注册只需用户名 + 密码一步。

### 构建桌面应用

```bash
cd app
npm run build
npx tauri build          # 产物在 src-tauri/target/release/bundle/
```

需要 Rust 工具链。

### 部署到服务器

```bash
./deploy/publish.sh              # 构建前端并校验线上
./deploy/publish.sh --nginx      # 顺带更新 nginx 片段
```

详见 [deploy/README.md](deploy/README.md)。

---

## 插件开发

应用内「设置 → 高级」有完整文档，也可以直接看 [PLUGIN-DEV.md](PLUGIN-DEV.md)。

最小例子：

```js
// manifest
{ "id": "com.example.hello", "name": "你好", "version": "1.0.0",
  "permissions": ["ui.modules"] }

// worker
chatcraft.modules.register({
  id: 'com.example.hello.tab',
  slot: 'sidebar.tab',
  title: '你好'
});
```

装进去就会出现一个新 tab。想覆盖内置输入框？把 `replaces: ['core.composer']` 加上就行。

想改整体风格？四套官方风格插件都是同一个套路：

```js
await chatcraft.theme.contribute({ '--cc-accent': '#07c160', /* ... */ });
await chatcraft.modules.decorate('core.layout', { css: '/* 任意全局样式 */' });
await chatcraft.modules.resize('core.sidebar', { width: '300px' });
```

源码在 [market/plugins/](market/plugins/)，可以直接照着改。

---

## 目录结构

```
app/                  前端（Vite + Svelte 5 + TypeScript）
  src/kernel/         内核：事件总线、服务表、模块注册表、能力授权、同步、外壳桥
  src/plugins/        官方插件：transport / rooms / messages / contacts /
                      attachments / reactions / search / notifications /
                      profile / localdata / updates
  src/ui/             官方 UI 模块（和第三方插件地位平等）
  src/ui/settings/    设置页：资料 / 常规 / 客户端 / 市场 / 插件 / 高级
  src-tauri/          桌面壳（原生通知、托盘、本地目录）
  public/             PWA manifest、图标、Service Worker
site/                 官方网站（静态页 + SVG 动图，挂在 /chatcraft/）
market/               插件市场（7 个官方示例 + 社区上传服务）
deploy/               网关、nginx 片段、部署脚本
docs/screenshots/     本文档用到的截图
```

## 文档

| 文档 | 内容 |
|---|---|
| [DESIGN.md](DESIGN.md) | 设计文档、实现现状、踩坑清单 |
| [PLUGIN-DEV.md](PLUGIN-DEV.md) | 插件开发文档（与应用内「设置 → 高级」同源） |
| [CLIENT.md](CLIENT.md) | 客户端原生能力与本地目录授权模型 |
| [UPDATE.md](UPDATE.md) | 更新机制与发版流程 |
| [market/README.md](market/README.md) | 官方插件一览与上架方式 |
| [deploy/README.md](deploy/README.md) | 部署链路与密钥配置 |

## 更新

**目前不发布预编译包**（未做代码签名与公证），客户端请按 [CLIENT.md](CLIENT.md) 自行构建。

更新检查读 GitHub Releases / tags：

- **桌面端**：应用内「设置 → 常规 → 检查更新」，比对版本号并给出标签页链接。没有 Release 时回退到最新 tag。
- **移动端 / PWA**：Service Worker 检测新版本后提示刷新
- **Web**：部署方更新静态文件即可

## 设计取舍

几个明确的「不做」：

- **不自研服务端**——Chatto 已经把实时同步、权限、资产存储做好了
- **不做微信/QQ 桥接**——协议与合规成本远超收益
- **底层驱动与通信协议不对插件开放**——插件看到的是语义（会话、消息、成员），不是实现

以及几个已知限制：

- **群名片目前只影响自己的显示**。要让群成员互相看到名片，需要服务端支持 per-room display name，Chatto 的 Room 没有这个字段。
- **端到端加密只覆盖私聊正文**。群聊与附件仍是明文；加密私聊需双方开启并核对安全码。
- **账号同步借「与自己的私聊」承载快照**，因为 Chatto 没有通用 KV 接口。会在该房间留下系统消息（已从会话列表隐藏）。
- **移动端原生壳工程还没建**，目前走 PWA。命令层对 iOS/Android 同样可用，出包需要各平台签名证书。
- 线程 UI、消息编辑/撤回 UI 还没接（SDK 已支持）。
- **sha256 校验不是发布者签名**。它能挡传输损坏与内容被换掉，但不能证明「谁发布的」。制品签名与撤销机制还没做。
- **社区插件没有人工审核**。卡片上明确标注「未经审核」，安装前请自己看权限清单。
- **传输层只有一套实现**（Chatto）。可替换是设计目标，但还没有第二个适配器来证明它。
- **AI 只到页面内语义树**。外部 MCP 接入、自带 Key 助手、AI 生成插件流程都还在设计阶段。
- **在线试用依赖本机服务与 SSH 隧道**，不是高可用部署。要稳定自建请按 deploy/README.md 自己起服务。
- **音视频需要额外的 LiveKit 服务器**（线上已配好可用）。自建时公网 https 下必须配 wss 反代与 UDP 端口放行。
- **通话没配 TURN**，对称 NAT 或严格企业防火墙下可能连不通。
- **通话不录制不落盘**。想做录音要自己写插件，且必须明确告知参与者。
- **LiveKit 是单节点**，多人大会话需要多节点 + Redis。

## 技术栈

运行时三个包：`@chatto/client`、`svelte`、`livekit-client`。

前两个是基础。`livekit-client` 只为音视频通话，**动态 import——不通话就不加载**。加它是接 LiveKit SFU 的代价，换来了多人稳定与现成的通话 E2EE，比自己写 P2P 信令划算。

- 前端：Svelte 5（runes）+ TypeScript + Vite
- 桌面：Tauri 2（notification / dialog / autostart / single-instance）
- 后端：Chatto 0.6.1（Go，嵌入式 NATS JetStream）
- 测试：21 套 puppeteer 端到端脚本 + 7 个 Rust 单元测试 + 密码学单元测试

## 许可

MIT
