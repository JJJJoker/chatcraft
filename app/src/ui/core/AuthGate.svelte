<!-- 根模块：按会话状态决定渲染登录区还是主界面。 -->
<script lang="ts">
  import { session } from '../../session.svelte';
  import ModuleSlot from '../ModuleSlot.svelte';
</script>

{#if session.status === 'loading'}
  <div class="centered">正在连接…</div>
{:else if session.status === 'signed-out'}
  <ModuleSlot name="auth.form" />
{:else}
  <ModuleSlot name="app" />
{/if}
