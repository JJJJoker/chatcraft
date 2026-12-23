<!-- 侧边栏容器：头部、操作区、tab 区、页脚四个槽位。 -->
<script lang="ts">
  import ModuleSlot from '../ModuleSlot.svelte';
</script>

<header class="sidebar-header">
  <ModuleSlot name="sidebar.header" />
</header>
<ModuleSlot name="sidebar.actions" />
<ModuleSlot name="sidebar.tabs" />
<ModuleSlot name="sidebar.footer" />
