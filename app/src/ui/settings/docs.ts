/**
 * 插件开发文档（设置 → 插件 → 高级）。
 *
 * 只写面向插件的效果与接口。底层驱动与通信协议不写在这里，插件也没有任何途径接触。
 */

export type DocBlock =
  | { kind: 'text'; text: string }
  | { kind: 'list'; items: string[] }
  | { kind: 'code'; code: string }
  | { kind: 'table'; head: string[]; rows: string[][] };

export type DocSection = {
  id: string;
  title: string;
  blocks: DocBlock[];
};

const SLOTS = [
  ['plugin.settings', '插件自己的设置面板（默认位置，在设置→插件→本插件详情里）'],
  ['sidebar.tab', '侧边栏一级 tab —— 需要显式 topLevel: true，见下方说明'],
  ['sidebar.actions', '侧边栏上方的操作按钮'],
  ['sidebar.header', '侧边栏头部（品牌、设置入口旁边）'],
  ['sidebar.footer', '侧边栏底部'],
  ['room.header', '会话标题栏'],
  ['room.body', '会话主体（消息区、输入框所在的一列）'],
  ['room.side', '会话右侧面板（群管理所在位置）'],
  ['overlay', '浮层（对话框）'],
  ['app / sidebar / main', '整体布局，用 replaces 覆盖内置模块时用']
];

const PERMISSIONS = [
  ['ui.modules', '新增 / 覆盖 / 隐藏界面模块（含新增 tab）', '中'],
  ['ui.layout', '调模块尺寸与位置：宽高、间距、顺序、换槽位、读模块列表', '中'],
  ['ui.renderers', '自定义消息呈现', '中'],
  ['ui.theme', '贡献或修改主题变量', '低'],
  ['ui.automation', '注册自动化节点', '低'],
  ['calls', '发起/加入音视频通话、开关设备、读参与者状态', '高'],
  ['messages.read', '订阅消息事件、读取会话', '高'],
  ['messages.send', '发送消息、发起私聊', '高'],
  ['rooms.read', '订阅房间事件、读取会话与成员', '中'],
  ['rooms.manage', '建群、改群名、邀请与移除成员', '高'],
  ['contacts.read', '读取好友、搜索用户', '中'],
  ['storage', '读写插件自己的本地存储', '低'],
  ['notify', '弹桌面通知（只能发，不能读通知内容）', '低'],
  ['localdata', '在用户授权过的目录内读写文件（仅客户端）；不能自行选路径', '高']
];

const MODULE_API = [
  ['chatcraft.modules.register({ id, slot, title?, order?, replaces?, height? })', '新增一个界面模块；id 必须以「插件 id.」开头', 'ui.modules'],
  ['chatcraft.modules.list()', '读当前模块列表：id、标题、槽位、顺序', 'ui.layout'],
  ['chatcraft.modules.resize(target, { width?, height?, padding?, margin?, gap?, minWidth?, maxWidth?, minHeight?, maxHeight?, flexGrow?, flexBasis?, alignSelf?, justifySelf?, order? })', '调尺寸与间距；传空串取消该项', 'ui.layout'],
  ['chatcraft.modules.move(target, slot, order?)', '把模块挪到别的槽位或调整叠放顺序', 'ui.layout'],
  ['chatcraft.modules.decorate(target, { class?, tokens?, css?, layout?, order? })', '加 class、局部主题变量、作用域 CSS、布局', 'ui.layout'],
  ['chatcraft.modules.hide(target) / show(target)', '隐藏 / 重新显示一个模块', 'ui.modules']
];

const RENDER_API = [
  ['chatcraft.renderers.register({ id, types, priority? })', '为指定类型的消息提供自己的呈现；types 是类型数组或 "*"', 'ui.renderers'],
  ['chatcraft.theme.contribute(tokens) / set(name, value) / reset(name?)', '贡献、覆盖、撤回主题变量', 'ui.theme'],
  ['chatcraft.automation.register({ id, role, label, state? })', '把自己的部件暴露给自动化与 AI', 'ui.automation'],
  ['chatcraft.storage.get(key, fallback) / set(key, value) / remove(key)', '插件自己的本地存储', 'storage']
];

