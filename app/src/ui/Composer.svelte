<script lang="ts">
  import { kernel } from '../kernel/instance';
  import { ui } from '../kernel/ui.svelte';
  import type { AttachmentsService, UploadedAttachment } from '../plugins/attachments';
  import { currentServer } from '../session.svelte';
  import { ccNode } from './automation';

  let draft = $state('');
  let busy = $state(false);
  let error = $state<string | null>(null);
  let pending = $state<UploadedAttachment[]>([]);
  let uploading = $state(0);
  let progress = $state('');
  let fileInput: HTMLInputElement | undefined = $state();

  const attachments = () => kernel.services.resolve<AttachmentsService>('attachments');
  /**
   * 是否有内容可发。与 busy / uploading 分开：
   * automation 先 set 再 press，中间只隔一个微任务，
   * 若把 busy 混进同一个 derived，按钮的 disabled 可能还没更新就被调用。
   */
  const hasContent = $derived(draft.trim().length > 0 || pending.length > 0);
  const canSend = $derived(!busy && uploading === 0 && hasContent);

  /**
   * 发送串行化。
   *
   * automation 可以连续调用（set → press → set → press），中间只隔微任务；
   * 若上一条还在飞，直接丢弃会静默吞掉消息。这里排队等前一条完成，
   * 并把当时的内容与附件快照下来，避免等待期间被新的输入覆盖。
   */
  let queue: Promise<void> = Promise.resolve();

  async function send() {
    const server = currentServer();
    if (!server || !ui.currentRoomId) return;
    // 快照当前内容；空内容直接忽略。
    const text = draft;
    const assets = pending.map((item) => item.assetId);
    if (!text.trim() && assets.length === 0) return;
    const roomId = ui.currentRoomId;
    // 立刻清空输入区，让用户（与 automation）可以继续输入下一条。
    draft = '';
    pending = [];

    const task = queue.then(async () => {
      busy = true;
      error = null;
      try {
        await kernel.call('messages.send', [server, roomId, text, assets]);
      } catch (cause) {
        error = cause instanceof Error ? cause.message : String(cause);
      } finally {
        busy = false;
      }
    });
    // 队列不因单条失败而中断。
    queue = task.catch(() => {});
    await task;
  }

  async function pickFiles(event: Event) {
    const input = event.target as HTMLInputElement;
    const files = [...(input.files ?? [])];
    input.value = '';
    const server = currentServer();
    if (!server || !ui.currentRoomId || files.length === 0) return;
    error = null;

    const service = attachments();
    // 上传策略来自服务端状态（大小上限、是否允许视频）。
    const limits = {
      videoProcessingEnabled: server.serverInfo.videoProcessingEnabled,
      maxUploadSize: server.serverInfo.maxUploadSize
    };
    for (const file of files) {
      if (pending.length + uploading >= service.maxPerMessage) {
        error = `一条消息最多 ${service.maxPerMessage} 个附件`;
        break;
      }
      const reason = service.reject(file, limits);
      if (reason) {
        error = `${file.name}：${reason}`;
        continue;
      }
      uploading += 1;
      progress = `上传 ${file.name}…`;
      try {
        const uploaded = await service.upload(server, ui.currentRoomId, file, (done, total) => {
          progress = `上传 ${file.name} ${Math.round((done / Math.max(total, 1)) * 100)}%`;
        });
        pending = [...pending, uploaded];
      } catch (cause) {
        error = `${file.name} 上传失败：${cause instanceof Error ? cause.message : String(cause)}`;
      } finally {
        uploading -= 1;
        if (uploading === 0) progress = '';
      }
    }
  }

  function removePending(assetId: string) {
    pending = pending.filter((item) => item.assetId !== assetId);
  }

  function onKeydown(event: KeyboardEvent) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void send();
    }
  }

  /** 粘贴图片直接当附件。 */
  async function onPaste(event: ClipboardEvent) {
    const files = [...(event.clipboardData?.files ?? [])];
    if (files.length === 0) return;
    event.preventDefault();
    const transfer = new DataTransfer();
    for (const file of files) transfer.items.add(file);
    if (fileInput) {
      fileInput.files = transfer.files;
      await pickFiles({ target: fileInput } as unknown as Event);
    }
  }
</script>

<div class="composer-wrap">
  {#if pending.length > 0 || uploading > 0}
    <div class="pending">
      {#each pending as item (item.assetId)}
        <span class="chip-file">
          {item.filename}
          <button class="ghost tiny" onclick={() => removePending(item.assetId)} title="移除">×</button>
        </span>
      {/each}
      {#if progress}<span class="hint">{progress}</span>{/if}
    </div>
  {/if}

  <div class="composer">
    <input
      bind:this={fileInput}
      type="file"
      multiple
      class="hidden-file"
      onchange={pickFiles}
      aria-label="选择附件"
    />
    <button
      class="attach"
      onclick={() => fileInput?.click()}
      disabled={uploading > 0}
      title="添加附件（也可直接粘贴图片）"
      {@attach ccNode({
        id: 'composer.attach',
        role: 'button',
        label: '添加附件',
        actions: ['press'],
        mutating: false,
        scope: `room:${ui.currentRoomId}`,
        invoke: () => fileInput?.click()
      })}
    >
      📎
    </button>
    <textarea
      bind:value={draft}
      onkeydown={onKeydown}
      onpaste={onPaste}
      rows="2"
      placeholder="输入消息，Enter 发送，Shift+Enter 换行"
      {@attach ccNode({
        id: 'composer.input',
        role: 'textbox',
        label: '消息输入框',
        actions: ['set'],
        mutating: false,
        scope: `room:${ui.currentRoomId}`,
        state: { value: draft, attachments: pending.length },
        invoke: (action, params) => {
          if (action === 'set') draft = String(params?.value ?? '');
        }
      })}
    ></textarea>
    <button
      onclick={send}
      disabled={!canSend}
      {@attach ccNode({
        id: 'composer.send',
        role: 'button',
        label: '发送',
        actions: ['press'],
        mutating: true,
        scope: `room:${ui.currentRoomId}`,
        invoke: () => send()
      })}
    >
      {busy ? '发送中…' : '发送'}
    </button>
  </div>
</div>
{#if error}
  <p class="error composer-error">{error}</p>
{/if}
