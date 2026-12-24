# 客户端能力

网页版与客户端跑**同一份前端代码**。差异只在一处：`app/src/kernel/shell.ts` 检测是否运行在 Tauri 壳里，有则启用原生能力。

设置 → **客户端** tab 会显示当前形态；网页版在那里能看到能力对比表。

## 自己构建客户端

**目前不提供预编译包**——没做代码签名与公证，发出去会被 Gatekeeper / SmartScreen 拦，反而更麻烦。自己构建几分钟就好。

### 前置

| 项 | 说明 |
|---|---|
| Node | 20+ |
| Rust | stable（`rustup` 装即可） |
| macOS | Xcode Command Line Tools |
| Windows | WebView2（Win11 自带）+ MSVC 构建工具 |
| Linux | `webkit2gtk-4.1`、`libayatana-appindicator3` 等，见 Tauri 官方前置清单 |

### 步骤

```bash
cd app
npm install

# 客户端版用根 base（不是部署版的 /chatcraft/app/）
npx vite build

export PATH="$HOME/.cargo/bin:$PATH"
npx tauri build
```

产物在 `app/src-tauri/target/release/bundle/`：macOS 出 `.app` 与 `.dmg`，Windows 出 `.msi`/`.exe`，Linux 出 `.deb`/`.AppImage`。

### 注意

- **构建完必须再跑一次部署版构建**：`./deploy/publish.sh`（它带正确 base 并会校验产物）。
  `tauri build` 前是个根 base 构建，会覆盖 `app/dist`。忘了补跑就会让线上资源 404、**页面白屏**。
  publish.sh 现在会检查 `dist/index.html` 的资源前缀，不对就直接报错退出，不会再静默发上去。
- 自己构建的产物同样未签名。macOS 首次打开要在「系统设置 → 隐私与安全性」里放行。
- 客户端默认连 `https://yuntan.tth-test.top`；要连自己的服务改 `app/src/ui/serverUrl.ts` 的 `PUBLIC_SERVER`，或登录时手填服务器地址。
- 路径校验有 7 个 Rust 单元测试：`cd app/src-tauri && cargo test --lib`。

## 音视频通话

客户端与网页版用的是同一份通话实现，能力一致。差别在设备权限：

- **网页版**：每次通话浏览器会问麦克风/摄像头权限，可以在地址栏左侧的图标里改。
- **macOS 客户端**：首次通话要在「系统设置 → 隐私与安全性 → 麦克风 / 摄像头」里给 ChatCraft 授权。自己构建的包没签名，系统可能每次重建后重新询问。

屏幕共享在 macOS 上还需要「屏幕录制」权限。

服务端要配好 LiveKit 才能通话，见 [deploy/LIVEKIT.md](deploy/LIVEKIT.md)。

## 能力对比

| 能力 | 网页版 | 客户端 |
|---|---|---|
| 页面开着时通知 | ✅ 浏览器 Notification | ✅ 原生通知 |
| 关掉页面后收消息 | 需 Web Push（服务端配 VAPID） | ✅ 托盘常驻，直接收 |
| 关窗行为 | 关闭即结束 | ✅ 最小化到托盘，继续运行 |
| Dock / 任务栏角标 | 只能改标题前缀 | ✅ 真实角标 |
| 开机自启 | ❌ | ✅ |
| 单实例 | 不适用 | ✅ 二次启动唤出已有窗口 |
| 本地文件目录 | ❌ | ✅ 用户自选路径读写 |

## 通知与常驻

### 三层通知

1. **原生通知**（客户端）：`native_notify` 命令，走 `tauri-plugin-notification`。窗口隐藏或在后台都能弹。
2. **桌面通知**（网页）：浏览器 `Notification` API，页面在前台时不打扰。
3. **Web Push**（网页）：Service Worker + VAPID，关掉页面也能收，需要服务端配置。

前端只调 `notifications.notify(server, title, body, roomId)`，内部自动选通道。

### 角标

