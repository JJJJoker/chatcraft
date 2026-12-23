// 极光玻璃 · 逻辑侧
//
// 风格插件的通用套路：
// 1. theme.contribute 换配色 token；
// 2. modules.decorate('core.layout', { css }) 注入全局样式（css 原样进 head，可写任意选择器）；
// 3. modules.resize 调布局尺寸。
// 所有改动都返回撤销句柄，插件关闭时宿主自动全部还原。
//
// 面板（ui 侧）把选择存进 storage 并发一个约定事件；这里订阅后重算样式。
// worker 与 ui 没有直接 RPC 通道，用「storage + 事件」解耦。

const APPLY_EVENT = 'top.chatcraft.aurora.apply';
const KEY = 'settings';

const PALETTES = {
  mist: {
    name: '晨雾（浅）',
    tokens: {
      '--cc-bg': '#f4f6fb',
      '--cc-panel': '#ffffff',
      '--cc-border': '#dfe4ef',
      '--cc-text': '#1e2330',
      '--cc-muted': '#6a7385',
      '--cc-accent': '#6d5ce7',
      '--cc-error': '#dc4b5d',
      '--cc-radius': '14px'
    },
    glowA: '#a5b4fc',
    glowB: '#c4b5fd',
    glowC: '#99f6e4'
  },
  violet: {
    name: '紫罗兰',
    tokens: {
      '--cc-bg': '#0d0a1f',
      '--cc-panel': '#171334',
      '--cc-border': '#2e2560',
      '--cc-text': '#ece9ff',
      '--cc-muted': '#9b93c9',
      '--cc-accent': '#a78bfa',
      '--cc-error': '#fb7185',
      '--cc-radius': '14px'
    },
    glowA: '#7c3aed',
    glowB: '#2563eb',
    glowC: '#db2777'
  },
  ocean: {
    name: '深海',
    tokens: {
      '--cc-bg': '#04121c',
      '--cc-panel': '#0a2233',
      '--cc-border': '#164055',
      '--cc-text': '#e2f4ff',
      '--cc-muted': '#7fa8bf',
      '--cc-accent': '#22d3ee',
      '--cc-error': '#f87171',
      '--cc-radius': '14px'
    },
    glowA: '#0891b2',
    glowB: '#0d9488',
    glowC: '#4f46e5'
  },
  sunset: {
    name: '暮色',
    tokens: {
      '--cc-bg': '#1a0d16',
      '--cc-panel': '#2b1424',
      '--cc-border': '#4a2340',
      '--cc-text': '#ffe9f2',
      '--cc-muted': '#c99bb4',
      '--cc-accent': '#fb923c',
      '--cc-error': '#f43f5e',
      '--cc-radius': '14px'
    },
    glowA: '#ea580c',
    glowB: '#be185d',
    glowC: '#7c2d12'
  }
};

const DEFAULTS = { palette: 'mist', glow: true, blur: true, bubbles: true, rounded: true, wide: false };

