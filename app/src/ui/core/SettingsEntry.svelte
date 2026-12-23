<!-- 侧边栏底部的设置入口。 -->
<script lang="ts">
  import { ui } from '../../kernel/ui.svelte';
  import { ccNode } from '../automation';

  function open() {
    ui.settings = true;
  }
</script>

<button
  class="settings-entry"
  onclick={open}
  {@attach ccNode({
    id: 'sidebar.settings',
    role: 'button',
    label: '设置',
    actions: ['press'],
    mutating: false,
    invoke: () => open()
  })}
>
  设置
</button>
