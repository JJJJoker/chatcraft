<script lang="ts">
  import { RoomKind } from '@chatto/client/api/roomDirectory';
  import { kernel } from '../kernel/instance';
  import { ui } from '../kernel/ui.svelte';
  import { currentServer, openRoom } from '../session.svelte';
  import Avatar from './Avatar.svelte';
  import { ccNode } from './automation';
  import { prefOf, roomLabel } from '../kernel/room-prefs.svelte';
  import { roomTitle } from './roomTitle';

  /**
   * 只显示自己真的在里面的会话。
   *
   * 投影会带上「有权限但没加入」的房间（例如给了 everyone room.list 权限后，
   * 目录里的所有群都会出现在投影里）。微信式群聊不该看到自己不在的群，
   * 所以这里按 viewerIsMember 过滤；想加入的群走「发现群」入口。
   *
   * 账号同步用的自聊房间也不算会话。
   */
  const rooms = $derived(
    (currentServer()?.roomList.rooms ?? []).filter(
      (room) => room.id !== kernel.sync.roomRef.id && room.viewerIsMember === true
    )
  );
  const channels = $derived(rooms.filter((room) => room.type === RoomKind.CHANNEL));
  const directs = $derived(rooms.filter((room) => room.type === RoomKind.DM));
  const viewerId = $derived(currentServer()?.viewerId ?? '');

  // 未读与「重要」（@我、私聊）来自服务端通知投影。
  const unread = $derived(currentServer()?.notifications.roomUnreadCounts ?? {});
  const important = $derived(currentServer()?.notifications.roomImportantUnreadCounts ?? {});

  /**
   * 房间的未读标记在投影的 viewerState 上（经 realtime 实时更新）。
   * 通知计数只覆盖「提醒级」信号，普通群消息默认静默，所以两者都要看。
   */
  /** -1 表示「有未读但无精确计数」，显示一个点。 */
  function unreadLabel(roomId: string): string {
    const count = unreadOf(roomId);
    if (count < 0) return '•';
    return count > 99 ? '99+' : String(count);
  }

  function unreadOf(roomId: string): number {
    const count = unread[roomId] ?? 0;
    if (count > 0) return count;
    const state = currentServer()?.projection.rooms.get(roomId)?.viewerState;
    return state?.hasUnread ? -1 : 0;
  }

</script>

<div class="lists">
  <h3 class="list-title">群聊</h3>
  <ul class="rooms">
    {#each channels as room (room.id)}
      <li>
        <button
          class={{ 'room-item': true, active: room.id === ui.currentRoomId }}
          onclick={() => openRoom(room.id)}
          {@attach ccNode({
            id: `room.item:${room.id}`,
            role: 'button',
            label: roomLabel(room.id, room.name),
            actions: ['open'],
            mutating: false,
            scope: `room:${room.id}`,
            invoke: (action) => {
              if (action === 'open') openRoom(room.id);
            }
          })}
        >
          <Avatar src={prefOf(room.id).avatar || null} name={roomLabel(room.id, room.name)} size={24} square />
          <span class="room-name">{roomLabel(room.id, room.name)}</span>
          {#if unreadOf(room.id) !== 0}
            <span class={{ badge: true, important: Boolean(important[room.id]) }}>
              {unreadLabel(room.id)}
            </span>
          {/if}
        </button>
      </li>
    {:else}
      <li class="hint">还没有群</li>
    {/each}
  </ul>

  <h3 class="list-title">私聊</h3>
  <ul class="rooms">
    {#each directs as room (room.id)}
      <li>
        <button
          class={{ 'room-item': true, active: room.id === ui.currentRoomId }}
          onclick={() => openRoom(room.id)}
          {@attach ccNode({
            id: `room.item:${room.id}`,
            role: 'button',
            label: roomTitle(room, viewerId),
            actions: ['open'],
            mutating: false,
            scope: `room:${room.id}`,
            invoke: (action) => {
              if (action === 'open') openRoom(room.id);
            }
          })}
        >
          <span class="room-name">{roomTitle(room, viewerId)}</span>
          {#if unreadOf(room.id) !== 0}
            <span class={{ badge: true, important: Boolean(important[room.id]) }}>
              {unreadLabel(room.id)}
            </span>
          {/if}
        </button>
      </li>
    {:else}
      <li class="hint">还没有私聊，去「好友」里找人聊天</li>
    {/each}
  </ul>
</div>
