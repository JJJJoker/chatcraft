<!--
  群管理面板模块：挂在 room.side 槽位，由 ui.roomSide 与房间类型决定是否渲染。
-->
<script lang="ts">
  import { contacts, labelFor } from '../contacts.svelte';
  import { kernel } from '../kernel/instance';
  import { fileToAvatarDataUrl, prefOf, setRoomPref } from '../kernel/room-prefs.svelte';
  import { ui } from '../kernel/ui.svelte';
  import type { RoomsService } from '../plugins/rooms';
  import { currentServer } from '../session.svelte';
  import Avatar from './Avatar.svelte';
  import { ccNode } from './automation';
  import {
    VISIBILITY_LABELS,
    VISIBILITY_HINTS,
    type RoomVisibility
  } from '../kernel/room-visibility';

  const rooms = () => kernel.services.resolve<RoomsService>('rooms');
  const server = $derived(currentServer());
  const room = $derived(
    server?.roomList.rooms.find((item) => item.id === ui.currentRoomId) ?? null
  );
  const store = $derived(server && room ? rooms().members(server, room.id) : null);

  $effect(() => {
    store?.ensureLoaded();
  });

  const members = $derived(store?.members ?? []);
  const viewerId = $derived(server?.viewerId ?? '');
  const canManage = $derived(room?.viewerCanManageRoom ?? false);
  const candidates = $derived(
    contacts.friends.filter((friend) => !members.some((member) => member.id === friend.userId))
  );

  let name = $state('');
  let description = $state('');
  let busy = $state(false);
  let error = $state<string | null>(null);

  // 群可见性与群号（分享用）。
  let visibility = $state<RoomVisibility>('public');
  let visibilityBusy = $state(false);
  let copied = $state<string | null>(null);
  const LEVELS: RoomVisibility[] = ['public', 'private', 'secret'];

  // 切群时读一次当前级别。
  $effect(() => {
    const target = room;
    const active = server;
    if (!target || !active) return;
    void rooms()
      .visibility(active, target.id)
      .then((level) => {
        visibility = level;
      })
      .catch(() => {});
  });

  async function changeVisibility(level: RoomVisibility) {
    const active = server;
    const target = room;
    if (!active || !target || visibilityBusy) return;
    visibilityBusy = true;
    error = null;
    try {
      await kernel.call('rooms.setVisibility', [active, target.id, level]);
      visibility = level;
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      visibilityBusy = false;
    }
  }

  /** 邀请链接：带上群号，对方打开后直接定位到该群。 */
  function inviteLink(roomId: string): string {
    const base = `${location.origin}${location.pathname}`;
    return `${base}#/join/${roomId}`;
  }

  async function copy(text: string, what: string) {
    try {
      await navigator.clipboard.writeText(text);
      copied = what;
      setTimeout(() => {
        copied = null;
      }, 2000);
    } catch {
      error = '复制失败，请手动选择文本';
    }
  }

  // 个人视角：群备注、我的群名片、群头像（本地偏好，随账号同步）。
  const pref = $derived(room ? prefOf(room.id) : { remark: '', myCard: '', avatar: '' });
  let remark = $state('');
  let myCard = $state('');
  let avatarInput: HTMLInputElement | undefined = $state();
  let prefNotice = $state<string | null>(null);

  // 切换房间时同步表单。
  $effect(() => {
    name = room?.name ?? '';
    description = room?.description ?? '';
    remark = room ? prefOf(room.id).remark : '';
    myCard = room ? prefOf(room.id).myCard : '';
    prefNotice = null;
  });

  function savePrefs() {
    if (!room) return;
    setRoomPref(room.id, { remark: remark.trim(), myCard: myCard.trim() });
    prefNotice = '已保存（只有你自己看到）';
  }

  async function pickRoomAvatar(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file || !room) return;
    error = null;
    try {
      const dataUrl = await fileToAvatarDataUrl(file);
      setRoomPref(room.id, { avatar: dataUrl });
      prefNotice = '群头像已更新';
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    }
  }

  function clearRoomAvatar() {
    if (!room) return;
    setRoomPref(room.id, { avatar: '' });
    prefNotice = '群头像已移除';
  }

  async function act(action: () => Promise<unknown>) {
    if (busy) return;
    busy = true;
    error = null;
    try {
      await action();
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      busy = false;
    }
  }

  const requireRoom = () => {
    if (!server || !room) throw new Error('未打开群');
    return { server, room };
  };

  const save = () =>
    act(() => {
      const { server, room } = requireRoom();
      return kernel.call('rooms.update', [server, room.id, { name, description }]);
    });
  const remove = (userId: string) =>
    act(async () => {
      const { server, room } = requireRoom();
      await kernel.call('rooms.removeMember', [server, room.id, userId]);
      await store?.refresh();
    });
  const add = (userId: string) =>
    act(async () => {
      const { server, room } = requireRoom();
      await kernel.call('rooms.addMember', [server, room.id, userId]);
      await store?.refresh();
    });
  const leave = () =>
    act(async () => {
      const { server, room } = requireRoom();
      await kernel.call('rooms.leave', [server, room.id]);
      ui.currentRoomId = null;
      ui.roomSide = false;
    });
