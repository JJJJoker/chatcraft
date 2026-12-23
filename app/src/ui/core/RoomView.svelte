<!-- 房间容器：头部、聊天区、侧面板三个槽位。 -->
<script lang="ts">
  import { currentServer } from '../../session.svelte';
  import { ui } from '../../kernel/ui.svelte';
  import ModuleSlot from '../ModuleSlot.svelte';

  const room = $derived(
    currentServer()?.roomList.rooms.find((item) => item.id === ui.currentRoomId) ?? null
  );
</script>

{#if room}
  <header class="room-header">
    <ModuleSlot name="room.header" />
  </header>
  <div class="room-body">
    <div class="room-chat">
      <ModuleSlot name="room.body" />
    </div>
    <ModuleSlot name="room.side" />
  </div>
{:else}
  <div class="centered">选择一个会话开始聊天</div>
{/if}
