// 终端风格 · 逻辑侧
//
// 布局差异最大的一套：会话列表移到顶部变成横向 tab 条，
// 主区占满宽度，等宽字体、扫描线、光标闪烁。像 IRC / mutt。

const APPLY_EVENT = 'top.chatcraft.terminal.apply';
const KEY = 'settings';

const THEMES = {
  green: {
    name: '绿磷',
    tokens: {
      '--cc-bg': '#050a05',
      '--cc-panel': '#0a140a',
      '--cc-border': '#1d3a1d',
      '--cc-text': '#7dff9b',
      '--cc-muted': '#3f8f52',
      '--cc-accent': '#39ff6a',
      '--cc-error': '#ff5555',
      '--cc-danger': '#ff5555',
      '--cc-radius': '0px'
    },
    glow: '#39ff6a'
  },
  amber: {
    name: '琥珀',
    tokens: {
      '--cc-bg': '#0a0703',
      '--cc-panel': '#14100a',
      '--cc-border': '#3a2c14',
      '--cc-text': '#ffc46b',
      '--cc-muted': '#96702f',
      '--cc-accent': '#ffb000',
      '--cc-error': '#ff6b6b',
      '--cc-danger': '#ff6b6b',
      '--cc-radius': '0px'
    },
    glow: '#ffb000'
  },
  ice: {
    name: '冰蓝',
    tokens: {
      '--cc-bg': '#03080c',
      '--cc-panel': '#08131a',
      '--cc-border': '#123040',
      '--cc-text': '#8fdcff',
      '--cc-muted': '#3d7893',
      '--cc-accent': '#22d3ee',
      '--cc-error': '#ff6b6b',
      '--cc-danger': '#ff6b6b',
      '--cc-radius': '0px'
    },
    glow: '#22d3ee'
  }
};

const DEFAULTS = { theme: 'green', scanlines: true, mono: true, topTabs: true, prompt: true };

