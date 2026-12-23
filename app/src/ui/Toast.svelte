<!-- 全局提示条：跨组件重建存活（例如改密后重新登录）。 -->
<script lang="ts">
  import { ui } from '../kernel/ui.svelte';
</script>

{#if ui.toast}
  <div class="toast {ui.toast.kind}" role="status" data-cc-id="app.toast">
    {ui.toast.text}
  </div>
{/if}
