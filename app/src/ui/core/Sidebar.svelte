<!-- 侧边栏容器：头部、操作区、tab 区、页脚四个槽位。 -->
<script lang="ts">
  import ModuleSlot from '../ModuleSlot.svelte';
</script>

<header class="sidebar-header">
  <ModuleSlot name="sidebar.header" />
</header>
<!-- 每个槽位包一层带语义类名的容器，插件才能稳定定位并改造布局。 -->
<div class="sidebar-actions">
  <ModuleSlot name="sidebar.actions" />
</div>
<div class="sidebar-tabs-slot">
  <ModuleSlot name="sidebar.tabs" />
</div>
<div class="sidebar-footer">
  <ModuleSlot name="sidebar.footer" />
</div>
