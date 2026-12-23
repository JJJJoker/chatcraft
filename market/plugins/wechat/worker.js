// 微信风格 · 逻辑侧
//
// 目标：浅色、绿色强调、左侧窄图标栏 + 会话列表、消息左右分栏气泡。
// 布局改造靠 modules.move / resize，视觉靠 theme + 全局 CSS。

const APPLY_EVENT = 'top.chatcraft.wechat.apply';
const KEY = 'settings';

const THEMES = {
  light: {
    name: '经典浅色',
    tokens: {
      '--cc-bg': '#f5f5f5',
      '--cc-panel': '#ffffff',
      '--cc-border': '#e3e3e3',
      '--cc-text': '#191919',
      '--cc-muted': '#8a8a8a',
      '--cc-accent': '#07c160',
      '--cc-error': '#fa5151',
      '--cc-danger': '#fa5151',
      '--cc-radius': '6px'
    },
    mine: '#95ec69',
    mineText: '#191919',
    other: '#ffffff',
    listBg: '#f7f7f7',
    railBg: '#2e2e2e'
  },
  dark: {
    name: '深色',
    tokens: {
      '--cc-bg': '#111111',
      '--cc-panel': '#1e1e1e',
      '--cc-border': '#2c2c2c',
      '--cc-text': '#d6d6d6',
      '--cc-muted': '#7a7a7a',
      '--cc-accent': '#07c160',
      '--cc-error': '#fa5151',
      '--cc-danger': '#fa5151',
      '--cc-radius': '6px'
    },
    mine: '#2b5c33',
    mineText: '#e6e6e6',
    other: '#262626',
    listBg: '#181818',
    railBg: '#0a0a0a'
  }
};

const DEFAULTS = { theme: 'light', bubbles: true, compact: false, hideActions: true };

function buildCss(theme, options) {
  const bubble = options.bubbles
    ? `
/* 消息气泡：别人靠左白底，自己靠右绿底 */
.message .text {
  display: inline-block;
  max-width: min(560px, 72%);
  padding: 8px 12px;
  border-radius: 4px;
  background: ${theme.other};
  border: 1px solid ${theme.tokens['--cc-border']};
  position: relative;
  line-height: 1.55;
}

.message.mine .message-row { flex-direction: row-reverse; }
.message.mine .message-main { display: flex; flex-direction: column; align-items: flex-end; }
.message.mine .meta { text-align: right; }
.message.mine .text {
  background: ${theme.mine};
  color: ${theme.mineText};
  border-color: transparent;
}
.message.mine .reactions { justify-content: flex-end; }
.message.mine .attachments { justify-content: flex-end; }
`
    : '';

  const compact = options.compact
    ? `
.messages { gap: 6px; padding: 10px 12px; }
.message .meta { font-size: 11px; }
.room-item { padding: 7px 10px; }
`
    : `
.messages { gap: 14px; padding: 16px 18px; }
`;

  return `
/* ===== 微信风格 ===== */
body { background: ${theme.tokens['--cc-bg']}; }

.sidebar {
  background: ${theme.listBg};
  border-right: 1px solid ${theme.tokens['--cc-border']};
}

.sidebar-header {
  background: ${theme.listBg};
  border-bottom: 1px solid ${theme.tokens['--cc-border']};
  padding: 10px 12px;
}

.room-header {
  background: ${theme.tokens['--cc-panel']};
  border-bottom: 1px solid ${theme.tokens['--cc-border']};
  padding: 12px 16px;
}

.room-title h2 { font-size: 15px; font-weight: 500; }

/* 会话列表：方角、整行高亮、无圆角卡片感 */
.room-item {
  border-radius: 0;
  margin: 0;
  width: 100%;
  padding: 11px 14px;
  border: none;
  border-bottom: 1px solid color-mix(in srgb, ${theme.tokens['--cc-border']} 55%, transparent);
}

.room-item:hover { background: color-mix(in srgb, ${theme.tokens['--cc-border']} 45%, transparent); }

.room-item.active {
  background: color-mix(in srgb, ${theme.tokens['--cc-border']} 80%, transparent);
  border-color: transparent;
  border-bottom: 1px solid color-mix(in srgb, ${theme.tokens['--cc-border']} 55%, transparent);
}

.list-title {
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0.02em;
  padding: 8px 14px 4px;
  color: ${theme.tokens['--cc-muted']};
}

.avatar { border-radius: 4px !important; }

${bubble}
${compact}

.composer {
  background: ${theme.tokens['--cc-panel']};
  border-top: 1px solid ${theme.tokens['--cc-border']};
  padding: 10px 14px;
}

.composer textarea {
  background: ${theme.tokens['--cc-bg']};
  border: 1px solid ${theme.tokens['--cc-border']};
  border-radius: 4px;
}

.composer button:last-child {
  background: ${theme.tokens['--cc-accent']};
  border-color: ${theme.tokens['--cc-accent']};
  color: #fff;
  border-radius: 4px;
  font-weight: 500;
}

.badge {
  background: ${theme.tokens['--cc-error']};
  border-radius: 999px;
  font-weight: 600;
}

.reaction {
  border-radius: 4px;
  background: ${theme.tokens['--cc-panel']};
}

.dialog, .search-panel, .install-box, .plugin {
  background: ${theme.tokens['--cc-panel']};
  border-radius: 8px;
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.16);
}

.settings-tabs button.on {
  background: ${theme.tokens['--cc-accent']};
  border-color: ${theme.tokens['--cc-accent']};
  color: #fff;
}

.messages::-webkit-scrollbar, .lists::-webkit-scrollbar { width: 6px; }
.messages::-webkit-scrollbar-thumb, .lists::-webkit-scrollbar-thumb {
  background: color-mix(in srgb, ${theme.tokens['--cc-muted']} 40%, transparent);
  border-radius: 3px;
}
`;
}

let current = [];

async function undoAll() {
  for (const off of current.reverse()) {
    try {
      if (typeof off === 'function') await off();
    } catch {
      /* ignore */
    }
  }
  current = [];
}

/** 应用一套配置。自己的消息由内核标了 .mine，CSS 据此左右分栏。 */
async function apply(settings) {
  const theme = THEMES[settings.theme] ?? THEMES.light;
  await undoAll();
  current.push(await chatcraft.theme.contribute(theme.tokens));
  current.push(await chatcraft.modules.decorate('core.layout', { css: buildCss(theme, settings) }));
  current.push(await chatcraft.modules.resize('core.sidebar', { width: settings.compact ? '240px' : '280px' }));
  if (settings.hideActions) {
    // 微信没有「新建群 / 加好友」两个大按钮并排在顶部，收进右上角加号菜单更符合直觉。
    current.push(await chatcraft.modules.resize('sidebar.actions', { padding: '6px 10px' }));
  }
}

chatcraft.modules.register({
  id: 'top.chatcraft.wechat.panel',
  // 设置面板归到「设置 → 插件 → 本插件详情」里，不占侧边栏一级 tab。
  slot: 'plugin.settings',
  title: '微信',
  order: 42,
  height: 380
});

chatcraft.events.on(APPLY_EVENT, async () => {
  const settings = await chatcraft.storage.get(KEY, DEFAULTS);
  await apply(settings);
});

(async () => {
  try {
    const saved = await chatcraft.storage.get(KEY, null);
    const settings = saved ?? DEFAULTS;
    if (!saved) await chatcraft.storage.set(KEY, settings);
    await apply(settings);
  } catch (error) {
    console.error('[wechat] 初始化失败', error);
  }
})();
