<!-- 通用操作按钮：打开一个对话框模块。 -->
<script lang="ts">
  import { ui } from '../../kernel/ui.svelte';
  import { ccNode } from '../automation';

  let {
    label,
    dialog,
    automationId
  }: { label: string; dialog: string; automationId: string } = $props();
</script>

<button
  onclick={() => (ui.dialog = dialog)}
  {@attach ccNode({
    id: automationId,
    role: 'button',
    label,
    actions: ['press'],
    mutating: false,
    invoke: () => {
      ui.dialog = dialog;
    }
  })}
>
  {label}
</button>
