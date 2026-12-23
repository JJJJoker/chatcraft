<!-- 房间标题：群备注优先；私聊显示对方名字（好友备注优先）。带头像。 -->
<script lang="ts">
  import { prefOf, roomLabel } from '../../kernel/room-prefs.svelte';
  import { ui } from '../../kernel/ui.svelte';
  import { currentServer } from '../../session.svelte';
  import Avatar from '../Avatar.svelte';
  import { isChannelRoom, roomTitle } from '../roomTitle';

  const room = $derived(
    currentServer()?.roomList.rooms.find((item) => item.id === ui.currentRoomId) ?? null
  );
  const base = $derived(roomTitle(room, currentServer()?.viewerId ?? ''));
  const title = $derived(room ? roomLabel(room.id, base) : base);
  const avatar = $derived(room && isChannelRoom(room) ? prefOf(room.id).avatar || null : null);
</script>

<div class="room-title">
  {#if room}
    <Avatar src={avatar} name={title} size={26} square={isChannelRoom(room)} />
  {/if}
  <h2>{title}</h2>
</div>
