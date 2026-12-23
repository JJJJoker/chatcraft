<!-- 窄屏返回按钮：从聊天内容回到会话列表。宽屏下由 CSS 隐藏。 -->
<script lang="ts">
  import { ui } from '../../kernel/ui.svelte';
  import { ccNode } from '../automation';
</script>

<button
  class="ghost icon-button mobile-back"
  onclick={() => (ui.mobilePane = 'list')}
  title="返回会话列表"
  aria-label="返回会话列表"
  {@attach ccNode({
    id: 'room.back',
    role: 'button',
    label: '返回会话列表',
    actions: ['press'],
    mutating: false,
    invoke: () => {
      ui.mobilePane = 'list';
    }
  })}
>
  ←
</button>
