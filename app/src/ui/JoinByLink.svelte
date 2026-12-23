<!--
  邀请链接落地：#/join/<roomId>
  登录后自动尝试加入并打开该群；已在群里就直接打开。
-->
<script lang="ts">
  import { kernel } from '../kernel/instance';
  import { ui } from '../kernel/ui.svelte';
  import type { RoomsService } from '../plugins/rooms';
  import { currentServer, openRoom } from '../session.svelte';

  let roomId = $state<string | null>(null);
  let roomName = $state('');
  let busy = $state(false);
  let error = $state<string | null>(null);
  let done = $state(false);

  const rooms = () => kernel.services.resolve<RoomsService>('rooms');

  // 解析 hash；登录状态变化时重新评估。
  $effect(() => {
    const server = currentServer();
    const match = /^#\/join\/([A-Za-z0-9_-]+)/.exec(location.hash);
    if (!match || !server) {
      roomId = null;
      return;
    }
    roomId = match[1];
    void preview();
  });

  async function preview() {
    const server = currentServer();
    if (!server || !roomId) return;
    // 已在群里：直接打开，不打扰。
    const known = server.roomList.rooms.find((room) => room.id === roomId);
    if (known?.viewerIsMember) {
      finish(roomId);
      return;
    }
    try {
      const details = await rooms().details(server, roomId);
      roomName = details?.room?.name ?? '';
    } catch {
      // 私人群允许凭群号加入但可能读不到详情，不影响加入。
      roomName = '';
    }
  }

  function finish(target: string) {
    done = true;
    ui.dialog = null;
    ui.activeTab = 'core.tab.rooms';
    openRoom(target);
    // 清掉 hash，避免刷新后重复弹。
    history.replaceState(null, '', location.pathname + location.search);
    roomId = null;
  }

  async function accept() {
    const server = currentServer();
    if (!server || !roomId || busy) return;
    busy = true;
    error = null;
    const target = roomId;
    try {
      await kernel.call('rooms.join', [server, target]);
      finish(target);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      error = /permission|denied/i.test(message)
        ? '这个群只能由成员邀请加入，请让群里的人拉你进去。'
        : message;
    } finally {
      busy = false;
    }
  }

  function dismiss() {
    history.replaceState(null, '', location.pathname + location.search);
    roomId = null;
  }
</script>

{#if roomId && !done}
  <div class="dialog-backdrop" role="presentation" onclick={dismiss} onkeydown={(e) => e.key === 'Escape' && dismiss()}>
    <div class="dialog" role="dialog" aria-label="加入群" tabindex="-1" onclick={(e) => e.stopPropagation()}>
      <h3>加入群聊</h3>
      <p class="hint">有人邀请你加入{roomName ? `「${roomName}」` : '一个群'}。</p>
      <div class="copy-row">
        <code class="room-id">{roomId}</code>
      </div>
      {#if error}<p class="error">{error}</p>{/if}
      <div class="row">
        <button class="primary" onclick={accept} disabled={busy}>{busy ? '加入中…' : '加入'}</button>
        <button class="ghost" onclick={dismiss}>暂不</button>
      </div>
    </div>
  </div>
{/if}