const EVENT_API = [
  ['message.received', '收到新消息：{ roomId, eventId, authorId, body, isDirect }', 'messages.read'],
  ['message.sent', '自己的消息已发出：{ roomId, id }', 'messages.read'],
  ['room.opened / room.created / room.updated', '会话切换、新建、资料变更', 'rooms.read'],
  ['attachment.uploaded', '附件上传完成（roomId / assetId / filename）', 'messages.read'],
  ['reaction.added / reaction.removed', '表情回应变化', 'messages.read'],
  ['search.performed', '搜索执行（关键词与命中数）', 'messages.read'],
  ['room.joined / room.left / room.member-added / room.member-removed', '成员变化', 'rooms.read'],
  ['contacts.changed', '好友库变化', 'contacts.read'],
  ['session.signed-in / session.signed-out', '登录状态变化', 'rooms.read']
];

const CALL_API = [
  ['messages.send', '[roomId, body]', 'messages.send'],
  ['rooms.startDM', '[userIds]', 'messages.send'],
  ['rooms.open', '[roomId]', 'rooms.read'],
  ['rooms.list / rooms.directory / rooms.groups', '[]', 'rooms.read'],
  ['rooms.details / rooms.members', '[roomId]', 'rooms.read'],
  ['rooms.create', '[{ name, description?, memberIds? }]', 'rooms.manage'],
  ['rooms.update', '[roomId, { name?, description? }]', 'rooms.manage'],
  ['rooms.addMember / rooms.removeMember', '[roomId, userId]', 'rooms.manage'],
  ['rooms.join / rooms.leave', '[roomId]', 'rooms.manage'],
  ['rooms.searchUsers / contacts.search', '[query]', 'contacts.read'],
  ['rooms.userByLogin', '[login]', 'contacts.read'],
  ['rooms.visibility', '[roomId]', 'rooms.read'],
  ['rooms.setVisibility', "[roomId, 'public' | 'private' | 'secret']", 'rooms.manage'],
  ['messages.history', '[roomId, { pages? }]', 'messages.read'],
  ['chatcraft.e2eeStatus(roomId?)', '查会话加密状态（元信息）', '—']
];

