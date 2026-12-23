# ChatCraft

开源、**一切皆插件**、AI-native 的即时通讯客户端。

> ChatCraft 之于微信，就像可编程编辑器之于记事本：聊天只是它的默认形态，界面与行为都可以被替换。

**在线体验**：<https://yuntan.tth-test.top/chatcraft/>

---

## 它是什么

一个完整的聊天软件——账号、群聊、私聊、好友、附件、表情回应、搜索、通知、多端同步都有。但它和别的 IM 有个根本区别：

**整个界面由模块叠出来，官方 UI 和第三方插件走完全相同的接口。** 插件可以新增 tab、覆盖内置输入框、把品牌挪到页脚、隐藏任何按钮、改任意模块的尺寸与配色。不是「预留几个扩展点」，是同一套机制的自然结果。

同时它是 **AI-native**：每个界面部件注册语义描述，AI 看到的语义树和 MCP 工具出自同一份声明。插件新增的按钮自动进入 AI 可控范围，不需要为每个插件单独写适配。

## 功能

### 聊天基础

- 群聊与私聊、好友请求与备注、建群与成员管理
- **附件**：选文件或直接粘贴图片，单条最多 10 个；图片有缩略图与灯箱，其他文件可下载
- **表情回应**：消息下方快捷栏，点已有回应可取消
- **消息搜索**：全站或限当前会话，点结果跳到那条消息
- **通知三层**：未读徽标（@我 高亮）、桌面通知、Web Push（关掉页面也能收）
- **常驻群聊模式**：成员进出不刷屏，像微信群一样安静

### 个人化

| 项目 | 存在哪 | 谁能看到 |
|---|---|---|
| 头像、昵称、简介 | 服务端账号数据 | 所有人 |
| 好友备注 | 本地 + 账号同步 | 只有你 |
| 群备注 | 本地 + 账号同步 | 只有你 |
| 群名片 | 本地 + 账号同步 | 只有你（见下方说明） |
| 群头像 | 本地 + 账号同步 | 只有你 |

显示名解析顺序：**群名片 → 好友备注 → 账号昵称**。

### 跨设备同步

安装记录（含插件源码与授权）、主题设置、插件数据、好友库、群偏好都随账号走。换设备登录同一账号自动恢复，不用重新下载插件。

聊天记录本身就在服务端（正文落盘加密）。

### 插件系统

- 逻辑跑在 Worker（禁网），界面跑在 sandboxed iframe
- 逐项能力授权，每次调用都校验并记审计日志
- 随时启用 / 关闭 / 热加载 / 卸载，关闭即撤销全部改动
- **官方插件市场**：一键下载安装，sha256 校验

**官方示例插件（6 个）**

风格类四套，布局各不相同，都能随时关掉还原：

| 插件 | 特点 |
|---|---|
| 极光玻璃 | 毛玻璃面板、背景光斑、圆角气泡；三套配色 |
| 微信风格 | 浅色 + 微信绿，自己的消息靠右绿底、别人靠左白底 |
| 禅意纸感 | 衬线正文，侧栏收窄成书架，消息区居中限宽 720px |
| 终端风格 | 等宽 + CRT 扫描线，会话列表移到顶部变横向 tab 条 |

工具类一个：**关键词哨兵**——监听关键词（包含/整词/正则），命中记日志、弹通知、可选自动回复（8 秒冷却防自触发）。

定制类一个：**界面定制**——手动调各模块位置、大小、颜色，存命名方案。

详见 [market/README.md](market/README.md)。

### 客户端独有能力

网页版与客户端跑同一份代码，但客户端多了这些（设置 → **客户端**）：

- **原生系统通知**：窗口隐藏或在后台都能弹
- **托盘常驻**：关窗不退出，继续收消息；左键唤出、右键菜单退出
- **Dock / 任务栏角标**：真实未读数，不是改标题
- **开机自启**、**单实例**
- **本地数据目录**：自己指定一个路径，聊天导出与插件缓存落到本机磁盘。路径必须由你在系统对话框里选定，可随时撤销；读写严格限制在该目录内（挡 `..` 与符号链接逃逸，有 Rust 单元测试覆盖）

