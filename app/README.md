# ChatCraft 基础版

**已上线**：<https://yuntan.tth-test.top/chatcraft/>（服务在本机，远程 nginx + SSH 反向隧道做入口，见 [../deploy/README.md](../deploy/README.md)）。
设计见 [../DESIGN.md](../DESIGN.md)。

## 功能

- **账号**：注册（用户名 + 密码，一步完成；**同一邮箱可注册多个账号**）、密码登录、会话恢复、退出。
- **会话**：群聊与私聊分栏，实时收发，消息时间线。
- **好友**：按用户名搜索、发送好友请求、接受 / 拒绝、备注、屏蔽、删除；点好友直接私聊。
- **群**：新建群并邀请好友、群名称与简介、成员列表、邀请成员、移除成员、退出群。
- **CEP 信封**：消息体里的 `chatcraft` 块按本地渲染器呈现（好友请求卡片、结构化 JSON 视图），fallback 文本始终可见。
- **模块化界面**：所有内容都是模块，插件加载 = 往槽位里加模块或改已有模块（见下）。
- **第三方插件**：设置 → 插件市场一键下载安装，或粘贴代码安装。逻辑在 Worker、界面在沙箱 iframe，都只能通过 `chatcraft` 桥调用宿主。
- **我的插件列表**：按账号列出本机安装的插件，显示状态（运行中 / 已关闭 / 待授权 / 出错）、来源（市场 / 本地）、授权进度与安装时间；按状态给出可用操作（启用 / 关闭 / 重新加载 / 授权 / 卸载），卸载需二次确认，可按状态筛选。
- **账号同步**：插件安装记录（含源码与授权）、主题设置、插件数据、**好友库**随账号走。换设备登录同一账号自动恢复，无需重新下载。设置 → 常规可看同步状态并手动同步。
- **附件**：选文件或直接粘贴图片，单条最多 10 个；图片有缩略图与灯箱，其他文件可下载。
- **表情回应**：消息下方快捷栏，点已有回应可取消。
- **消息搜索**：房间头部放大镜，可全站或限当前会话，点结果跳到那条消息。
- **通知**：未读徽标（含 @我 高亮）、页面内桌面通知、Web Push（关掉页面也能收，设置 → 常规开启）。
- **移动端**：同一份前端 + 响应式布局，窄屏一次一栏（列表 ⇄ 聊天），带返回按钮；PWA 可装到主屏。
- **开发文档**：设置 → 高级，讲清插件能做什么、用哪些接口；底层驱动与通信协议不对外暴露。
- **AI / 自动化入口**：每个部件与每个模块都注册 automation 节点，语义树与调用都在 `window.__chatcraft`。

## 界面模块化

界面不是写死的组件树，而是一棵由模块叠出来的槽位树：

```
root ─ core.root（按登录状态选 auth.form 或 app）
app ─ core.layout
  ├─ sidebar ─ core.sidebar
  │    ├─ sidebar.header   core.brand
  │    ├─ sidebar.actions  core.action.new-group / core.action.add-friend
  │    ├─ sidebar.tabs     core.tabs（把 sidebar.tab 里的模块当 tab）
  │    │                   └─ sidebar.tab  core.tab.rooms / core.tab.friends
  │    └─ sidebar.footer   （空）
  ├─ main ─ core.room
  │    ├─ room.header  core.room-title / core.room-manage-toggle
  │    ├─ room.body    core.message-list / core.composer
  │    └─ room.side    core.room-manage
  └─ overlay  core.dialog.add-friend / core.dialog.new-group
auth.form  core.auth.login / core.auth.register
```

模块 = id + 槽位 + 顺序 + 渲染方式。渲染方式三种：内置组件（Svelte）、`iframe`（插件沙箱 UI）、`html`（渲染进 shadow DOM）。模块可以带 `when`（显示条件）、`replaces`（覆盖谁）、`tokens`（局部主题变量）、`class`。

