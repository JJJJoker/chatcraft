<!-- 侧面板开关：群聊显示「群管理」，私聊显示「加密」。 -->
<script lang="ts">
  import { ui } from '../../kernel/ui.svelte';
  import { currentServer } from '../../session.svelte';
  import { isDirectRoom } from '../roomTitle';
  import { ccNode } from '../automation';

  const room = $derived(
    currentServer()?.roomList.rooms.find((item) => item.id === ui.currentRoomId) ?? null
  );
  const isDm = $derived(isDirectRoom(room, currentServer()?.viewerId ?? ''));
  const label = $derived(isDm ? '加密' : '群管理');
</script>

<button
  class="ghost"
  onclick={() => (ui.roomSide = !ui.roomSide)}
  {@attach ccNode({
    id: 'room.manage',
    role: 'button',
    label,
    actions: ['press'],
    mutating: false,
    scope: `room:${ui.currentRoomId}`,
    invoke: () => {
      ui.roomSide = !ui.roomSide;
    }
  })}
>
  {ui.roomSide ? '收起' : label}
</button>
