<!-- 设置页容器：资料 / 常规 / 市场 / 插件 / 高级。tab 内容也是槽位，插件可以往里加。 -->
<script lang="ts">
  import { ui } from '../../kernel/ui.svelte';
  import { ccNode } from '../automation';
  import ModuleSlot from '../ModuleSlot.svelte';

  const TABS = [
    { id: 'profile', label: '我的资料' },
    { id: 'e2ee', label: '端到端加密' },
    { id: 'general', label: '常规' },
    { id: 'client', label: '客户端' },
    { id: 'market', label: '插件市场' },
    { id: 'plugins', label: '插件' },
    { id: 'advanced', label: '高级' }
  ] as const;

  function close() {
    ui.settings = false;
  }
</script>

<div class="settings">
  <header class="settings-header">
    <h2>设置</h2>
    <button
      class="ghost"
      onclick={close}
      {@attach ccNode({
        id: 'settings.close',
        role: 'button',
        label: '关闭设置',
        actions: ['press'],
        mutating: false,
        invoke: () => close()
      })}
    >
      返回
    </button>
  </header>

  <nav class="settings-tabs">
    {#each TABS as tab (tab.id)}
      <button
        class={{ tab: true, active: ui.settingsTab === tab.id }}
        onclick={() => (ui.settingsTab = tab.id)}
        {@attach ccNode({
          id: `settings.tab:${tab.id}`,
          role: 'tab',
          label: tab.label,
          actions: ['press'],
          mutating: false,
          invoke: () => {
            ui.settingsTab = tab.id;
          }
        })}
      >
        {tab.label}
      </button>
    {/each}
  </nav>

  <div class="settings-body">
    <ModuleSlot name={`settings.${ui.settingsTab}`} />
  </div>
</div>
