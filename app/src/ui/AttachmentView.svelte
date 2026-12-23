<!-- 附件展示：图片直接看，其他给下载。签名 URL 会过期，按需刷新。 -->
<script lang="ts">
  import type { MessageAttachmentView } from '@chatto/client/timeline/messageAttachments';
  import { kernel } from '../kernel/instance';
  import type { AttachmentsService } from '../plugins/attachments';
  import { currentServer } from '../session.svelte';
  import { ccNode } from './automation';

  let { attachment, roomId }: { attachment: MessageAttachmentView; roomId: string } = $props();

  const isImage = $derived(attachment.contentType.startsWith('image/'));
  const src = $derived(attachment.thumbnailAssetUrl?.url ?? attachment.assetUrl?.url ?? '');
  const fullSrc = $derived(attachment.assetUrl?.url ?? src);
  const sizeText = $derived(
    attachment.width && attachment.height ? `${attachment.width}×${attachment.height}` : ''
  );

  let lightbox = $state(false);
  let busy = $state(false);
  let error = $state<string | null>(null);

  async function download() {
    const server = currentServer();
    if (!server || busy) return;
    busy = true;
    error = null;
    try {
      const service = kernel.services.resolve<AttachmentsService>('attachments');
      const content = await service.read(server, roomId, attachment.id);
      const blob = new Blob([content.data as BlobPart], { type: content.contentType });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = content.filename;
      link.click();
      URL.revokeObjectURL(url);
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      busy = false;
    }
  }
</script>

<div
  class="attachment"
  {@attach ccNode({
    id: `attachment:${attachment.id}`,
    role: 'figure',
    label: attachment.filename,
    actions: ['download'],
    mutating: false,
    scope: `room:${roomId}`,
    invoke: () => download()
  })}
>
  {#if isImage && src}
    <button class="thumb" onclick={() => (lightbox = true)} title={attachment.filename}>
      <img {src} alt={attachment.filename} loading="lazy" />
    </button>
  {:else}
    <button class="file" onclick={download} disabled={busy}>
      <span class="file-name">{attachment.filename}</span>
      <span class="hint">{attachment.contentType}{sizeText ? ` · ${sizeText}` : ''}</span>
      <span class="hint">{busy ? '下载中…' : '下载'}</span>
    </button>
  {/if}
  {#if error}<p class="error">{error}</p>{/if}
</div>

{#if lightbox}
  <div
    class="lightbox"
    role="presentation"
    onclick={() => (lightbox = false)}
    onkeydown={(event) => {
      if (event.key === 'Escape') lightbox = false;
    }}
  >
    <img src={fullSrc} alt={attachment.filename} />
    <div class="lightbox-bar">
      <span>{attachment.filename}</span>
      <button class="ghost" onclick={download}>下载</button>
      <button class="ghost" onclick={() => (lightbox = false)}>关闭</button>
    </div>
  </div>
{/if}