```js
const k = window.__chatcraft;

// 新增一个 tab
k.modules.register({
  id: 'com.example.notes',
  slot: 'sidebar.tab',
  title: '笔记',
  order: 20,
  render: { kind: 'html', html: '<p>我的笔记</p>' }
});

// 覆盖内置输入框
k.modules.register({
  id: 'com.example.composer',
  slot: 'room.body',
  order: 10,
  replaces: ['core.composer'],
  render: { kind: 'html', html: '<p>插件输入框</p>' }
});

// 装饰、移动、隐藏
k.modules.decorate('core.message-list', {
  class: 'boxed',
  tokens: { '--cc-accent': '#ff0000' },
  css: '.message { outline: 1px solid red; }'
});
k.modules.move('core.brand', 'sidebar.footer');
k.modules.hide('core.action.new-group');

// 样式调整走主题 token
k.theme.set('--cc-accent', '#00ff00');
k.theme.reset();
```

每个模块都有一个 automation 节点 `module:<id>`，动作是 `hide` / `show` / `move`，所以 AI 和外部脚本也能增删改模块。模块渲染出错只影响它自己（`svelte:boundary` 隔离）。

## 第三方插件

一个插件三部分：manifest（JSON）、worker（逻辑，可选）、ui（界面，可选）。在「设置 → 插件」粘贴或从文件读入。

```json
{
  "id": "com.example.hello",
  "name": "示例插件",
  "version": "1.0.0",
  "permissions": ["ui.modules", "messages.read", "storage"]
}
```

worker 与 ui 里都能直接用 `chatcraft`：

```js
// worker：新增一个 tab
chatcraft.modules.register({ id: 'com.example.hello.tab', slot: 'sidebar.tab', title: '你好', order: 30 });

// ui：拿到宿主给的上下文后自己画
chatcraft.onInit((context) => { /* context.slot */ chatcraft.resize(document.body.scrollHeight); });
```

**能力表**（manifest 申请 → 用户逐项授予 → 网关逐次校验 + 审计）：

| 能力 | 能做的事 | 风险 |
|---|---|---|
| `ui.modules` | 增删改界面模块（含新增 tab） | 中 |
| `ui.renderers` | 自定义消息呈现 | 中 |
| `ui.theme` | 贡献或修改主题变量 | 低 |
| `ui.automation` | 注册自动化节点 | 低 |
| `messages.read` | 订阅消息事件 | 高 |
| `messages.send` | 发消息、发起私聊 | 高 |
| `rooms.read` | 订阅房间事件、读会话与成员 | 中 |
| `rooms.manage` | 建群、改名、邀请与移除成员 | 高 |
| `contacts.read` | 读好友、搜索用户 | 中 |
| `storage` | 插件自己的本地存储 | 低 |

允许部分授权：只给 `ui.modules`、不给 `messages.read` 是正常用法，未授权的调用会被网关拒绝并记入审计。

**安全边界**：Worker 里禁掉 fetch / XHR / WebSocket / importScripts；UI 在 `sandbox="allow-scripts"` 的 srcdoc iframe 里，CSP `default-src 'none'`。插件拿不到宿主对象、网络、底层驱动与通信协议。模块 id 必须带插件前缀，渲染错误只影响自己。

**生命周期**：启用创建沙箱；关闭销毁沙箱并撤销全部贡献（模块、渲染器、订阅、主题），界面回到没装过的样子；重新加载按当前源码重建，不用刷新页面。列表与授权按账号保存。

完整接口见应用内「设置 → 高级」。

## 运行

```sh
# 1. Chatto 服务器（v0.6.1，在 ../.server）
cd ../.server
python3 fake-smtp.py 2525 &        # 本地开发用的假 SMTP：注册验证码会写到 /tmp/cc-mail
./chatto run -c chatto.toml       # http://localhost:4000

# 2. 前端
cd ../app && npm install && npm run dev   # http://127.0.0.1:5173

# 3. mac 应用（可选）
cd ../app && npx tauri build      # 产物在 src-tauri/target/release/bundle/
```

本地测试账号自行创建（见下文「跑起来」）；端到端脚本每次会新建临时账号并在结束时删除。

### 服务器需要的两项配置

1. **SMTP**（注册验证码）。`chatto.toml` 的 `[smtp]` 已指向 `127.0.0.1:2525` 并配合 `fake-smtp.py`；
   真实部署请改成自己的 SMTP。验证码从 `/tmp/cc-mail/*.eml` 里读。
