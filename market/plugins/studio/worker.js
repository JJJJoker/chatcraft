// 界面定制插件 · 逻辑侧
//
// 只做两件事：把自己的面板挂成一个 tab；把用户保存的方案在启动时恢复。
// 真正的调整都在 ui 侧通过 chatcraft 桥完成，逻辑侧不碰 DOM。

const PANEL_ID = 'top.chatcraft.studio.panel';
const STORE_KEY = 'schemes';
const ACTIVE_KEY = 'active';

chatcraft.modules.register({
  id: PANEL_ID,
  // 设置面板归到「设置 → 插件 → 本插件详情」里，不占侧边栏一级 tab。
  slot: 'plugin.settings',
  title: '界面',
  order: 40,
  height: 620
});

// 启动时把上次生效的方案重新应用一遍（插件启用即恢复）。
(async () => {
  try {
    const active = await chatcraft.storage.get(ACTIVE_KEY, null);
    if (!active) return;
    const schemes = await chatcraft.storage.get(STORE_KEY, {});
    const scheme = schemes[active];
    if (!scheme) return;
    if (scheme.tokens) await chatcraft.theme.contribute(scheme.tokens);
    for (const [target, layout] of Object.entries(scheme.layouts ?? {})) {
      await chatcraft.modules.resize(target, layout);
    }
    for (const [target, decoration] of Object.entries(scheme.decorations ?? {})) {
      await chatcraft.modules.decorate(target, decoration);
    }
  } catch (error) {
    console.error('[studio] 恢复方案失败', error);
  }
})();
