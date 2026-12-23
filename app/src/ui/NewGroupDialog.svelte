<script lang="ts">
  import { contacts } from '../contacts.svelte';
  import { kernel } from '../kernel/instance';
  import { ui } from '../kernel/ui.svelte';
  import { currentServer, openRoom } from '../session.svelte';
  import { ccNode } from './automation';
  import {
    VISIBILITY_LABELS,
    VISIBILITY_HINTS,
    type RoomVisibility
  } from '../kernel/room-visibility';

  let name = $state('');
  let description = $state('');
  let selected = $state<string[]>([]);
  let busy = $state(false);
  let error = $state<string | null>(null);
  let visibility = $state<RoomVisibility>('public');

  const LEVELS: RoomVisibility[] = ['public', 'private', 'secret'];

  function toggle(userId: string) {
    selected = selected.includes(userId)
      ? selected.filter((id) => id !== userId)
      : [...selected, userId];
  }

  async function create() {
    if (busy) return;
    busy = true;
    error = null;
    try {
      const server = currentServer();
      if (!server) throw new Error('未登录');
      const room = await kernel.call<{ id: string }>('rooms.create', [
        server,
        { name, description, memberIds: selected, visibility }
      ]);
      ui.dialog = null;
      ui.activeTab = 'core.tab.rooms';
      openRoom(room.id);
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      busy = false;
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
  <div class="dialog" role="dialog" aria-label="新建群" tabindex="-1" onclick={(event) => event.stopPropagation()}>
    <h3>新建群</h3>
    <label class="field">
      群名称
      <input
        bind:value={name}
        placeholder="例如：周末活动"
        {@attach ccNode({
          id: 'new-group.name',
          role: 'textbox',
          label: '群名称',
          actions: [],
          mutating: false,
          state: { value: name }
        })}
      />
    </label>
    <label class="field">
      群简介（可选）
      <textarea bind:value={description} rows="2"></textarea>
    </label>

    <div class="field">
      <span>谁可以找到这个群</span>
      <div class="visibility-picker">
        {#each LEVELS as level (level)}
          <label class="visibility-option" class:on={visibility === level}>
            <input
              type="radio"
              name="new-group-visibility"
              value={level}
              checked={visibility === level}
              onchange={() => (visibility = level)}
              {@attach ccNode({
                id: `new-group.visibility:${level}`,
                role: 'radio',
                label: VISIBILITY_LABELS[level],
                actions: ['press'],
                mutating: false,
                state: { checked: visibility === level },
                invoke: () => {
                  visibility = level;
                }
              })}
            />
            <span class="visibility-text">
              <b>{VISIBILITY_LABELS[level]}</b>
              <small>{VISIBILITY_HINTS[level]}</small>
            </span>
          </label>
        {/each}
      </div>
    </div>

    <div class="field">
      <span>邀请好友（可选）</span>
      <ul class="picker">
        {#each contacts.friends as friend (friend.userId)}
          <li>
            <label>
              <input
                type="checkbox"
                checked={selected.includes(friend.userId)}
                onchange={() => toggle(friend.userId)}
              />
              {friend.remark || friend.displayName || friend.login}
            </label>
          </li>
        {:else}
          <li class="hint">还没有好友可邀请</li>
        {/each}
      </ul>
    </div>

    {#if error}<p class="error">{error}</p>{/if}
    <div class="row">
      <button
        class="primary"
        onclick={create}
        disabled={busy || !name.trim()}
        {@attach ccNode({
          id: 'new-group.create',
          role: 'button',
          label: '创建群',
          actions: ['press'],
          mutating: true,
          invoke: () => create()
        })}
      >
        {busy ? '创建中…' : '创建'}
      </button>
      <button class="ghost" onclick={close}>取消</button>
    </div>
  </div>
</div>