2. **建群与管理群的权限**。Chatto 默认只有管理员能创建频道房间，执行一次：

   ```sh
   cd ../.server && ADMIN_LOGIN=<你的用户名> ADMIN_PASSWORD='<你的密码>' ./grant-permissions.sh
   ```

   它给 `everyone` 角色授予 `room.create`（服务器作用域）以及 Lobby 分组内的
   `room.manage / room.invite / room.remove-member / room.join / room.list`。
   需要一个管理员账号；管理员角色的权限要先激活（脚本里已做）。

新建用户：`./chatto operator user create --login <名字> --password-stdin`（`chatto.toml` 已启用 `[operator_api]`）。

## 结构

```
src/kernel/         内核：只有机制
  events.ts         事件总线：append-only 日志、订阅、拦截与否决
  services.ts       服务表：提供 / 覆盖（replaces）/ 包装（wraps）/ call()
  plugins.ts        插件宿主：注册、生命周期、manifest
  modules.svelte.ts UI 模块注册表：新增、覆盖、装饰、移动、隐藏
  theme.svelte.ts   主题 token：contribute / set / reset
  ui.svelte.ts      界面状态：当前 tab、当前会话、对话框
  automation.ts     automation 注册表：语义树 tree() / invoke()
  renderers.ts      渲染管线：按 type 匹配渲染器，支持带动作的卡片
  storage.ts        KV 存储：插件的本地持久化
  cep.ts            CEP v1 信封编解码（wire ↔ parts[]）
src/plugins/        官方默认插件（可被覆盖、包装、禁用）
  transport-chatto.ts  连接 Chatto：密码登录、本地会话
  accounts.ts          注册三步
  rooms.ts             房间与成员命令、私聊、用户搜索
  messages.ts          时间线与发送
  contacts.ts          好友服务：请求 / 接受 / 拒绝，接 realtime 与私聊历史补扫
  renderers.ts         通用渲染器 + 好友请求卡片
src/kernel/
  capabilities.ts      能力表与「调用/事件 → 所需能力」映射
  plugin-host.svelte.ts 第三方插件宿主：安装、授权、启用关闭、热加载、RPC 网关
src/plugins/bridge.ts  注入 Worker 与 iframe 的 chatcraft 桥（含禁网与 CSP）
src/ui/
  ModuleSlot.svelte 槽位：渲染槽位里的模块
  ModuleHost.svelte 模块宿主：装饰、错误隔离、automation、插件 iframe
  core/            布局容器与小组件（root / layout / sidebar / tabs / room / 设置入口）
  settings/        设置页：常规 / 插件 / 高级（docs.ts 是开发文档内容）
  modules.ts       注册全部官方默认模块
  *.svelte         各功能模块的内容（房间列表、好友面板、输入框、群管理、对话框、登录注册）
src/contacts.svelte.ts  好友库状态（本地持久化，按账号隔离）
src/session.svelte.ts   会话状态（登录、登出、当前服务器）
```

## 已验证（无头 Chrome 端到端）

- 基础：登录、会话恢复、房间列表、三种发送路径、CEP 信封渲染、双账号实时同步。
- 社交：注册新账号 → 搜索并加好友 → 对方接受 → 双向私聊 → 新建群并邀请 → 群改名 → 移除成员。
- 模块化：新增 tab、覆盖内置模块、装饰（class / token / 作用域 CSS）、移动、隐藏、主题 token、automation 隐藏与显示。
- 插件：安装 → 零授权拒绝 → 授权启用 → 沙箱 iframe → 越权拦截 → 关闭还原 → 刷新持久 → 卸载。
- 公网：登录、WebSocket、收发、双账号实时、刷新保持登录。
- `tsc --noEmit` 与生产构建通过。

## 已知限制

- 插件只在客户端跑：服务端没有插件机制，自动化只在在线设备上生效。
- 账号同步靠「与自己的私聊」承载快照，会在该房间留下系统消息（已从会话列表隐藏）。
- 插件包目前是「粘贴三段代码」，还没有签名、市场与依赖管理。
- 好友关系存在本地：换设备不跟着走；对方没装 ChatCraft 时只会看到好友请求的 fallback 文本。
- 离线期间到达的好友请求靠登录后补扫最近 8 个私聊的历史找回，更早的会漏。
- 附件、表情回应、线程、搜索、通知未接入。
- `@chatto/client` 的 device storage 假定一个设备只有一个会话：多个标签页同时登录不同账号会互相破坏。
