<!-- 表情回应：已有回应可点掉，快捷栏可加新的。 -->
<script lang="ts">
  import type { ReactionSummaryView } from '@chatto/client/timeline/reactions';
  import { kernel } from '../kernel/instance';
  import type { ReactionsService } from '../plugins/reactions';
  import { currentServer } from '../session.svelte';
  import { ccNode } from './automation';

  let {
    reactions,
    roomId,
    messageEventId
  }: { reactions: ReactionSummaryView[]; roomId: string; messageEventId: string } = $props();

  const service = () => kernel.services.resolve<ReactionsService>('reactions');
  let picker = $state(false);
  let error = $state<string | null>(null);

  async function toggle(emoji: string, hasReacted: boolean) {
    const server = currentServer();
    if (!server) return;
    error = null;
    try {
      await service().toggle(server, roomId, messageEventId, emoji, hasReacted);
      picker = false;
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    }
  }
</script>

<div class="reactions">
  {#each reactions as reaction (reaction.emoji)}
    <button
      class={{ reaction: true, mine: reaction.hasReacted }}
      onclick={() => toggle(service().display(reaction.emoji), reaction.hasReacted)}
      title={reaction.hasReacted ? '取消回应' : '回应'}
      {@attach ccNode({
        id: `reaction:${messageEventId}:${reaction.emoji}`,
        role: 'button',
        label: `${service().display(reaction.emoji)} ${reaction.count}`,
        actions: ['press'],
        mutating: true,
        scope: `room:${roomId}`
      })}
    >
      {service().display(reaction.emoji)} {reaction.count}
    </button>
  {/each}

  <button
    class="reaction add"
    onclick={() => (picker = !picker)}
    title="添加回应"
    {@attach ccNode({
      id: `reaction.add:${messageEventId}`,
      role: 'button',
      label: '添加回应',
      actions: ['press'],
      mutating: false,
      scope: `room:${roomId}`
    })}
  >
    ＋
  </button>

  {#if picker}
    <div class="picker-row">
      {#each service().quick as emoji (emoji)}
        <button class="reaction" onclick={() => toggle(emoji, false)}>{emoji}</button>
      {/each}
    </div>
  {/if}
  {#if error}<span class="error">{error}</span>{/if}
</div>
