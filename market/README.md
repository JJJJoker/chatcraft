# ChatCraft 官方插件市场

插件市场：官方目录只读 + 社区上传可写。客户端浏览索引、下载包、核对 sha256、安装并热加载。

**公网地址**：<https://yuntan.tth-test.top/market/index.json>

## 目录结构

```
market/
  server.mjs                 市场服务（被 deploy/gateway.mjs 挂在 /market/ 下）
  plugins/<name>/
    manifest.json            插件清单：id / name / version / permissions / tags
    worker.js                逻辑（可选）
    ui.html                  界面（可选）
```

## 端点

| 路径 | 内容 |
|---|---|
| `GET /market/index.json` | 全部插件的元信息 + sha256 + 下载地址 |
| `GET /market/plugins/<id>.ccplugin` | 单个插件包（JSON：manifest + workerCode + uiCode + sha256） |

官方目录只读，上架靠往 `plugins/` 放目录。社区插件走网络上传接口（见下方「社区插件」）。

## 完整性

包与索引都带 sha256，规则是 `sha256(JSON.stringify(manifest) + "\n" + workerCode + "\n" + uiCode)`。
客户端下载后按同样规则重算，不一致就拒绝安装。这能挡住传输损坏与内容被换掉，但**不是签名**（没有私钥体系）。

## 现有插件

### 界面定制 `top.chatcraft.studio`

调各个模块的位置、大小、颜色，存成自己的界面方案。

- **布局**：选模块 → 设宽高 / 内外边距 / 顺序 / 换槽位；可隐藏与显示。
- **配色**：强调色、背景、面板、文字、边框、圆角、侧栏宽度；四套预设（午夜蓝 / 森林 / 纸白 / 落日）。
- **方案**：把当前调整存成命名方案，可应用、删除、全部还原。方案存在本机，插件启用时自动恢复。

申请的能力：`ui.modules`、`ui.layout`、`ui.theme`、`storage`。

## 官方插件一览

### 风格类（界面示例）

四套风格不只是换色，布局也不同。都支持随时关掉还原。

| 插件 | 视觉 | 布局特点 |
|---|---|---|
| **极光玻璃** `top.chatcraft.aurora` | 半透明毛玻璃、背景渐变光斑、圆角气泡 | 侧栏可加宽；四套配色（晨雾浅/紫罗兰/深海/暮色），默认浅色 |
| **微信风格** `top.chatcraft.wechat` | 浅色底、微信绿、方形头像、整行高亮列表 | **自己的消息靠右绿底，别人靠左白底**；浅色/深色 |
| **禅意纸感** `top.chatcraft.zen` | 衬线正文、细分隔线、弱化头像 | 侧栏收窄成书架，**消息区居中限宽 720px**；宣纸/墨黑/苔绿 |
| **终端风格** `top.chatcraft.terminal` | 等宽字体、CRT 扫描线、全方角、命令行装饰 | **会话列表移到顶部变横向 tab 条**；绿磷/琥珀/冰蓝 |

每套都有独立开关（光斑、模糊、气泡、扫描线、限宽…），配置存本机并随插件启用自动恢复。

应用默认浅色主题，所以极光玻璃默认用「晨雾」浅色配色，微信风格与禅意纸感也是浅色。终端风格刻意保持深色——那是它的特色。

### 工具类

**关键词哨兵** `top.chatcraft.sentinel`

监听消息里的关键词，命中后记日志、弹通知，可选自动回复。

- 三种匹配：包含 / 整词 / 正则（正则非法会被跳过而不是崩掉）
- 可限定会话、忽略自己的消息、区分大小写
- 自动回复有 8 秒冷却，默认跳过自己，避免自触发
- 命中记录最多 200 条，带累计统计
- 总开关 + 单条规则启停；关掉插件即停止监听

申请能力：`ui.modules`、`messages.read`、`messages.send`、`rooms.read`、`notify`、`storage`。

**群投票** `top.chatcraft.poll`

群里发起可点选的投票，装了插件的成员才能看到卡片并参与统计。

- 单选 / 多选（最多 N 项）、匿名、截止时间
- 随时改票或撤票；一人一票，重复投以最后一次为准
- 发起人可提前结束；结束后锁定结果
- 实时票数与百分比进度条

**协议**（三种 CEP 信封）：

| type | 含义 |
|---|---|
| `top.chatcraft.poll.create` | 发起，payload 是完整题目定义 |
| `top.chatcraft.poll.vote` | 投票，payload 只带 pollId + 选项下标 |
| `top.chatcraft.poll.close` | 发起人提前结束 |

**统计靠重放消息历史**，没有服务端状态。好处是换设备、后进群的人也能算出完整票数；代价是每次统计要读一段历史（有 4 秒缓存）。

票与结束消息声明为 `hiddenTypes`，参与统计但不在时间线占位——不会刷屏。没装插件的人看到发起消息的 fallback 文本（题目与选项列表），技术载荷默认折叠。

申请能力：`ui.modules`、`ui.renderers`、`messages.read`、`messages.send`、`rooms.read`、`storage`。

> 匿名只影响展示：原始投票消息里仍带作者 id，能读历史的人理论上可还原。要真匿名需要服务端支持盲计票。

## 社区插件

用户可以在「设置 → 插件市场 → 上传插件」发布自己的插件。