</script>

{#if room}
  <aside class="panel">
    <h3>群信息</h3>
    <label class="field">
      群名称
      <input
        bind:value={name}
        disabled={!canManage}
        {@attach ccNode({
          id: 'room-manage.name',
          role: 'textbox',
          label: '群名称',
          actions: [],
          mutating: false,
          scope: `room:${room.id}`,
          state: { value: name }
        })}
      />
    </label>
    <label class="field">
      群简介
      <textarea bind:value={description} rows="2" disabled={!canManage}></textarea>
    </label>
    {#if canManage}
      <button
        onclick={save}
        disabled={busy || !name.trim()}
        {@attach ccNode({
          id: 'room-manage.save',
          role: 'button',
          label: '保存群信息',
          actions: ['press'],
          mutating: true,
          scope: `room:${room.id}`,
          invoke: () => save()
        })}
      >
        保存
      </button>
    {:else}
      <p class="hint">你没有管理这个群的权限</p>
    {/if}

    <h3>群号与邀请</h3>
    <div class="field">
      <span>群号</span>
      <div class="copy-row">
        <code class="room-id">{room.id}</code>
        <button onclick={() => copy(room.id, 'id')}>{copied === 'id' ? '已复制' : '复制'}</button>
      </div>
      <p class="hint">私人群与隐秘群不在列表里，把群号或链接发给对方即可。</p>
    </div>
    <div class="field">
      <span>邀请链接</span>
      <div class="copy-row">
        <code class="room-id ellipsis">{inviteLink(room.id)}</code>
        <button onclick={() => copy(inviteLink(room.id), 'link')}>
          {copied === 'link' ? '已复制' : '复制'}
        </button>
      </div>
    </div>

    <h3>谁可以找到这个群</h3>
    {#if canManage}
      <div class="visibility-picker">
        {#each LEVELS as level (level)}
          <label class="visibility-option" class:on={visibility === level}>
            <input
              type="radio"
              name="room-visibility"
              value={level}
              checked={visibility === level}
              disabled={visibilityBusy}
              onchange={() => changeVisibility(level)}
              {@attach ccNode({
                id: `room-manage.visibility:${level}`,
                role: 'radio',
                label: VISIBILITY_LABELS[level],
                actions: ['press'],
                mutating: true,
                scope: `room:${room.id}`,
                state: { checked: visibility === level },
                invoke: () => changeVisibility(level)
              })}
            />
            <span class="visibility-text">
              <b>{VISIBILITY_LABELS[level]}</b>
              <small>{VISIBILITY_HINTS[level]}</small>
            </span>
          </label>
        {/each}
      </div>
    {:else}
      <p class="hint">
        当前：<span class="visibility-badge {visibility}">{VISIBILITY_LABELS[visibility]}</span>
      </p>
    {/if}

    <h3>我的设置（只有你自己看到）</h3>
    <div class="profile-head">
      <Avatar src={pref.avatar || null} name={remark || name} size={56} square />
      <div class="profile-actions">
        <input
          bind:this={avatarInput}
          type="file"
          accept="image/*"
          class="hidden-file"
          onchange={pickRoomAvatar}
          aria-label="选择群头像"
        />
        <button
          onclick={() => avatarInput?.click()}
          {@attach ccNode({
            id: 'room-manage.avatar-pick',
            role: 'button',
            label: '更换群头像',
            actions: ['press'],
            mutating: true,
            scope: `room:${room.id}`
          })}
        >
          群头像
        </button>
        {#if pref.avatar}
          <button class="ghost" onclick={clearRoomAvatar}>移除</button>
        {/if}
      </div>
    </div>

    <label class="field">
      群备注（列表里显示这个名字）
      <input
        bind:value={remark}
        maxlength="64"
        placeholder={name}
        {@attach ccNode({
          id: 'room-manage.remark',
          role: 'textbox',
          label: '群备注',
          actions: ['set'],
          mutating: false,
          scope: `room:${room.id}`,
          state: { value: remark },
          invoke: (action, params) => {
            if (action === 'set') remark = String(params?.value ?? '');
          }
        })}
      />
    </label>

    <label class="field">
      我的群名片（我在这个群里的显示名）
      <input
        bind:value={myCard}
        maxlength="64"
        placeholder={server?.viewerUser?.displayName ?? ''}
        {@attach ccNode({
          id: 'room-manage.my-card',
          role: 'textbox',
          label: '我的群名片',
          actions: ['set'],
          mutating: false,
          scope: `room:${room.id}`,
          state: { value: myCard },
          invoke: (action, params) => {
            if (action === 'set') myCard = String(params?.value ?? '');
          }
        })}
      />
    </label>

    <button
      onclick={savePrefs}
      {@attach ccNode({
        id: 'room-manage.save-prefs',
        role: 'button',
        label: '保存我的设置',
        actions: ['press'],
        mutating: true,
        scope: `room:${room.id}`,
        invoke: () => savePrefs()
      })}
    >
      保存我的设置
    </button>
    {#if prefNotice}<p class="notice">{prefNotice}</p>{/if}
    <p class="hint">群名片目前只影响你自己的显示；对方看到的仍是你的账号昵称。</p>

    <h3>成员（{store?.totalCount ?? members.length}）</h3>
    <ul class="members">
      <li><span>我</span></li>
      {#if !store?.hasFirstPage}
        <li class="hint">加载中…</li>
      {:else if members.length === 0}
        <li class="hint">暂无其他成员</li>
      {:else}
        {#each members as member (member.id)}
          <li>
            <span>{labelFor(member.id, member.displayName || member.login)}</span>
            {#if canManage && member.id !== viewerId}
              <button
                class="ghost"
                onclick={() => remove(member.id)}
                disabled={busy}
                {@attach ccNode({
                  id: `room-manage.remove:${member.id}`,
                  role: 'button',
                  label: `移除 ${member.displayName || member.login}`,
                  actions: ['press'],
                  mutating: true,
                  scope: `room:${room.id}`,
                  invoke: () => remove(member.id)
                })}
              >
                移除
              </button>
            {/if}
          </li>
        {/each}
      {/if}
    </ul>

    {#if canManage && candidates.length > 0}
      <h3>邀请好友</h3>
      <ul class="members">
        {#each candidates as friend (friend.userId)}
          <li>
            <span>{friend.remark || friend.displayName || friend.login}</span>
            <button
              class="ghost"
              onclick={() => add(friend.userId)}
              disabled={busy}
              {@attach ccNode({
                id: `room-manage.add:${friend.userId}`,
                role: 'button',
                label: `邀请 ${friend.displayName || friend.login}`,
                actions: ['press'],
                mutating: true,
                scope: `room:${room.id}`,
                invoke: () => add(friend.userId)
              })}
            >
              加入
            </button>
          </li>
        {/each}
      </ul>
    {/if}

    <button
      class="danger"
      onclick={leave}
      disabled={busy}
      {@attach ccNode({
        id: 'room-manage.leave',
        role: 'button',
        label: '退出群',
        actions: ['press'],
        mutating: true,
        scope: `room:${room.id}`,
        invoke: () => leave()
      })}
    >
      退出群
    </button>
    {#if error}<p class="error">{error}</p>{/if}
  </aside>
{/if}
