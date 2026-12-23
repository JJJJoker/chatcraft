// 禅意纸感 · 逻辑侧
//
// 布局上和别的风格不同：会话列表收窄成「书架」，消息区居中限宽像阅读页，
// 头像与元信息弱化，正文用衬线字体。适合长文讨论。

const APPLY_EVENT = 'top.chatcraft.zen.apply';
const KEY = 'settings';

const THEMES = {
  paper: {
    name: '宣纸',
    tokens: {
      '--cc-bg': '#f4f1ea',
      '--cc-panel': '#fbf9f4',
      '--cc-border': '#e0d9cb',
      '--cc-text': '#2f2a24',
      '--cc-muted': '#8c8375',
      '--cc-accent': '#9a6b4f',
      '--cc-error': '#b4453c',
      '--cc-danger': '#b4453c',
      '--cc-radius': '3px'
    },
    rule: '#ddd4c2'
  },
  ink: {
    name: '墨黑',
    tokens: {
      '--cc-bg': '#16150f',
      '--cc-panel': '#1e1d16',
      '--cc-border': '#33312a',
      '--cc-text': '#e8e3d6',
      '--cc-muted': '#8f887a',
      '--cc-accent': '#c9a227',
      '--cc-error': '#d9534f',
      '--cc-danger': '#d9534f',
      '--cc-radius': '3px'
    },
    rule: '#3a382f'
  },
  sage: {
    name: '苔绿',
    tokens: {
      '--cc-bg': '#eef2ec',
      '--cc-panel': '#f7faf6',
      '--cc-border': '#d5dfd2',
      '--cc-text': '#26302a',
      '--cc-muted': '#7d8a80',
      '--cc-accent': '#4f7a5b',
      '--cc-error': '#b4453c',
      '--cc-danger': '#b4453c',
      '--cc-radius': '3px'
    },
    rule: '#cfdccb'
  }
};

const DEFAULTS = { theme: 'paper', serif: true, narrow: true, quietMeta: true, rules: true };

function buildCss(theme, options) {
  const serif = options.serif
    ? `
.message .text, .room-title h2 {
  font-family: 'Songti SC', 'Noto Serif CJK SC', 'Source Han Serif SC', Georgia, serif;
}
.message .text { font-size: 15.5px; line-height: 1.85; letter-spacing: 0.01em; }
`
    : '';

  // 阅读页：消息区限宽居中
  const narrow = options.narrow
    ? `
.messages {
  max-width: 720px;
  margin: 0 auto;
  width: 100%;
  padding: 28px 24px 20px;
}
.composer-wrap { max-width: 720px; margin: 0 auto; width: 100%; }
.room-header > * { max-width: 720px; }
`
    : '';

  const quiet = options.quietMeta
    ? `
.message .avatar { width: 24px !important; height: 24px !important; font-size: 10px !important; opacity: 0.72; }
.message .meta { font-size: 11px; letter-spacing: 0.04em; opacity: 0.7; }
.message .meta strong { font-weight: 500; }
.reaction.add { opacity: 0.25; }
.message:hover .reaction.add { opacity: 0.8; }
`
    : '';

  const rules = options.rules
    ? `
.message { padding-bottom: 16px; border-bottom: 1px solid ${theme.rule}; }
.message:last-child { border-bottom: none; }
`
    : '';

  return `
/* ===== 禅意纸感 ===== */
body { background: ${theme.tokens['--cc-bg']}; }

.sidebar {
  background: color-mix(in srgb, ${theme.tokens['--cc-bg']} 88%, ${theme.tokens['--cc-panel']});
  border-right: 1px solid ${theme.tokens['--cc-border']};
}

.sidebar-header, .room-header {
  background: transparent;
  border-bottom: 1px solid ${theme.tokens['--cc-border']};
}

.room-header { padding: 16px 24px; }
.room-title h2 { font-size: 17px; font-weight: 500; letter-spacing: 0.03em; }

/* 会话列表像书架目录：无卡片、细分隔线、左侧竖标记 */
.room-item {
  border-radius: 0;
  margin: 0;
  width: 100%;
  padding: 9px 14px 9px 16px;
  border: none;
  border-left: 2px solid transparent;
  font-size: 13.5px;
}

.room-item:hover {
  background: color-mix(in srgb, ${theme.tokens['--cc-accent']} 7%, transparent);
  border-left-color: color-mix(in srgb, ${theme.tokens['--cc-accent']} 35%, transparent);
}

.room-item.active {
  background: color-mix(in srgb, ${theme.tokens['--cc-accent']} 11%, transparent);
  border-left-color: ${theme.tokens['--cc-accent']};
  border-color: transparent;
  border-left: 2px solid ${theme.tokens['--cc-accent']};
  font-weight: 500;
}

.list-title {
  font-size: 10px;
  letter-spacing: 0.22em;
  text-transform: uppercase;
  padding: 14px 14px 6px 16px;
  opacity: 0.6;
}

.avatar { border-radius: 2px !important; }

${serif}
${narrow}
${quiet}
${rules}

.messages { gap: 20px; }

.composer {
  background: transparent;
  border-top: 1px solid ${theme.tokens['--cc-border']};
  padding: 14px 24px 18px;
}

.composer textarea {
  background: ${theme.tokens['--cc-panel']};
  border: 1px solid ${theme.tokens['--cc-border']};
  border-radius: 2px;
  line-height: 1.7;
}

.composer button:last-child {
  background: transparent;
  border: 1px solid ${theme.tokens['--cc-accent']};
  color: ${theme.tokens['--cc-accent']};
  border-radius: 2px;
  letter-spacing: 0.08em;
}

.badge {
  background: ${theme.tokens['--cc-accent']};
  border-radius: 2px;
  font-weight: 500;
}

.reaction { border-radius: 2px; background: transparent; }

.dialog, .search-panel, .install-box, .plugin {
  background: ${theme.tokens['--cc-panel']};
  border-radius: 3px;
  box-shadow: 0 10px 34px rgba(0, 0, 0, 0.12);
}

.settings-tabs button.on {
  background: transparent;
  border-color: ${theme.tokens['--cc-accent']};
  color: ${theme.tokens['--cc-accent']};
}

.messages::-webkit-scrollbar, .lists::-webkit-scrollbar { width: 5px; }
.messages::-webkit-scrollbar-thumb, .lists::-webkit-scrollbar-thumb {
  background: color-mix(in srgb, ${theme.tokens['--cc-muted']} 32%, transparent);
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

async function apply(settings) {
  const theme = THEMES[settings.theme] ?? THEMES.paper;
  await undoAll();
  current.push(await chatcraft.theme.contribute(theme.tokens));
  current.push(await chatcraft.modules.decorate('core.layout', { css: buildCss(theme, settings) }));
  // 布局差异：侧栏收窄，给阅读区留白
  current.push(await chatcraft.modules.resize('core.sidebar', { width: '224px' }));
}

chatcraft.modules.register({
  id: 'top.chatcraft.zen.panel',
  // 设置面板归到「设置 → 插件 → 本插件详情」里，不占侧边栏一级 tab。
  slot: 'plugin.settings',
  title: '纸感',
  order: 43,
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
    console.error('[zen] 初始化失败', error);
  }
})();
