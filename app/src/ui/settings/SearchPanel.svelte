<!-- 消息搜索：全站或当前房间，点结果跳到那条消息。 -->
<script lang="ts">
  import type { MessageSearchResult } from '@chatto/client/api/messageSearch';
  import { kernel } from '../../kernel/instance';
  import { ui } from '../../kernel/ui.svelte';
  import type { SearchService } from '../../plugins/search';
  import { currentServer } from '../../session.svelte';
  import { ccNode } from '../automation';

  let text = $state('');
  let scope = $state<'all' | 'room'>('all');
  let results = $state<MessageSearchResult[]>([]);
  let cursor = $state<string | null>(null);
  let busy = $state(false);
  let available = $state<boolean | null>(null);
  let error = $state<string | null>(null);

  const service = () => kernel.services.resolve<SearchService>('search');

  $effect(() => {
    const server = currentServer();
    if (!server) return;
    void service()
      .available(server)
      .then((value) => (available = value))
      .catch(() => (available = false));
  });

  async function run(next = false) {
    const server = currentServer();
    if (!server || busy || !text.trim()) return;
    busy = true;
    error = null;
    try {
      const page = await service().query(server, {
        text,
        ...(scope === 'room' && ui.currentRoomId ? { roomId: ui.currentRoomId } : {}),
        cursor: next ? cursor : null
      });
      results = next ? [...results, ...page.results] : page.results;
      cursor = page.nextCursor;
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      busy = false;
    }
  }

  async function open(result: MessageSearchResult) {
    const server = currentServer();
    if (!server) return;
    error = null;
    try {
      await service().jump(server, result.roomId, result.id);
      ui.searchOpen = false;
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    }
  }

  function close() {
    ui.searchOpen = false;
  }
</script>

<div
  class="search-panel"
  {@attach ccNode({
    id: 'search.panel',
    role: 'dialog',
    label: '消息搜索',
    actions: [],
    mutating: false
  })}
>
  <div class="row spread">
    <h3>搜索消息</h3>
    <button class="ghost" onclick={close}>关闭</button>
  </div>

  {#if available === false}
    <p class="hint">服务器未开启消息搜索索引。</p>
  {/if}

  <form
    class="row"
    onsubmit={(event) => {
      event.preventDefault();
      void run();
    }}
  >
    <input
      bind:value={text}
      placeholder="输入关键词"
      {@attach ccNode({
        id: 'search.input',
        role: 'textbox',
        label: '搜索关键词',
        actions: ['set'],
        mutating: false,
        state: { value: text },
        invoke: (action, params) => {
          if (action === 'set') text = String(params?.value ?? '');
        }
      })}
    />
    <select bind:value={scope} aria-label="搜索范围">
      <option value="all">全部会话</option>
      <option value="room">当前会话</option>
    </select>
    <button
      type="submit"
      disabled={busy || !text.trim()}
      {@attach ccNode({
        id: 'search.submit',
        role: 'button',
        label: '搜索',
        actions: ['press'],
        mutating: false,
        invoke: () => run()
      })}
    >
      {busy ? '搜索中…' : '搜索'}
    </button>
  </form>

  {#if error}<p class="error">{error}</p>{/if}

  <ul class="search-results">
    {#each results as result (result.id)}
      <li>
        <button
          class="result"
          onclick={() => open(result)}
          {@attach ccNode({
            id: `search.result:${result.id}`,
            role: 'button',
            label: `${result.roomName ?? result.roomId} 的消息`,
            actions: ['press'],
            mutating: false,
            scope: `room:${result.roomId}`
          })}
        >
          <span class="result-meta">
            <b>{result.roomName ?? '私聊'}</b>
            · {result.actor?.displayName ?? result.actor?.login ?? '未知'}
            · {new Date(result.createdAt).toLocaleString('zh-CN', { hour12: false })}
            {#if result.attachmentCount > 0}· {result.attachmentCount} 个附件{/if}
          </span>
          <span class="result-body">{result.body.slice(0, 200)}</span>
        </button>
      </li>
    {:else}
      {#if !busy && text.trim()}<li class="hint">没有匹配的消息。</li>{/if}
    {/each}
  </ul>

  {#if cursor}
    <button class="ghost" onclick={() => run(true)} disabled={busy}>加载更多</button>
  {/if}
</div>
