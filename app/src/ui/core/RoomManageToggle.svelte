<!-- 群管理面板的开关。 -->
<script lang="ts">
  import { ui } from '../../kernel/ui.svelte';
  import { ccNode } from '../automation';
</script>

<button
  class="ghost"
  onclick={() => (ui.roomSide = !ui.roomSide)}
  {@attach ccNode({
    id: 'room.manage',
    role: 'button',
    label: '群管理',
    actions: ['press'],
    mutating: false,
    scope: `room:${ui.currentRoomId}`,
    invoke: () => {
      ui.roomSide = !ui.roomSide;
    }
  })}
>
  {ui.roomSide ? '收起' : '群管理'}
</button>
