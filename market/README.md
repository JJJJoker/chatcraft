# ChatCraft 官方插件市场

服务端只读市场：客户端浏览索引、下载包、核对 sha256、安装并热加载。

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

只读。上架靠往 `plugins/` 放目录，不开放网络写接口。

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
| **极光玻璃** `top.chatcraft.aurora` | 半透明毛玻璃、背景渐变光斑、圆角气泡 | 侧栏可加宽；三套配色（紫罗兰/深海/暮色） |
| **微信风格** `top.chatcraft.wechat` | 浅色底、微信绿、方形头像、整行高亮列表 | **自己的消息靠右绿底，别人靠左白底**；浅色/深色 |
| **禅意纸感** `top.chatcraft.zen` | 衬线正文、细分隔线、弱化头像 | 侧栏收窄成书架，**消息区居中限宽 720px**；宣纸/墨黑/苔绿 |
| **终端风格** `top.chatcraft.terminal` | 等宽字体、CRT 扫描线、全方角、命令行装饰 | **会话列表移到顶部变横向 tab 条**；绿磷/琥珀/冰蓝 |

每套都有独立开关（光斑、模糊、气泡、扫描线、限宽…），配置存本机并随插件启用自动恢复。

### 工具类

**关键词哨兵** `top.chatcraft.sentinel`

监听消息里的关键词，命中后记日志、弹通知，可选自动回复。

- 三种匹配：包含 / 整词 / 正则（正则非法会被跳过而不是崩掉）
- 可限定会话、忽略自己的消息、区分大小写
- 自动回复有 8 秒冷却，默认跳过自己，避免自触发
- 命中记录最多 200 条，带累计统计
- 总开关 + 单条规则启停；关掉插件即停止监听

申请能力：`ui.modules`、`messages.read`、`messages.send`、`rooms.read`、`notify`、`storage`。

### 定制类

**界面定制** `top.chatcraft.studio`：手动调各模块位置/大小/颜色，存命名方案。

## 上架新插件

1. 建目录 `plugins/<name>/`，写 `manifest.json`（id 用反向域名）、`worker.js`、`ui.html`。
2. 重启网关：`launchctl kickstart -k gui/$(id -u)/com.tth.chatcraft-gateway`。
3. 索引会自动包含它，客户端刷新市场即可看到。

开发接口见应用内「设置 → 高级」。