export const PLUGIN_DEV_DOC: DocSection[] = [
  {
    id: 'what',
    title: '插件是什么',
    blocks: [
      {
        kind: 'text',
        text: '插件是一段在授信范围内运行的脚本。web 端和客户端跑的是同一套前端代码，所以同一个插件在两边行为一致、都能随时启用或关闭。安装记录、授权与设置随账号同步：换一台设备登录同一账号会自动恢复，不用重新下载。'
      },
      {
        kind: 'list',
        items: [
          '逻辑写在 worker 里（没有 DOM、没有网络），界面写在 ui 里（沙箱页面）。两者都能用同一个 chatcraft 对象。',
          '插件只能做 manifest 里申请、并且你授权过的事；每次调用都会被校验并记入审计日志。',
          '启用、关闭、重新加载都在「设置 → 插件」里，随时可做，不用刷新页面。'
        ]
      }
    ]
  },
  {
    id: 'package',
    title: '插件包',
    blocks: [
      {
        kind: 'text',
        text: '一个插件由三部分组成：manifest（JSON）、worker（逻辑，可选）、ui（界面，可选）。在「设置 → 插件」里粘贴或从文件读入即可安装。'
      },
      {
        kind: 'code',
        code: `{
  "id": "com.example.hello",      // 反向域名，唯一，也是模块 id 的前缀
  "name": "示例插件",
  "version": "1.0.0",
  "description": "一句话说明",
  "permissions": ["ui.modules", "messages.read", "storage"]
}`
      },
      {
        kind: 'text',
        text: 'worker 与 ui 都是普通脚本，顶层可以直接使用 chatcraft：'
      },
      {
        kind: 'code',
        code: `// worker：新增一个 tab
chatcraft.modules.register({
  id: 'com.example.hello.tab',   // 必须以插件 id 开头；发布时把 com.example 换成你自己的名字
  slot: 'sidebar.tab',
  title: '你好',
  order: 30
});`
      },
      {
        kind: 'code',
        code: `<!-- ui：tab 里的内容 -->
<div>
  <h3>你好</h3>
  <p class="muted">所在槽位：<span id="slot">-</span></p>
</div>
<script>
  chatcraft.onInit((context) => {
    document.getElementById('slot').textContent = context.slot;
    chatcraft.resize(document.body.scrollHeight);   // 告诉宿主自己的高度
  });
</script>`
      }
    ]
  },
  {
    id: 'permissions',
    title: '权限',
    blocks: [
      {
        kind: 'text',
        text: 'manifest.permissions 里申请的能力，启用前由你逐项授权。没有授权的调用会被直接拒绝。'
      },
      { kind: 'table', head: ['能力', '能做的事', '风险'], rows: PERMISSIONS },
      {
        kind: 'text',
        text: 'messages.read 同时覆盖 messages.history（读一段历史做聚合）。chatcraft.whoami() 查自己的身份，不占额外能力。'
      },
      {
        kind: 'text',
        text: '敏感输入（密码、加密口令）标记为 sensitive：语义树里不带值、不接受自动化写入。插件与 AI 都拿不到。'
      }
    ]
  },
  {
    id: 'slots',
    title: '可以挂在哪里',
    blocks: [
      { kind: 'text', text: '界面是一棵槽位树，模块往槽位里放。内置模块占用的槽位：' },
      { kind: 'table', head: ['槽位', '位置'], rows: SLOTS },
      {
        kind: 'text',
        text: '模块自己也可以继续开槽位，所以树可以一直加深。同一槽位里按 order 叠放，小的在前。'
      },
      {
        kind: 'text',
        text: '设置面板该放哪：默认用 plugin.settings，它会出现在「设置 → 插件 → 点开本插件」里，和授权范围放在一起。不要把配置项塞进侧边栏一级导航——那里是会话与好友的位置。'
      },
      {
        kind: 'code',
        code: `// 推荐：设置面板归到插件详情里
chatcraft.modules.register({
  id: 'com.example.cool.panel',
  slot: 'plugin.settings',
  title: '设置',
  height: 420
});

// 确实要做主导航时才这样（例如一个独立收件箱视图）
chatcraft.modules.register({
  id: 'com.example.inbox.view',
  slot: 'sidebar.tab',
  title: '收件箱',
  topLevel: true
});`
      },
      {
        kind: 'text',
        text: '兼容说明：老代码写 slot: sidebar.tab 但没声明 topLevel 的，宿主会自动归到 plugin.settings，不会占用侧边栏。想保留在侧边栏就显式加 topLevel: true。'
      }
    ]
  },
  {
    id: 'ui-api',
    title: '改造界面',
    blocks: [
      {
        kind: 'text',
        text: '新增、覆盖、装饰、移动、隐藏——插件对界面的五种改法。覆盖用模块定义里的 replaces 声明。'
      },
      { kind: 'table', head: ['接口', '作用', '权限'], rows: MODULE_API },
      {
        kind: 'code',
        code: `// 覆盖内置输入框
chatcraft.modules.register({
  id: 'com.example.hello.composer',
  slot: 'room.body',
  order: 10,
  replaces: ['core.composer']
});

// 把侧边栏加宽，并给消息区加内边距
await chatcraft.modules.resize('core.sidebar', { width: '340px' });
await chatcraft.modules.resize('core.message-list', { padding: '20px' });

// 给消息区加边框与强调色
await chatcraft.modules.decorate('core.message-list', {
  class: 'boxed',
  tokens: { '--cc-accent': '#ff8800' },
  css: '.message { border-left: 2px solid var(--cc-accent); padding-left: 8px; }'
});

// 把「新建群」按钮藏起来
await chatcraft.modules.hide('core.action.new-group');`
      },
      {
        kind: 'text',
        text: '这些改动都返回一个撤销函数。await 拿到后调用它即可还原这一笔；插件关闭时宿主也会自动全部撤销。同一个模块的同类改动只保留最新一次，反复调整不会叠加。'
      },
      {
        kind: 'code',
        code: `const undo = await chatcraft.modules.resize('core.sidebar', { width: '340px' });
// ……用户点「还原」
await undo();`
      }
    ]
  },
  {
    id: 'client',
    title: '客户端能力',
    blocks: [
      {
        kind: 'text',
        text: '网页版与客户端跑同一份代码。客户端多了原生通知、托盘常驻、角标、开机自启，以及本地文件目录。用 chatcraft.localdata.available() 判断当前是否可用。'
      },
      {
        kind: 'table',
        head: ['能力', '网页版', '客户端'],
        rows: [
          ['页面开着时通知', '支持', '支持'],
          ['关掉页面后收消息', '需 Web Push', '托盘常驻直接收'],
          ['系统级通知', '浏览器代理', '原生'],
          ['Dock / 任务栏角标', '只能改标题', '真实角标'],
          ['本地文件目录', '不支持', '自选路径读写']
        ]
      },
      {
        kind: 'text',
        text: '本地目录的授权模型：插件声明一个用途标签，调 request() 弹系统对话框让用户自己选路径，确认后记录授权。插件不能凭空指定路径。读写只接受相对路径，且校验落在授权目录内。'
      },
      {
        kind: 'code',
        code: `// 需要 localdata 能力（高风险）
const ok = await chatcraft.localdata.available();
if (!ok) return; // 网页版不可用

const dir = await chatcraft.localdata.request('com.example.export', '选择导出目录');
if (!dir) return; // 用户取消

await chatcraft.localdata.writeJson(dir.label, 'data.json', { hello: 1 });
const back = await chatcraft.localdata.readJson(dir.label, 'data.json', {});
const files = await chatcraft.localdata.listFiles(dir.label);

// 桌面通知（需要 notify 能力）
await chatcraft.notify('标题', '正文', roomId);`
      }
    ]
  },
  {
    id: 'market',
    title: '插件市场与发布',
    blocks: [
      {
        kind: 'text',
        text: '设置 → 插件市场。分官方与社区两级：官方由项目维护，社区由用户上传、未经审核。下载后先核对 sha256，不一致就拒绝安装。'
      },
      {
        kind: 'list',
        items: [
          '每个条目显示版本号、五星评分与人数、安装次数、评论数、分类、标签、作者。',
          '可按来源与分类筛选，按名称／id／说明／标签／作者搜索，四种排序。',
          '点「详情」看截图、详细说明、权限清单、评分分布与评论区。',
          '安装时一并授予 manifest 申请的能力，随时可在「插件」tab 改授权或关闭。'
        ]
      },
      {
        kind: 'text',
        text: '发布你自己的插件：点市场页右上「上传插件」填表提交。任何登录用户都能发，不需要审核、白名单或联系维护者。你的插件会标为「社区」并在卡片上显示你的作者名。'
      },
      {
        kind: 'text',
        text: '【重要】id 必须全局唯一，而且别照抄本文档的示例 id。文中为了讲解统一写 com.example.*，如果你直接用这个名字上传，会和别人撞车并收到 403「id 已被其他作者占用」。换成带你自己名字的，例如 com.yourname.coolplugin。'
      },
      {
        kind: 'text',
        text: '上传表单里边填边查 id 可用性：可用显示绿色提示，被占用显示原因并禁用提交，不用等填完整张表。也可以直接调 GET /market/check-id?id=... 预检（自己的 id 会返回 ownedByYou，表示可以更新）。'
      },
      {
        kind: 'text',
        text: '同一个 id 只有原作者能更新——这是有意的，防止别人冒名顶替你的插件。想发新插件就换个新 id。'
      },
      {
        kind: 'table',
        head: ['必填字段', '要求'],
        rows: [
          ['id', '反向域名格式，如 com.yourname.coolplugin；top.chatcraft.* 是官方保留命名空间'],
          ['名称', '2~40 字'],
          ['版本号', 'x.y.z，可带 -beta.1 之类后缀'],
          ['功能说明', '10~600 字，写清做什么、怎么用、有什么限制'],
          ['分类', '界面 / 工具 / AI 功能 / 协议扩展 / 集成 / 其他'],
          ['截图', '1~4 张，自动缩到长边 1280 转 JPEG，单张 ≤900 KB'],
          ['代码', 'worker.js 或 ui.html 至少一个，总量 ≤256 KB']
        ]
      },
      {
        kind: 'list',
        items: [
          '可选：标签（≤6 个）、详细说明（≤4000 字）、权限申请清单。',
          '同一个 id 只有你能更新；别人试图覆盖会被拒。更新就是再提交一次同 id。',
          '你可以在详情页「下架」自己发布的插件。',
          '服务端只存储与分发，不执行你的代码。执行发生在安装者的客户端沙箱里。',
          '只申请真正需要的权限——安装者会看到完整清单。'
        ]
      },
      {
        kind: 'text',
        text: '评分与评论：任何登录用户可打 1~5 星、写评论（2~500 字）。一人一分，改了覆盖旧分而不累加。评论只能删自己的。安装计数按账号去重。'
      }
    ]
  },
  {
    id: 'av-calls',
    title: '音视频通话',
    blocks: [
      {
        kind: 'text',
        text: '内核负责通话的建立、设备开关与参与者状态。你只管调接口和呈现，不用关心媒体怎么传。'
      },
      {
        kind: 'text',
        text: '需要 calls 能力（高风险：能听到看到通话内容）。未授权时逐次拒绝。'
      },
      {
        kind: 'code',
        code: `// 读当前通话状态
const s = await chatcraft.calls.state();
// { phase: 'idle'|'connecting'|'connected'|'failed',
//   roomId, microphone, camera, screenShare, encrypted,
//   peers: [{ userId, speaking, microphone, camera, screenShare }], error }

// 该房间是否有人在通话
const busy = await chatcraft.calls.activeIn(roomId);

// 发起 / 加入（audioOnly 只开麦不开摄像头）
await chatcraft.calls.join(roomId, { audioOnly: true });

// 开关设备
await chatcraft.calls.setMicrophone(false);
await chatcraft.calls.setCamera(true);
await chatcraft.calls.setScreenShare(true);

await chatcraft.calls.leave();`
      },
      {
        kind: 'list',
        items: [
          '拿不到媒体流本身、连接实例、票据或密钥——只给状态与操作。',
          '通话默认端到端加密：密钥由服务端下发，媒体在本地加密后才上行，中转服务只看得到密文。state.encrypted 如实反映是否真的开了。',
          '浏览器不支持 insertable streams 时会降级为不加密，encrypted=false，UI 必须标出来而不是假装安全。',
          '想换通话界面就 replaces 掉 core.callbar；想做通话字幕、录音提示、来电铃声都可以包装 calls.* 方法。',
          '事件：calls.joined / calls.left。参与者的静音与摄像头变化通过 state.peers 反映。'
        ]
      },
      {
        kind: 'text',
        text: '部署前提：服务端要开启音视频支持（官方试用站已开通）。自建步骤见仓库 deploy/LIVEKIT.md——注意媒体服务必须公网可达、https 下要用 wss、UDP 媒体端口要在云安全组与防火墙两处放行。前端自动获取媒体地址，不需要插件配置。服务端没开启时 join 返回明确错误而不是静默失败。'
      }
    ]
  },
  {
    id: 'render-api',
    title: '消息呈现、主题与存储',
    blocks: [
      {
        kind: 'text',
        text: '渲染器决定某类消息在你的界面上长什么样。注册后，宿主把消息的语义（类型与数据）发给插件 ui，由插件自己画。'
      },
      { kind: 'table', head: ['接口', '作用', '权限'], rows: RENDER_API },
      {
        kind: 'code',
        code: `// worker：接管 "com.example.poll" 类型的消息
chatcraft.renderers.register({ id: 'poll', types: ['com.example.poll'], priority: 10 });

// ui：收到宿主发来的上下文后自己画
chatcraft.onInit((context) => {
  if (context.kind !== 'renderer') return;
  const { type, payload } = context.part;
  document.body.innerHTML = '<b>' + payload.question + '</b>';
  chatcraft.resize(document.body.scrollHeight);
});`
      },
      {
        kind: 'text',
        text: '渲染器可以声明 hiddenTypes：这些信封是纯数据（例如投票记录），参与统计但不在时间线占位，避免刷屏。整条消息只有信封且都被隐藏时，这条消息完全不显示。'
      },
      {
        kind: 'code',
        code: `chatcraft.renderers.register({
  id: 'card',
  types: ['com.example.poll.create', 'com.example.poll.vote'],
  hiddenTypes: ['com.example.poll.vote'],
  priority: 60
});`
      },
      {
        kind: 'text',
        text: '主题变量统一以 --cc- 开头。贡献（contribute）只在插件启用期间生效，关闭后自动撤回。'
      }
    ]
  },
  {
    id: 'events',
    title: '订阅事件',
    blocks: [
      {
        kind: 'text',
        text: '事件是脱敏后的语义通知，不含任何底层细节。订阅返回取消函数。'
      },
      { kind: 'table', head: ['事件', '内容', '权限'], rows: EVENT_API },
      {
        kind: 'code',
        code: `const off = chatcraft.events.on('message.received', (event) => {
  console.log(event.roomId, event.body);
});`
      },
      {
        kind: 'text',
        text: 'worker 与 ui 之间没有直接通道。用 chatcraft.events.emit(type, payload) 发一个自己命名空间的事件（类型必须以「插件 id.」开头），宿主会广播到该插件的 worker 与所有界面 iframe。这类内部事件不占额外能力。'
      },
      {
        kind: 'code',
        code: `// ui 侧：改完配置通知 worker
await chatcraft.storage.set('settings', settings);
await chatcraft.events.emit('com.example.hello.apply', { settings });

// worker 侧：收到就重算
chatcraft.events.on('com.example.hello.apply', async () => {
  const settings = await chatcraft.storage.get('settings', {});
  // ……应用
});`
      }
    ]
  },
  {
    id: 'calls',
    title: '调用能力',
    blocks: [
      {
        kind: 'text',
        text: '需要动手做事时用 chatcraft.call。参数只写业务字段，宿主自己补齐上下文。'
      },
      { kind: 'table', head: ['调用', '参数', '权限'], rows: CALL_API },
      {
        kind: 'code',
        code: `await chatcraft.call('messages.send', [roomId, '你好，这是一条插件发的消息']);`
      }
    ]
  },
  {
    id: 'lifecycle',
    title: '启用、关闭与热加载',
    blocks: [
      {
        kind: 'list',
        items: [
          '启用：宿主创建沙箱并运行 worker；已授权的能力立即可用。',
          '关闭：沙箱销毁，插件注册的模块、渲染器、订阅、主题贡献全部撤销，界面回到没装过的样子。',
          '重新加载：改完代码粘贴回去点「重新加载」，立即用新代码重建沙箱，不用刷新页面。',
          '插件列表、授权、主题设置与插件数据（界面方案等）随账号同步，换设备登录同一账号自动恢复。',
          '同一台设备上切换账号互不干扰；同步状态可在「设置 → 常规」查看，也能手动立即同步。'
        ]
      }
    ]
  },
  {
    id: 'e2ee-impact',
    title: '加密会话与群可见性',
    blocks: [
      {
        kind: 'text',
        text: '私聊可以开启端到端加密。开启后你读到的 body 是密文信封，不是明文——messages.history 与实时事件都一样。'
      },
      {
        kind: 'list',
        items: [
          '想显示明文要注册渲染器接管 top.chatcraft.e2ee.message，但官方已内置，通常不需要重复做。',
          '不要把加密正文写进自己的存储或发往别处。用户开启加密就是不想让内容离开这两台设备。',
          '依赖明文的功能（关键词匹配、统计、摘要）在加密会话里天然失效，请在界面里明确说明而不是静默出错。'
        ]
      },
      {
        kind: 'text',
        text: '用 chatcraft.e2eeStatus(roomId) 主动查状态，不占额外能力。它只回元信息，不给密钥也不给明文。'
      },
      {
        kind: 'code',
        code: `const s = await chatcraft.e2eeStatus(roomId);
// { state: 'absent'|'locked'|'unlocked',
//   enabled: bool,      该会话是否开了加密
//   canDecrypt: bool,   本机能否解密
//   hasPeerKey: bool }  是否已拿到对方公钥

if (s.enabled) {
  // 明确告诉用户你的功能在这里不生效，别静默跳过
}`
      },
      {
        kind: 'text',
        text: '不传 roomId 时返回 { state, enabledRooms }，可用来列出所有已加密的会话。也可以直接看消息体里有没有 top.chatcraft.e2ee.message 信封。'
      },
      {
        kind: 'text',
        text: '官方插件的适配做法可供参考：哨兵认出加密信封就跳过匹配（拿密文匹配会产生假命中），并写一条提示 + 面板横幅说明原因；投票在加密会话里直接拒绝发起，因为题目与选项需要被统计、会以明文发送；会话中途开启加密后，已有投票卡片会标注「之后的投票收不到了」。风格类插件只改 CSS，不受影响。'
      },
      {
        kind: 'text',
        text: '群分公开／私密／隐秘三级。私密与隐秘群不出现在 rooms.directory 的结果里——这是服务端按权限过滤的，不是 bug。做「全群统计」类功能时只能覆盖当前用户有权看到的群。'
      }
    ]
  },
  {
    id: 'security',
    title: '安全边界',
    blocks: [
      {
        kind: 'list',
        items: [
          '逻辑在 Worker 里，界面在沙箱页面里：没有网络，没有宿主对象，读不到其他插件的数据。',
          '插件只能通过 chatcraft 桥调用宿主；每次调用都按授权校验，并写入审计日志（可在插件页查看）。',
          '模块 id 必须带插件前缀，避免互相覆盖；渲染错误只影响插件自己的模块。',
          '底层的驱动与通信协议不对插件开放，文档里也不描述它们。插件看到的是语义（会话、消息、成员），不是实现。',
          '布局值只接受白名单属性，含分号、url()、expression 之类的值一律丢弃，避免借样式注入。'
        ]
      }
    ]
  }
];
