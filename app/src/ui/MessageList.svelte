<script lang="ts">
  import { kernel } from '../kernel/instance';
  import type { MessagesService } from '../plugins/messages';
  import { ui } from '../kernel/ui.svelte';
  import { currentServer } from '../session.svelte';
  import { ccNode } from './automation';
  import MessageView from './MessageView.svelte';

  const timeline = $derived.by(() => {
    const server = currentServer();
    if (!server || !ui.currentRoomId) return null;
    return kernel.services.resolve<MessagesService>('messages').timeline(server, ui.currentRoomId);
  });

  const events = $derived(timeline?.events ?? []);

  let container: HTMLDivElement | undefined = $state();

  // 新消息到达时跟随到底部。
  $effect(() => {
    const count = events.length;
    if (count > 0 && container) container.scrollTop = container.scrollHeight;
  });
</script>

<div
  class="messages"
  bind:this={container}
  {@attach ccNode({
    id: 'message-list',
    role: 'log',
    label: '消息列表',
    actions: [],
    mutating: false,
    scope: `room:${ui.currentRoomId}`,
    state: { count: events.length, current: timeline?.isCurrent ?? false }
  })}
>
  {#each events as event (event.id)}
    <MessageView {event} />
  {/each}
</div>
