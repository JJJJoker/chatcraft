<!--
  发现群：列出自己还没加入但有权加入的群，点一下加入。
  会话列表只显示已加入的群，所以需要一个主动发现的入口。
-->
<script lang="ts">
  import { kernel } from '../kernel/instance';
  import { ui } from '../kernel/ui.svelte';
  import type { RoomsService } from '../plugins/rooms';
  import { currentServer, openRoom } from '../session.svelte';
  import { ccNode } from './automation';

  type Candidate = { id: string; name: string; description: string | null };

  let candidates = $state<Candidate[]>([]);
  let loading = $state(false);
  let busyId = $state<string | null>(null);
  let error = $state<string | null>(null);
  let keyword = $state('');

  const rooms = () => kernel.services.resolve<RoomsService>('rooms');
  const filtered = $derived(
    keyword.trim()
      ? candidates.filter((room) => room.name.toLowerCase().includes(keyword.trim().toLowerCase()))
      : candidates
  );

  $effect(() => {
    void load();
  });

  async function load() {
    const server = currentServer();
    if (!server) return;
    loading = true;
    error = null;
    try {
      const all = await rooms().directory(server);
      candidates = all
        .filter((room) => !room.archived && !room.isMember && room.canJoinRoom)
        .map((room) => ({ id: room.id, name: room.name || '未命名群', description: room.description ?? null }))
        .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      loading = false;
    }
  }

  async function join(roomId: string) {
    const server = currentServer();
    if (!server || busyId) return;
    busyId = roomId;
    error = null;
    try {
      await kernel.call('rooms.join', [server, roomId]);
      candidates = candidates.filter((room) => room.id !== roomId);
      ui.dialog = null;
      ui.activeTab = 'core.tab.rooms';
      openRoom(roomId);
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      busyId = null;
    }
  }

  function close() {
    ui.dialog = null;
  }
</script>

<div
  class="dialog-backdrop"
  role="presentation"
  onclick={close}
  onkeydown={(event) => {
    if (event.key === 'Escape') close();
  }}
>
  <div class="dialog" role="dialog" aria-label="发现群" tabindex="-1" onclick={(event) => event.stopPropagation()}>
    <h3>发现群</h3>
    <p class="hint">这里是可以加入的群。会话列表只显示你已经加入的。</p>

    <label class="field">
      搜索
      <input
        bind:value={keyword}
        placeholder="按群名筛选"
        {@attach ccNode({
          id: 'discover.search',
          role: 'textbox',
          label: '搜索群',
          actions: ['set'],
          mutating: false,
          state: { value: keyword },
          invoke: (action, params) => {
            if (action === 'set') keyword = String(params?.value ?? '');
          }
        })}
      />
    </label>

    {#if loading}
      <p class="hint">加载中…</p>
    {:else}
      <ul class="rooms discover-list">
        {#each filtered as room (room.id)}
          <li class="discover-item">
            <div>
              <b>{room.name}</b>
              {#if room.description}<p class="hint">{room.description}</p>{/if}
            </div>
            <button
              class="primary"
              onclick={() => join(room.id)}
              disabled={busyId !== null}
              {@attach ccNode({
                id: `discover.join:${room.id}`,
                role: 'button',
                label: `加入 ${room.name}`,
                actions: ['press'],
                mutating: true,
                scope: `room:${room.id}`,
                invoke: () => join(room.id)
              })}
            >
              {busyId === room.id ? '加入中…' : '加入'}
            </button>
          </li>
        {:else}
          <li class="hint">{keyword.trim() ? '没有匹配的群。' : '没有可加入的群了。'}</li>
        {/each}
      </ul>
    {/if}

    {#if error}<p class="error">{error}</p>{/if}

    <div class="row">
      <button onclick={load} disabled={loading}>刷新</button>
      <button class="ghost" onclick={close}>关闭</button>
    </div>
  </div>
</div>
