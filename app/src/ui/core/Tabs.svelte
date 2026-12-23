<!--
  多 tab 容器：tab 本身也是模块（slot `sidebar.tab`）。
  插件加一个 tab，就是往这个槽位里注册一个带 title 的模块。
-->
<script lang="ts">
  import { kernel } from '../../kernel/instance';
  import { ui } from '../../kernel/ui.svelte';
  import { ccNode } from '../automation';
  import ModuleHost from '../ModuleHost.svelte';

  const tabs = $derived(kernel.modules.resolve('sidebar.tab'));
  const active = $derived(tabs.find((tab) => tab.id === ui.activeTab) ?? tabs[0]);
</script>

<div class="tabs-area">
  <nav class="tabs">
    {#each tabs as tab (tab.id)}
      <button
        class={{ tab: true, active: tab.id === active?.id }}
        onclick={() => (ui.activeTab = tab.id)}
        {@attach ccNode({
          id: `sidebar.tab:${tab.id}`,
          role: 'tab',
          label: tab.title ?? tab.id,
          actions: ['press'],
          mutating: false,
          invoke: () => {
            ui.activeTab = tab.id;
          }
        })}
      >
        {tab.title ?? tab.id}
      </button>
    {/each}
  </nav>

  {#if active}
    <div class="tab-body">
      <ModuleHost module={active} />
    </div>
  {/if}
</div>
