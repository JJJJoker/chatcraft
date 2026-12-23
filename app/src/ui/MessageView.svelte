<script lang="ts">
  import type { TimelineEventView } from '@chatto/client/timeline/timelineEvents';
  import { isMessagePostedEvent } from '@chatto/client/timeline/timelineEvents';
  import { parseBody } from '../kernel/cep';
  import { displayNameFor } from '../kernel/display-name';
  import { currentServer } from '../session.svelte';
  import { ccNode } from './automation';
  import AttachmentView from './AttachmentView.svelte';
  import Avatar from './Avatar.svelte';
  import ExtPartView from './ExtPartView.svelte';
  import Reactions from './Reactions.svelte';

  /** 系统事件的文案。表现层可以随便改，语义（kind）由协议决定。 */
  const SYSTEM_LABELS: Record<string, string> = {
    roomCreated: '房间已创建',
    roomUpdated: '房间信息已更新',
    roomArchived: '房间已归档',
    roomUnarchived: '房间已取消归档',
    roomDeleted: '房间已删除',
    roomThreadingModeChanged: '线程模式已变更',
    callStarted: '通话已开始',
    callEnded: '通话已结束'
  };

  /**
   * 常驻群聊模式：成员进出不再刷屏。
   * 微信群里没人会看到「某某加入了群聊」的时间线噪音，这里同样隐藏。
   * 事件本身仍在协议与 automation 里可见，只是不渲染。
   */
  const HIDDEN_EVENTS = new Set(['userJoinedRoom', 'userLeftRoom']);

  let { event }: { event: TimelineEventView } = $props();

  const message = $derived(isMessagePostedEvent(event.event) ? event.event : null);
  const parts = $derived(parseBody(message?.body));
  const hidden = $derived(!message && HIDDEN_EVENTS.has(event.event.kind));
  /** 自己发的消息：表现层可据此左右分栏（微信风格插件用到）。 */
  const mine = $derived(Boolean(message && event.actorId && event.actorId === currentServer()?.viewerId));
  /** 群名片优先，其次好友备注，最后账号昵称。 */
  const author = $derived(
    displayNameFor(event.actorId ?? '', event.actor?.displayName ?? event.actor?.login ?? '未知用户')
  );
  const time = $derived(new Date(event.createdAt).toLocaleTimeString());
</script>

{#if hidden}
  <!-- 常驻群聊：进出提醒不渲染 -->
{:else if message}
  <article
    class={{ message: true, mine }}
    {@attach ccNode({
      id: `message.item:${event.id}`,
      role: 'article',
      label: `${author} 的消息`,
      actions: [],
      mutating: false,
      scope: `room:${message.roomId}`,
      state: { author, createdAt: event.createdAt, parts: parts.length, mine }
    })}
  >
    <div class="message-row">
      <Avatar src={event.actor?.avatarUrl ?? null} name={author} size={32} />
      <div class="message-main">
        <div class="meta"><strong>{author}</strong> <time>{time}</time></div>
    {#each parts as part}
      {#if part.kind === 'text'}
        <p class="text">{part.text}</p>
      {:else}
        <ExtPartView {part} roomId={message.roomId} messageId={event.id} />
      {/if}
    {/each}
    {#if message.attachments.length > 0}
      <div class="attachments">
        {#each message.attachments as attachment (attachment.id)}
          <AttachmentView {attachment} roomId={message.roomId} />
        {/each}
      </div>
    {/if}
    <Reactions reactions={message.reactions} roomId={message.roomId} messageEventId={event.id} />
      </div>
    </div>
  </article>
{:else}
  <div class="system">{SYSTEM_LABELS[event.event.kind] ?? event.event.kind}</div>
{/if}