详见 [CLIENT.md](CLIENT.md)。

### 多端

**同一份前端代码，没有独立的移动端分支。** 窄屏靠 CSS 媒体查询变成一次一栏（列表 ⇄ 聊天），带返回按钮；宽屏两栏并排。配 PWA manifest，可装到主屏。桌面端是 Tauri 壳，装的也是同一份页面。

## 快速开始

### 只跑前端（连已有服务器）

```bash
cd app
npm install
npm run dev            # http://127.0.0.1:5173
```

登录页填服务器地址即可。公网体验地址已内置为默认值。

### 跑一套自己的服务端

后端用 [Chatto](https://chatto.chat) 官方 server，不自研。

```bash
# 1. 下载 Chatto 二进制放到 .server/，生成配置
mkdir -p .server && cd .server
./chatto config init -c chatto.toml     # 按提示填 domain、SMTP 等

# 2. 启动
./chatto run -c chatto.toml

# 3. 另开终端跑前端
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

不想用这个入口的话，直接用 Chatto 原生注册或 `chatto operator user create` 也行。

### 部署到服务器

```bash
./deploy/publish.sh              # 构建前端并校验线上
./deploy/publish.sh --nginx      # 顺带更新 nginx 片段
```

需要先在 `~/.ssh/config` 配好服务器别名，或用 `CC_HOST` / `CC_KEY` 覆盖。详见 [deploy/README.md](deploy/README.md)。

### 构建桌面应用

```bash
cd app
npm run build
npx tauri build          # 产物在 src-tauri/target/release/bundle/
```

需要 Rust 工具链。

## 目录结构

```
app/                  前端（Vite + Svelte 5 + TypeScript）
  src/kernel/         内核：事件总线、服务表、模块注册表、能力授权、同步
  src/plugins/        官方插件：transport / rooms / messages / contacts /
                      attachments / reactions / search / notifications / profile
  src/ui/             官方 UI 模块（和第三方插件地位平等）
  src/ui/settings/    设置页：资料 / 常规 / 市场 / 插件 / 高级（开发文档）
  src-tauri/          桌面壳
  public/             PWA manifest、图标、Service Worker
market/               官方插件市场（只读服务 + 插件包）
deploy/               网关、nginx 片段、部署脚本
DESIGN.md             设计文档与实现现状
PLUGIN-DEV.md         插件开发文档（与应用内「设置 → 高级」同源）
```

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

## 更新

客户端与移动端都从 GitHub Releases 取新版本：

- **桌面端**：应用内「设置 → 常规 → 检查更新」，比对最新 release 版本号，给出下载链接
- **移动端 / PWA**：Service Worker 检测新版本后提示刷新
- **Web**：部署方更新静态文件即可

详见 [UPDATE.md](UPDATE.md)。

## 设计取舍

几个明确的「不做」：

- **不自研服务端**——Chatto 已经把实时同步、权限、资产存储做好了
- **不做微信/QQ 桥接**——协议与合规成本远超收益
- **底层驱动与通信协议不对插件开放**——插件看到的是语义（会话、消息、成员），不是实现

以及几个已知限制：

- **群名片目前只影响自己的显示**。要让群成员互相看到名片，需要服务端支持 per-room display name，Chatto 的 Room 没有这个字段。
- **没有端到端加密**。服务端落盘加密不等于 E2EE，服务器能看到明文。
- **账号同步借「与自己的私聊」承载快照**，因为 Chatto 没有通用 KV 接口。会在该房间留下系统消息（已从会话列表隐藏）。
- 线程 UI、消息编辑/撤回 UI 还没接（SDK 已支持）。

## 技术栈

运行时只依赖两个包：`@chatto/client` 和 `svelte`。

- 前端：Svelte 5（runes）+ TypeScript + Vite
- 桌面：Tauri 2
- 后端：Chatto 0.6.1（Go，嵌入式 NATS JetStream）
- 测试：puppeteer-core 驱动的端到端脚本

## 许可

MIT
