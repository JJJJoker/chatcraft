# 测试

## 目录

```
tests/
  run-all.mjs        跑全部回归（可指定几套）
  crypto-unit.mjs    密码学原语单元测试（不需要浏览器与服务）
  e2e/               25 套端到端回归
  shots/             截图采集脚本（README 与官网用图）
  tools/             文档导出、单插件探针
  helpers/           建测试账号、清理测试数据
  out/               运行产物（gitignore）
```

## 快速开始

```bash
cd tests
npm install

# 只跑密码学单元（无需服务）
node crypto-unit.mjs

# 全套回归（需要本地服务在跑）
CC_URL=http://127.0.0.1:5173 node run-all.mjs

# 打公网
CC_URL=https://yuntan.tth-test.top/chatcraft/app/ node run-all.mjs

# 只跑安全相关
node run-all.mjs security security-p0
```

## 前置条件

| 项 | 说明 |
|---|---|
| Chatto | `127.0.0.1:4000`，见 `deploy/README.md` |
| 网关 | `127.0.0.1:13700`，`node deploy/gateway.mjs` |
| 前端 | `cd app && npx vite --host 127.0.0.1`（或用已部署的公网地址） |
| Chrome | 标准安装位置；可用 `CHROME_PATH` 覆盖 |
| 账号 | `alice` / `bob` 存在，密码 `ChatCraft!2026#dev` |
| Python | 生成测试图片用（PIL）；路径见脚本内 |
| LiveKit | 跑 calls 套件需要，见 `deploy/LIVEKIT.md`。公网 https 下还需 wss 反代与媒体端口放行 |

每套脚本自己建临时账号、结束时清理，互不干扰。

`calls.mjs` 用 Chrome 的 `--use-fake-device-for-media-stream` 与 `--use-fake-ui-for-media-stream`：无头环境没有真麦克风摄像头，但要验证轨道确实建立、媒体确实流通。它默认打本机网关，测公网时传 `CC_URL`。

清理脚本**只删自己创建的**（白名单前缀匹配），不碰真实账号与群。

## 套件清单

| 套件 | 覆盖 |
|---|---|
| run / basics / register | 登录、收发、注册、附件、表情回应 |
| profile / password | 资料、头像、改密码（含旧密码失效、敏感输入保护） |
| modules / plugins / plugin-list | 模块改造、沙箱授权、热加载、撤销 |
| market / market-community / market-upload-ui | 市场分级、评分评论、上传表单、越权防护 |
| sync / contacts-sync | 跨设备同步、好友库同步 |
| updates / client | 更新检查、客户端能力差异 |
| sentinel / poll | 关键词哨兵、群投票完整流程 |
| site | 官网结构、动图、试用跳转、移动端 |
| rooms-visibility / visibility | 会话可见性、三级群权限 |
| **security / security-p0** | **越权防护：群管理权边界、换包授权复核** |
| e2ee / e2ee-devices / e2ee-adapt | 加密收发、跨设备恢复、已有插件适配 |
| **calls** | **音视频：真接通、双向媒体轨、静音同步、插件能力与授权** |

## 安全回归门槛

这两套是**上线前必须通过**的：

- `security-p0.mjs`：普通成员不能改群权限、不能自举管理权、群外用户被拒；同 id 换包清空旧授权且不自动运行、重新授权后才恢复。
- `security.mjs`：非成员改权限被拒、非白名单权限被拒、直连改组权限被拒、无凭据 401。

它们对应两个真实修过的漏洞，不要跳过。

## 已知限制

- 需要真实 Chrome 与真实服务，不是纯单元测试——所以没放进 GitHub Actions 的默认流水线（见 `.github/workflows/ci.yml` 里跑了哪些）。
- 截图脚本依赖 Python PIL 生成素材，路径写在脚本里，换机器要改。
