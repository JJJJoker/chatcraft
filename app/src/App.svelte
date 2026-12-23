<!-- 入口只渲染根槽位；界面由模块叠出来。 -->
<script lang="ts">
  import { onMount } from 'svelte';
  import { restore } from './session.svelte';
  import ModuleSlot from './ui/ModuleSlot.svelte';

  onMount(() => {
    void restore();
  });
</script>

<ModuleSlot name="root" />