/** 判断十六进制底色是否偏亮。 */
function isLight(hex) {
  const value = String(hex).replace('#', '');
  if (value.length !== 6) return false;
  const r = parseInt(value.slice(0, 2), 16);
  const g = parseInt(value.slice(2, 4), 16);
  const b = parseInt(value.slice(4, 6), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 > 140;
}

/** 生成整套 CSS。玻璃拟态：半透明面板 + 背景光斑 + 模糊。 */
function buildCss(palette, options) {
  // 浅色配色下光斑与阴影都要收敛，否则糊成一片。
  const light = isLight(palette.tokens['--cc-bg']);
  const blur = options.blur ? 'backdrop-filter: blur(18px) saturate(140%);' : '';
  const glow = options.glow
    ? `
body::before {
  content: '';
  position: fixed;
  inset: -20%;
  z-index: 0;
  pointer-events: none;
  background:
    radial-gradient(38% 42% at 18% 22%, ${palette.glowA}${light ? '30' : '55'} 0%, transparent 62%),
    radial-gradient(34% 38% at 82% 18%, ${palette.glowB}${light ? '28' : '4d'} 0%, transparent 60%),
    radial-gradient(42% 46% at 62% 88%, ${palette.glowC}${light ? '26' : '45'} 0%, transparent 64%);
  filter: blur(30px);
}`
    : '';
  const radius = options.rounded ? '18px' : '10px';
  const bubble = options.bubbles
    ? `
.message .text {
  display: inline-block;
  padding: 9px 13px;
  border-radius: 4px ${radius} ${radius} ${radius};
  background: color-mix(in srgb, var(--cc-panel) 78%, transparent);
  border: 1px solid color-mix(in srgb, var(--cc-border) 70%, transparent);
  ${blur}
  box-shadow: 0 4px 16px rgba(30, 35, 48, ${light ? '0.07' : '0.28'});
}
`
    : '';

  return `
/* ===== 极光玻璃 ===== */
${glow}

.main, .sidebar, .room, .settings { position: relative; z-index: 1; }

.sidebar {
  background: color-mix(in srgb, var(--cc-panel) 62%, transparent);
  ${blur}
  border-right: 1px solid color-mix(in srgb, var(--cc-border) 80%, transparent);
}

.room { background: transparent; }

.sidebar-header, .room-header {
  background: color-mix(in srgb, var(--cc-panel) 55%, transparent);
  ${blur}
  border-bottom: 1px solid color-mix(in srgb, var(--cc-border) 65%, transparent);
}

.sidebar-actions button, .composer, .settings-tabs button {
  background: color-mix(in srgb, var(--cc-panel) 66%, transparent);
  ${blur}
}

.room-item {
  border-radius: ${radius};
  margin: 2px 8px;
  width: calc(100% - 16px);
  transition: background 0.18s ease, transform 0.18s ease;
}

.room-item:hover {
  background: color-mix(in srgb, var(--cc-accent) 14%, transparent);
  transform: translateX(2px);
}

.room-item.active {
  background: linear-gradient(
    100deg,
    color-mix(in srgb, var(--cc-accent) 30%, transparent),
    color-mix(in srgb, var(--cc-accent) 10%, transparent)
  );
  border-color: color-mix(in srgb, var(--cc-accent) 55%, transparent);
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--cc-accent) 22%, transparent),
              0 8px 24px color-mix(in srgb, var(--cc-accent) 16%, transparent);
}

.list-title {
  letter-spacing: 0.14em;
  text-transform: uppercase;
  font-size: 10px;
  opacity: 0.75;
  padding-left: 14px;
}

.avatar {
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--cc-accent) 26%, transparent),
              0 3px 10px rgba(30, 35, 48, ${light ? '0.10' : '0.3'});
}

${bubble}

.composer {
  border-top: 1px solid color-mix(in srgb, var(--cc-border) 70%, transparent);
  border-radius: ${radius} ${radius} 0 0;
}

.composer textarea {
  background: color-mix(in srgb, var(--cc-bg) 55%, transparent);
  border-radius: ${radius};
}

.composer button:last-child {
  background: linear-gradient(135deg, var(--cc-accent), color-mix(in srgb, var(--cc-accent) 55%, #ffffff));
  border-color: transparent;
  color: #fff;
  font-weight: 600;
  box-shadow: 0 6px 20px color-mix(in srgb, var(--cc-accent) 34%, transparent);
}

.badge {
  background: linear-gradient(135deg, var(--cc-accent), color-mix(in srgb, var(--cc-accent) 60%, #fff));
  box-shadow: 0 2px 10px color-mix(in srgb, var(--cc-accent) 40%, transparent);
}

.reaction {
  background: color-mix(in srgb, var(--cc-panel) 70%, transparent);
  ${blur}
}

.dialog, .search-panel, .install-box, .plugin {
  background: color-mix(in srgb, var(--cc-panel) 82%, transparent);
  ${blur}
  border-radius: ${radius};
  box-shadow: 0 16px 44px rgba(30, 35, 48, ${light ? '0.10' : '0.45'});
}

.messages::-webkit-scrollbar, .lists::-webkit-scrollbar { width: 8px; }
.messages::-webkit-scrollbar-thumb, .lists::-webkit-scrollbar-thumb {
  background: color-mix(in srgb, var(--cc-accent) 34%, transparent);
  border-radius: 8px;
}
`;
}

let current = [];

async function undoAll() {
  for (const off of current.reverse()) {
    try {
      if (typeof off === 'function') await off();
    } catch {
      /* 已失效的撤销忽略 */
    }
  }
  current = [];
}

async function apply(settings) {
  const palette = PALETTES[settings.palette] ?? PALETTES.mist;
  await undoAll();
  current.push(await chatcraft.theme.contribute(palette.tokens));
  current.push(await chatcraft.modules.decorate('core.layout', { css: buildCss(palette, settings) }));
  if (settings.wide) {
    current.push(await chatcraft.modules.resize('core.sidebar', { width: '300px' }));
  } else {
    current.push(await chatcraft.modules.resize('core.sidebar', { width: '' }));
  }
}

// 挂控制面板。
chatcraft.modules.register({
  id: 'top.chatcraft.aurora.panel',
  // 设置面板归到「设置 → 插件 → 本插件详情」里，不占侧边栏一级 tab。
  slot: 'plugin.settings',
  title: '极光',
  order: 41,
  height: 430
});

// 面板改设置 → 存 storage → 发事件；这里收到就重算。
chatcraft.events.on(APPLY_EVENT, async () => {
  const settings = await chatcraft.storage.get(KEY, DEFAULTS);
  await apply(settings);
});

// 启动即恢复（默认开启，装上就好看）。
(async () => {
  try {
    const saved = await chatcraft.storage.get(KEY, null);
    const settings = saved ?? DEFAULTS;
    if (!saved) await chatcraft.storage.set(KEY, settings);
    await apply(settings);
  } catch (error) {
    console.error('[aurora] 初始化失败', error);
  }
})();