`set_badge(count)`：macOS 用 `set_badge_label`（Dock 图标上的数字），其他平台用 `set_badge_count`（任务栏）。同时更新托盘悬停提示。0 表示清除。

收到消息时自动同步；也可在设置里手动点「同步未读角标」。

### 托盘

- 左键单击：唤出窗口
- 右键菜单：显示 / 隐藏 / 退出
- **关闭窗口默认最小化到托盘**，不退出进程。要真正退出用托盘菜单的「退出」。这个行为可在设置里关掉。

### 开机自启

`tauri-plugin-autostart`，macOS 走 LaunchAgent。设置里一个开关。

### 单实例

`tauri-plugin-single-instance`：第二次启动时把已有窗口带到前台，不再开一个进程（避免重复通知）。

## 本地数据目录

网页版做不到这件事——浏览器没有任意路径访问权。客户端可以。

### 授权模型

1. 插件或内核声明一个**用途标签**（label），例如 `data` / `export` / `cache`。
2. 调 `localdata.request(label)` → **弹系统目录选择框** → 用户自己选路径。
3. 用户确认后记录授权，存在应用配置目录的 `local-dirs.json`，重启仍有效。
4. 之后该 label 下的读写都被限制在这个目录内。
5. 用户可随时撤销（不删文件，只是不再允许访问）。

**关键约束：路径必须来自用户在对话框里的选择，前端不能凭空塞路径。**

### 路径校验（Rust 侧）

每次读写都做三重检查：

- 授权目录必须是绝对路径，且不含 `..`
- 传入的相对路径不能是绝对路径、不能含 `..` 或根目录组件
- 用 `canonicalize` 解析真实路径后比对，**挡住符号链接逃逸**

目标文件还不存在时，逐级向上找到已存在的祖先再比对，所以能安全地创建嵌套新文件。

这些规则有 7 个 Rust 单元测试覆盖（`cargo test --lib`），包含符号链接逃逸场景。

### 接口

```ts
const local = kernel.services.resolve<LocalDataService>('localdata');

if (!local.available) {
  // 网页版：明确告知不可用
}

// 申请目录（弹系统对话框）
const granted = await local.request('export', '选择导出目录');
if (!granted) return; // 用户取消

await local.writeJson('export', 'chat-2026-12.json', messages);
const back = await local.readJson('export', 'chat-2026-12.json', []);
const files = await local.listFiles('export');
await local.remove('export', 'chat-2026-12.json');

await local.revoke('export'); // 撤销授权
```

### 插件也能用

桥暴露了 `chatcraft.localdata.*`，需要申请 **`localdata` 能力（高风险）**。

```js
// manifest
{ "permissions": ["localdata", "storage"] }

// worker
const ok = await chatcraft.localdata.available();
if (ok) {
  const dir = await chatcraft.localdata.request('com.example.export', '选择导出目录');
  if (dir) await chatcraft.localdata.writeJson(dir.label, 'data.json', { hello: 1 });
}
```

插件同样不能自己指定路径——`request()` 一定经过用户确认。

## 实现位置

| 文件 | 职责 |
|---|---|
| `app/src-tauri/src/lib.rs` | Tauri 命令、托盘、关窗拦截、路径校验 |
| `app/src-tauri/capabilities/default.json` | 权限声明 |
| `app/src/kernel/shell.ts` | 前端桥（零额外 npm 依赖，直接用 `__TAURI_INTERNALS__.invoke`） |
| `app/src/plugins/notifications.ts` | 通知通道选择、角标同步 |
| `app/src/plugins/localdata.ts` | 本地目录服务 |
| `app/src/ui/settings/Client.svelte` | 设置面板 + 网页版能力对比 |

## 移动端

移动端本质是同一份前端在不同尺寸屏幕上，响应式布局已经处理。原生通知与本地目录的 Rust 命令对 iOS/Android 同样可用（Tauri 2 支持），但**原生壳工程还没建**，目前移动端走 PWA。

要出原生移动包需要：`npx tauri ios init` / `npx tauri android init`，以及各平台的签名证书。命令层不用改。
