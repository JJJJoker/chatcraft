<!-- 搜索入口：放在房间头部，点开搜索面板。 -->
<script lang="ts">
  import { ui } from '../../kernel/ui.svelte';
  import { ccNode } from '../automation';
</script>

<button
  class="ghost icon-button"
  onclick={() => (ui.searchOpen = !ui.searchOpen)}
  title="搜索消息"
  aria-label="搜索消息"
  {@attach ccNode({
    id: 'room.search-toggle',
    role: 'button',
    label: '搜索消息',
    actions: ['press'],
    mutating: false,
    invoke: () => {
      ui.searchOpen = !ui.searchOpen;
    }
  })}
>
  🔍
</button>
