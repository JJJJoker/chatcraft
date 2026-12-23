# 更新机制

> **当前没有发布 GitHub Release**，所以「检查更新」会回退到读最新 tag，或提示暂时连不上。
> 这是预期行为，不是故障。不提供预编译包的原因：未做代码签名与公证。
> 要装客户端请按 [CLIENT.md](CLIENT.md) 自行构建。


三端都从 **GitHub Releases** 取版本信息，逻辑同一份（`app/src/plugins/updates.ts`）。

## 用户视角

登录后 → 侧边栏底部「设置」→ **常规** → 「关于与更新」：

- 显示当前版本、运行形态（macOS 客户端 / 网页 / 已安装的应用 / iOS / Android）、最新版本
- 点「检查更新」比对版本号
- 有新版时：
  - **桌面端**：给出对应平台安装包的下载链接（dmg / msi / AppImage）
  - **网页与手机端**：提示刷新，并有「立即刷新」按钮
- 旁边有 GitHub 仓库与全部版本的入口

## 实现

```
GET https://api.github.com/repos/JJJJoker/chatcraft/releases/latest
```

只读公开 API，不需要 token。

如果还没建 release，会退回到最新 **tag**（`/tags?per_page=1`）——只打了 tag 也能比版本，只是没有安装包可下。两者都没有才显示「还没有发布正式版本」。

版本比较是语义化的：忽略 `v` 前缀与预发布后缀，逐段比数字。

安装包按平台挑选，优先级：

| 平台 | 匹配顺序 |
|---|---|
| macOS | `.dmg` → `aarch64.app.tar.gz` → `.app.tar.gz` → 名字含 macos/darwin |
| Windows | `.msi` → `setup.exe` → `.exe` → 名字含 windows |
| Linux | `.AppImage` → `.deb` → `.rpm` → 名字含 linux |
| iOS | `.ipa` |
| Android | `.apk` |

平台判定：Tauri 壳的页面 origin 不是 http(s)，据此区分客户端与浏览器；再看 UA 分操作系统；`display-mode: standalone` 说明是装到主屏的 PWA。

## 各端怎么落地

### Web

部署方更新静态文件即可。Service Worker 收到新脚本后 `skipWaiting` + `clients.claim` 立刻接管，页面刷新就是新版。

### PWA / 移动端

同上。移动端本质是同一份前端页面在不同尺寸的屏幕上，没有独立代码分支，所以更新路径也一致。

原生壳（iOS/Android）目前没做，版本信息与下载链接的逻辑已经预留（`.ipa` / `.apk`）。

### 桌面端（Tauri）

当前是**手动更新**：应用内给出下载链接，用户下载覆盖安装。

要做静默自动更新，需要接 Tauri updater 插件并配签名密钥对，那是一套独立的密钥管理流程，暂未实现。

## 发布新版本

```bash
# 1. 改版本号（三处保持一致）
#    app/package.json
#    app/src-tauri/tauri.conf.json
#    app/src/plugins/updates.ts 里的 APP_VERSION

# 2. 构建
cd app
npm run build
npx tauri build

# 3. 打 tag 并推送
git tag v0.2.0
git push origin v0.2.0

# 4. 在 GitHub 上把产物挂到该 tag 的 release：
#    src-tauri/target/release/bundle/dmg/*.dmg
#    src-tauri/target/release/bundle/macos/*.app.tar.gz（如有）
#    以及 Windows / Linux 产物（如有）
```

资产文件名要能被上面的匹配规则认出，否则桌面端只会给出 release 页面链接而不是直接下载。

## 换仓库

改 `app/src/plugins/updates.ts` 顶部的 `REPO`：

```ts
export const REPO = { owner: 'your-name', name: 'your-repo' };
```
