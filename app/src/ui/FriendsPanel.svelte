<script lang="ts">
  import { contacts, removeFriend, setBlocked, setRemark, type Friend } from '../contacts.svelte';
  import { kernel } from '../kernel/instance';
  import { currentServer, openDirectMessage } from '../session.svelte';
  import Avatar from './Avatar.svelte';
  import { ccNode } from './automation';

  const incoming = $derived(
    contacts.requests.filter((request) => request.direction === 'incoming' && request.status === 'pending')
  );
  const friends = $derived(contacts.friends);

  let editing = $state<string | null>(null);
  let draft = $state('');
  let busy = $state(false);
  let error = $state<string | null>(null);

  async function act(action: () => unknown) {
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

  const accept = (id: string) => act(() => kernel.call('contacts.accept', [currentServer(), id]));
  const decline = (id: string) => act(() => kernel.call('contacts.decline', [currentServer(), id]));
  const chat = (userId: string) => act(() => openDirectMessage(userId));

  function startEdit(friend: Friend) {
    editing = friend.userId;
    draft = friend.remark;
  }

  function saveRemark(userId: string) {
    setRemark(userId, draft);
    editing = null;
  }

  const avatarOf = (userId: string) =>
    currentServer()?.projection.users.view(userId)?.avatarUrl ?? null;

  function nameOf(friend: Friend): string {
    return friend.remark || friend.displayName || friend.login;
  }
</script>

<div class="lists">
  <h3 class="list-title">新的朋友</h3>
  <ul class="friends">
    {#each incoming as request (request.id)}
      <li class="friend">
        <span class="friend-name">{request.displayName} <small>@{request.login}</small></span>
        {#if request.note}<p class="hint">{request.note}</p>{/if}
        <div class="friend-actions">
          <button
            class="primary"
            onclick={() => accept(request.id)}
            disabled={busy}
            {@attach ccNode({
              id: `friend-request.accept:${request.id}`,
              role: 'button',
              label: `接受 ${request.displayName} 的好友请求`,
              actions: ['press'],
              mutating: true
            })}
          >
            接受
          </button>
          <button class="ghost" onclick={() => decline(request.id)} disabled={busy}>拒绝</button>
        </div>
      </li>
    {:else}
      <li class="hint">没有待处理的好友请求</li>
    {/each}
  </ul>

  <h3 class="list-title">好友（{friends.length}）</h3>
  <ul class="friends">
    {#each friends as friend (friend.userId)}
      <li class="friend">
        {#if editing === friend.userId}
          <div class="row">
            <input
              bind:value={draft}
              placeholder="备注名"
              {@attach ccNode({
                id: `friend.remark:${friend.userId}`,
                role: 'textbox',
                label: `备注 ${friend.displayName}`,
                actions: [],
                mutating: false,
                state: { value: draft }
              })}
            />
            <button onclick={() => saveRemark(friend.userId)}>保存</button>
          </div>
        {:else}
          <span class="friend-name">
            <Avatar src={avatarOf(friend.userId)} name={nameOf(friend)} size={26} />
            {nameOf(friend)}
            {#if friend.remark}<small>{friend.displayName}</small>{/if}
            {#if friend.blocked}<span class="tag">已屏蔽</span>{/if}
          </span>
        {/if}
        <div class="friend-actions">
          <button
            onclick={() => chat(friend.userId)}
            disabled={busy}
            {@attach ccNode({
              id: `friend.chat:${friend.userId}`,
              role: 'button',
              label: `与 ${nameOf(friend)} 聊天`,
              actions: ['press'],
              mutating: true
            })}
          >
            发消息
          </button>
          <button class="ghost" onclick={() => startEdit(friend)} disabled={busy}>备注</button>
          <button
            class="ghost"
            onclick={() => setBlocked(friend.userId, !friend.blocked)}
            disabled={busy}
          >
            {friend.blocked ? '取消屏蔽' : '屏蔽'}
          </button>
          <button
            class="ghost"
            onclick={() => act(() => removeFriend(friend.userId))}
            disabled={busy}
            {@attach ccNode({
              id: `friend.remove:${friend.userId}`,
              role: 'button',
              label: `删除好友 ${nameOf(friend)}`,
              actions: ['press'],
              mutating: true
            })}
          >
            删除
          </button>
        </div>
      </li>
    {:else}
      <li class="hint">还没有好友，点上方「加好友」</li>
    {/each}
  </ul>

  {#if error}
    <p class="error">{error}</p>
  {/if}
</div>
