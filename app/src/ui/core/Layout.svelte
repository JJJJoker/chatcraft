<!-- 应用布局：侧边栏 + 主区 + 浮层。槽位都可被插件替换或叠放。 -->
<script lang="ts">
  import { ui } from '../../kernel/ui.svelte';
  import ModuleSlot from '../ModuleSlot.svelte';

  /**
   * 窄屏一次只显示一栏：会话列表或聊天内容。
   * 宽屏两栏并排，这个状态不参与布局（CSS 里两栏都显示）。
   */
  const pane = $derived(ui.mobilePane);
</script>

<div class="main" data-pane={pane}>
  <aside class="sidebar">
    <ModuleSlot name="sidebar" />
  </aside>
  <section class="room">
    {#if ui.settings}
      <ModuleSlot name="settings" />
    {:else}
      <ModuleSlot name="main" />
    {/if}
  </section>
</div>
<ModuleSlot name="overlay" />
