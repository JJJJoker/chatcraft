<script lang="ts">
  import type { FriendProfile } from '../contacts.svelte';
  import { kernel } from '../kernel/instance';
  import type { ContactsService } from '../plugins/contacts';
  import { ui } from '../kernel/ui.svelte';
  import { currentServer } from '../session.svelte';
  import { ccNode } from './automation';

  let query = $state('');
  let note = $state('');
  let results = $state<FriendProfile[]>([]);
  let busy = $state(false);
  let error = $state<string | null>(null);
  let sentTo = $state<string | null>(null);

  const contacts = () => kernel.services.resolve<ContactsService>('contacts');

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

  const search = () =>
    act(async () => {
      const server = currentServer();
      if (!server) throw new Error('未登录');
      results = await contacts().search(server, query);
      if (results.length === 0) error = '没有找到用户';
    });

  const send = (member: FriendProfile) =>
    act(async () => {
      const server = currentServer();
      if (!server) throw new Error('未登录');
      await contacts().sendRequest(server, member, note);
      sentTo = member.userId;
    });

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
  <div class="dialog" role="dialog" aria-label="添加好友" tabindex="-1" onclick={(event) => event.stopPropagation()}>
    <h3>添加好友</h3>
    <div class="row">
      <input
        bind:value={query}
        placeholder="输入用户名或昵称"
        onkeydown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            void search();
          }
        }}
        {@attach ccNode({
          id: 'add-friend.query',
          role: 'textbox',
          label: '搜索用户',
          actions: [],
          mutating: false,
          state: { value: query }
        })}
      />
      <button
        onclick={search}
        disabled={busy || !query.trim()}
        {@attach ccNode({
          id: 'add-friend.search',
          role: 'button',
          label: '搜索',
          actions: ['press'],
          mutating: false,
          invoke: () => search()
        })}
      >
        搜索
      </button>
    </div>

    <ul class="results">
      {#each results as member (member.userId)}
        <li>
          <span>{member.displayName} <small>@{member.login}</small></span>
          {#if sentTo === member.userId}
            <span class="tag">已发送</span>
          {:else}
            <button
              onclick={() => send(member)}
              disabled={busy}
              {@attach ccNode({
                id: `add-friend.send:${member.userId}`,
                role: 'button',
                label: `添加 ${member.displayName}`,
                actions: ['press'],
                mutating: true,
                invoke: () => send(member)
              })}
            >
              发送请求
            </button>
          {/if}
        </li>
      {/each}
    </ul>

    <label class="field">
      留言（可选）
      <textarea bind:value={note} rows="2"></textarea>
    </label>

    {#if error}<p class="error">{error}</p>{/if}
    <button class="ghost" onclick={close}>关闭</button>
  </div>
</div>
