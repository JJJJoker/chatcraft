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
  /** 私人群与隐秘群不在目录里，只能凭群号加入。 */
  let idInput = $state('');
  let idBusy = $state(false);
  let idError = $state<string | null>(null);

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
        // 目录已按 room.list 权限过滤：私密与隐秘群不会出现在这里。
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

  async function joinById() {
    const server = currentServer();
    const target = idInput.trim();
    if (!server || !target || idBusy) return;
    idBusy = true;
    idError = null;
    try {
      await kernel.call('rooms.join', [server, target]);
      ui.dialog = null;
      ui.activeTab = 'core.tab.rooms';
      openRoom(target);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      idError = /permission|denied/i.test(message)
        ? '这个群只能由成员邀请加入。'
        : /not.?found|invalid/i.test(message)
          ? '找不到这个群号，检查一下是否输错。'
          : message;
    } finally {
      idBusy = false;
    }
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
    <p class="hint">这里列出公开群。私人群与隐秘群不在列表中，用下面的群号加入。</p>

    <div class="field">
      <span>凭群号加入</span>
      <div class="copy-row">
        <input
          bind:value={idInput}
          placeholder="粘贴群号，例如 R9FNxpYNhxUGio4"
          {@attach ccNode({
            id: 'discover.room-id',
            role: 'textbox',
            label: '群号',
            actions: ['set'],
            mutating: false,
            state: { value: idInput },
            invoke: (action, params) => {
              if (action === 'set') idInput = String(params?.value ?? '');
            }
          })}
        />
        <button
          class="primary"
          onclick={joinById}
          disabled={idBusy || !idInput.trim()}
          {@attach ccNode({
            id: 'discover.join-by-id',
            role: 'button',
            label: '凭群号加入',
            actions: ['press'],
            mutating: true,
            invoke: () => joinById()
          })}
        >
          {idBusy ? '加入中…' : '加入'}
        </button>
      </div>
      {#if idError}<p class="error">{idError}</p>{/if}
    </div>

    <label class="field">
      筛选公开群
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