**必填**：id（反向域名）、名称、版本号（x.y.z）、功能说明（10~600 字）、分类、至少一张截图、worker.js 或 ui.html 之一。
**可选**：标签（≤6 个）、详细说明（≤4000 字）、权限申请清单。

社区插件标记为「社区」而非官方，**未经审核**。详情页会明确提示这一点，并列出它申请的权限。

### 数据位置

```
~/Servers/chatcraft/market-data/
  community.json    插件记录、评分、评论、安装计数
  shots/            截图
```

放仓库外，不会被误提交。可用 `CHATCRAFT_MARKET_DATA` 覆盖。

### 端点

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/market/index.json` | 合并索引（官方 + 社区） |
| GET | `/market/detail/<id>` | 详情：评分分布、评论、截图 |
| GET | `/market/plugins/<id>.ccplugin` | 取包 |
| GET | `/market/shots/<name>` | 截图 |
| POST | `/market/upload` | 上传或更新（需登录） |
| POST | `/market/rate` | 打分 1~5（需登录，可改） |
| POST | `/market/comment` | 评论（需登录） |
| POST | `/market/comment-delete` | 删自己的评论 |
| POST | `/market/install-report` | 安装计数（去重） |
| POST | `/market/withdraw` | 下架自己的插件 |

写操作都要 `Authorization: Bearer <token>`，服务端向 Chatto 核实身份。

### 限制

- 同一 id 只有原作者能更新
- `top.chatcraft.*` 是官方保留命名空间
- 代码 ≤256 KB，截图 ≤4 张且单张 ≤900 KB
- 服务端只存储与分发，不执行任何用户代码

## 谁都能上传

**任何登录用户都能发布插件**，不需要审核、白名单或联系维护者。非官方插件在卡片与详情页都带 `@作者名` 标签，并标注「社区」「未经审核」。

### id 必须唯一，别照抄示例

上传返回 **403 `ID_TAKEN`** 的唯一原因是：**这个 id 已被其他作者占用**。

最常见的踩坑是照抄文档里的 `com.example.*`——多个作者用同一个示例 id 就会撞车。换成带你自己名字的：

```
com.yourname.coolplugin     ✅
com.example.cool            ❌ 大概率已被占用
top.chatcraft.myplugin      ❌ 官方保留命名空间（400）
```

同一个 id 只有原作者能更新，这是防止冒名顶替。想发新插件就换新 id。

### 上传前预检

```
GET /market/check-id?id=com.yourname.coolplugin
```

返回 `{available: true}`，或 `{available: false, reason: '...'}`。带上自己的 token 时，自己的 id 会返回 `{available: true, ownedByYou: true, currentVersion: '1.0.0'}`。

上传表单里边填边查，被占用会显示原因并禁用提交，不用等填完整张表才被拒。

## 设置面板放哪

官方插件的设置面板都挂在 `plugin.settings`，出现在「设置 → 插件 → 点开该插件」里，**不占侧边栏一级 tab**。

写自己的插件时：

```js
// 推荐
chatcraft.modules.register({ id: 'com.you.x.panel', slot: 'plugin.settings', title: '设置' });

// 确实要做主导航时才这样
chatcraft.modules.register({ id: 'com.you.x.view', slot: 'sidebar.tab', title: '视图', topLevel: true });
```

老写法（`sidebar.tab` 不带 `topLevel`）会被自动归到 plugin.settings，不会挤占侧边栏。

## 音视频相关插件

内核提供 `calls` 能力（**高风险**：能听到看到通话内容）。可以做来电铃声、通话字幕、录音提示、会议计时，或直接换掉整个通话界面。

```js
const s = await chatcraft.calls.state();   // 状态与参与者
await chatcraft.calls.join(roomId, { audioOnly: true });
await chatcraft.calls.setMicrophone(false);
```

**拿不到**媒体流本身、连接实例、票据或密钥——只有状态与操作。想换界面就 `replaces` 掉 `core.callbar`。

做录音类插件请**明确告知参与者**，别偷偷录。

官方七个示例插件都不申请 calls；通话界面由内置模块 `core.callbar` 提供。

## 加密会话下的行为

私聊开启端到端加密后，插件读到的正文是密文。用 `chatcraft.e2eeStatus(roomId)` 查状态（不占额外能力，只回元信息）。

| 插件 | 加密会话里的行为 |
|---|---|
| 关键词哨兵 | 跳过匹配（避免假命中），写提示 + 弹通知 + 面板横幅说明原因，每会话提示一次 |
| 群投票 | 拒绝发起并说明原因；中途开启加密的已有投票标注「之后的投票收不到了」 |
| 风格类 ×4 + 界面定制 | 只改 CSS，不读正文，不受影响 |

写自己的插件时请照这个原则：**功能在加密会话里失效就明确说出来，不要静默跳过**。

### 定制类

**界面定制** `top.chatcraft.studio`：手动调各模块位置/大小/颜色，存命名方案。

## 上架新插件

1. 建目录 `plugins/<name>/`，写 `manifest.json`（id 用反向域名）、`worker.js`、`ui.html`。
2. 重启网关：`launchctl kickstart -k gui/$(id -u)/com.tth.chatcraft-gateway`。
3. 索引会自动包含它，客户端刷新市场即可看到。

开发接口见应用内「设置 → 高级」。