function buildCss(theme, options) {
  const mono = options.mono
    ? `
body, .message .text, .composer textarea, .room-item, .list-title, button, input, textarea, select {
  font-family: 'SF Mono', 'JetBrains Mono', Menlo, Consolas, 'Courier New', monospace !important;
}
.message .text { font-size: 13.5px; line-height: 1.65; }
`
    : '';

  const scanlines = options.scanlines
    ? `
body::after {
  content: '';
  position: fixed;
  inset: 0;
  z-index: 9999;
  pointer-events: none;
  background: repeating-linear-gradient(
    to bottom,
    rgba(0, 0, 0, 0) 0px,
    rgba(0, 0, 0, 0) 2px,
    rgba(0, 0, 0, 0.16) 3px,
    rgba(0, 0, 0, 0.16) 4px
  );
  mix-blend-mode: multiply;
}
.message .text { text-shadow: 0 0 6px ${theme.glow}55; }
`
    : '';

  // 布局改造：侧栏变顶部横条
  const topTabs = options.topTabs
    ? `
.main {
  display: flex !important;
  flex-direction: column !important;
  grid-template-columns: none !important;
}

.sidebar {
  width: 100% !important;
  height: auto !important;
  max-height: none !important;
  border-right: none !important;
  border-bottom: 1px solid ${theme.tokens['--cc-border']};
  flex: none;
}

/* 顶部条要紧凑：品牌与操作挤一行，会话横排一行 */
.sidebar-header { padding: 5px 12px; border-bottom: none; }
.sidebar-header h1, .sidebar-header .brand { font-size: 13px !important; }
.sidebar-actions {
  display: flex !important;
  grid-template-columns: none !important;
  gap: 6px;
  padding: 4px 12px;
  border-bottom: 1px solid ${theme.tokens['--cc-border']};
}
.sidebar-actions button { padding: 3px 10px; font-size: 11px; min-height: 0; }

/* tabs-area 原本是纵向 flex（tab 条 + 内容），横排后不能再让它撑高 */
.tabs-area { flex: none !important; flex-direction: row !important; align-items: center; overflow: visible; min-height: 0; }
.tabs { display: flex !important; flex-direction: row !important; gap: 0; border-bottom: none !important; flex: none; padding: 4px 8px; }
.tabs button { border-radius: 0 !important; border-bottom: 2px solid transparent !important; padding: 5px 12px; font-size: 11px; }
.tabs button.on, .tabs button[aria-selected='true'] { border-bottom-color: ${theme.tokens['--cc-accent']} !important; }

/* tab-body 与 lists 原本 flex:1 会吃掉高度，横排时改成按内容 */
.tab-body { flex: 1 !important; min-width: 0; flex-direction: row !important; align-items: center; }
.lists { display: flex !important; flex: 1 !important; flex-direction: row !important; overflow-x: auto; gap: 8px; padding: 0 8px; align-items: center; min-height: 0; }
.list-title { display: none !important; }
.rooms { display: flex !important; flex-direction: row !important; gap: 4px; flex: none; }
.rooms li { flex: none; }
.room-item {
  width: auto !important;
  white-space: nowrap;
  padding: 4px 10px !important;
  border: 1px solid ${theme.tokens['--cc-border']} !important;
  font-size: 11.5px;
}
.room-item.active { border-color: ${theme.tokens['--cc-accent']} !important; }
.room-item .avatar { display: none !important; }

/* 页脚（设置入口）在横排模式下收进顶部操作行右侧 */
.sidebar-footer { display: none !important; }
.sidebar-tabs-slot { flex: none !important; }
.room { flex: 1; min-height: 0; }
.messages { padding: 12px 16px; }
`
    : '';

  const prompt = options.prompt
    ? `
.composer textarea::placeholder { color: ${theme.tokens['--cc-muted']}; }
.message .meta strong::before { content: '<'; opacity: .6; }
.message .meta strong::after { content: '>'; opacity: .6; }
.message .meta time::before { content: '['; opacity: .5; }
.message .meta time::after { content: ']'; opacity: .5; }
.composer button:last-child::after {
  content: '_';
  animation: cc-blink 1.05s step-end infinite;
  margin-left: 2px;
}
@keyframes cc-blink { 0%, 50% { opacity: 1; } 51%, 100% { opacity: 0; } }
`
    : '';

  return `
/* ===== 终端风格 ===== */
body { background: ${theme.tokens['--cc-bg']}; }

* { border-radius: 0 !important; }

.sidebar, .sidebar-header, .room-header, .composer {
  background: ${theme.tokens['--cc-panel']};
  border-color: ${theme.tokens['--cc-border']};
}

.room-header { padding: 8px 14px; }
.room-title h2 { font-size: 13px; letter-spacing: 0.06em; text-transform: uppercase; }
.room-title h2::before { content: '# '; opacity: .6; }

.avatar { border-radius: 0 !important; }

.room-item:hover { background: ${theme.tokens['--cc-border']}; }
.room-item.active {
  background: ${theme.tokens['--cc-border']};
  border-color: ${theme.tokens['--cc-accent']};
  color: ${theme.tokens['--cc-accent']};
}

.list-title { font-size: 10px; letter-spacing: 0.2em; text-transform: uppercase; }
.list-title::before { content: '-- '; }
.list-title::after { content: ' --'; }

${mono}
${scanlines}
${topTabs}
${prompt}

.composer textarea {
  background: ${theme.tokens['--cc-bg']};
  border: 1px solid ${theme.tokens['--cc-border']};
  caret-color: ${theme.tokens['--cc-accent']};
}

.composer button:last-child {
  background: transparent;
  border: 1px solid ${theme.tokens['--cc-accent']};
  color: ${theme.tokens['--cc-accent']};
  text-transform: uppercase;
  letter-spacing: 0.1em;
  font-size: 11px;
}

.badge { background: ${theme.tokens['--cc-accent']}; color: ${theme.tokens['--cc-bg']}; font-weight: 700; }
.reaction { background: transparent; border-color: ${theme.tokens['--cc-border']}; }

.dialog, .search-panel, .install-box, .plugin {
  background: ${theme.tokens['--cc-panel']};
  border: 1px solid ${theme.tokens['--cc-accent']};
  box-shadow: 0 0 0 1px ${theme.tokens['--cc-bg']}, 0 0 30px ${theme.glow}33;
}

.settings-tabs button.on {
  background: ${theme.tokens['--cc-accent']};
  color: ${theme.tokens['--cc-bg']};
  border-color: ${theme.tokens['--cc-accent']};
}

.messages::-webkit-scrollbar, .lists::-webkit-scrollbar { width: 6px; height: 6px; }
.messages::-webkit-scrollbar-thumb, .lists::-webkit-scrollbar-thumb { background: ${theme.tokens['--cc-border']}; }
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

async function apply(settings) {
  const theme = THEMES[settings.theme] ?? THEMES.green;
  await undoAll();
  current.push(await chatcraft.theme.contribute(theme.tokens));
  current.push(await chatcraft.modules.decorate('core.layout', { css: buildCss(theme, settings) }));
  // 顶部横条模式下侧栏要占满宽度；否则回到常规窄栏。
  current.push(
    await chatcraft.modules.resize('core.sidebar', settings.topTabs ? { width: '100%' } : { width: '250px' })
  );
}

chatcraft.modules.register({
  id: 'top.chatcraft.terminal.panel',
  // 设置面板归到「设置 → 插件 → 本插件详情」里，不占侧边栏一级 tab。
  slot: 'plugin.settings',
  title: '终端',
  order: 44,
  height: 400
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
    console.error('[terminal] 初始化失败', error);
  }
})();
