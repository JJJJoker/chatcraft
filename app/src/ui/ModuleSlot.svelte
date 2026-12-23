<!--
  槽位：渲染某个槽位里当前生效的全部模块。
  布局模块内部用 <ModuleSlot name="..." /> 开槽，插件往槽里放模块。
-->
<script lang="ts">
  import { kernel } from '../kernel/instance';
  import ModuleHost from './ModuleHost.svelte';

  let { name }: { name: string } = $props();

  const modules = $derived(kernel.modules.resolve(name));
</script>

{#each modules as module (module.id)}
  <ModuleHost {module} />
{/each}
