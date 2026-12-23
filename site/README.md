# 官方网站

纯静态页，挂在 <https://yuntan.tth-test.top/chatcraft/>。**没有构建步骤**——改文件即生效（网关直读目录）。

## 文件

```
site/
  index.html      单页，内联 SVG 动图
  style.css       深色主题 + 极光背景 + 响应式
  assets/         favicon 与展示截图
```

## 内容结构

| 区块 | 锚点 | 内容 |
|---|---|---|
| Hero | `#top` | 一句话定位 + 试用/源码按钮 + 四个数字 + 消息分发动图 |
| 是什么 | `#what` | 三张卡片：一切皆模块 / AI-native / 一份代码全平台 |
| 特点 | `#features` | 插件系统、CEP 协议、跨设备同步、客户端独有能力 |
| 架构 | `#architecture` | 分层架构动图 + 插件生命周期动图 |
| 理念 | `#philosophy` | 六条设计原则 |
| 生态 | `#ecosystem` | 官方/社区分级、自助发布、评分评论、市场截图 |
| 展示 | `#showcase` | 九张真实截图 + 移动端说明 |
| 开始 | `#start` | 试用 / 下载 / 部署 / 写插件四个入口 + 最小插件代码 |
| 限制 | — | 诚实列出已知限制 |

## SVG 动图

三张，全部内联在 `index.html`，用原生 `<animate>` / `<animateMotion>`，不依赖 JS 库：

1. **消息分发**（Hero）：一条 CEP 信封沿路径流向三种客户端，分别渲染成可点选卡片、纯文本、终端风格。进度条宽度随时间增长。
2. **分层架构**：表现层 → 内核 → 领域插件 → 后端，光点沿连接线流动。
3. **插件的一生**：下载校验 → 逐项授权 → 热加载 → 运行 → 关闭撤销，光点走完整回路。

所有动效都受 `prefers-reduced-motion: reduce` 约束——系统开了减少动效就静止。

## 更新截图

展示图从 `docs/screenshots/` 拷来。重新采集后同步一次：

```bash
cp docs/screenshots/{style-aurora,style-wechat,style-zen,style-terminal,poll-tally,sentinel-hits,mobile-chat,market-list,e2ee-chat,e2ee-panel,market-reviews}.png site/assets/
# market-list.png 在官网里叫 market.png
cp docs/screenshots/market-list.png site/assets/market.png
```

## 与应用的关系

- 官网：`/chatcraft/` → `site/`
- 应用：`/chatcraft/app/` → `app/dist`

官网里的「在线试用」指向相对路径 `app/`，所以换域名也不用改。

## 本地预览

```bash
cd site && python3 -m http.server 8080
# 打开 http://127.0.0.1:8080
```

注意本地预览时「在线试用」会指向 `http://127.0.0.1:8080/app/`（不存在）。要连真应用请通过网关访问 `/chatcraft/`。
