<!--
  通话面板：发起 / 接听 / 静音 / 摄像头 / 屏幕共享 / 挂断。

  这是默认模块，插件可以 replaces 掉换成自己的通话界面。
  媒体与信令都在 kernel.calls 里，这里只管呈现与操作。
-->
<script lang="ts">
  import { kernel } from '../kernel/instance';
  import { currentServer } from '../session.svelte';
  import { ui, toast } from '../kernel/ui.svelte';
  import type { CallsService } from '../plugins/calls.svelte';
  import { ccNode } from './automation';
  import Avatar from './Avatar.svelte';
  import { nameInRoom } from '../kernel/display-name';

  const calls = $derived(kernel.services.resolve('calls') as CallsService);
  const state = $derived(calls.state);
  const server = $derived(currentServer());
  const roomId = $derived(ui.currentRoomId);
  const inThisRoom = $derived(state.roomId === roomId && state.phase === 'connected');
  const busy = $derived(state.phase === 'connecting');
  const someoneInCall = $derived(
    server && roomId ? calls.activeIn(server, roomId) : false
  );

  let error = $state<string | null>(null);

  async function run(action: () => Promise<unknown>, ok?: string) {
    error = null;
    try {
      await action();
      if (ok) toast(ok);
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    }
  }

  /** 远端音频要挂到真实 audio 元素才会出声。 */
  function mountAudio(node: HTMLAudioElement, userId: string) {
    calls.attachAudio(userId, node);
    return {
      update(id: string) {
        calls.attachAudio(id, node);
      },
      destroy() {
        node.srcObject = null;
      }
    };
  }
  function mountVideo(node: HTMLVideoElement, userId: string) {
    calls.attachVideo(userId, node);
    return {
      update(id: string) {
        calls.attachVideo(id, node);
      },
      destroy() {
        node.srcObject = null;
      }
    };
  }
</script>

{#if state.phase === 'connected' || state.phase === 'connecting'}
  <div class="call-bar" data-module="core.callbar">
    <div class="row spread">
      <div class="row call-status">
        <span class={{ 'dot': true, live: state.phase === 'connected' }}></span>
        <strong>
          {state.phase === 'connecting' ? '正在接通…' : `通话中 · ${state.peers.length + 1} 人`}
        </strong>
        {#if state.encrypted}
          <span class="tag on" title="媒体端到端加密，服务器只转密文">已加密</span>
        {:else}
          <span class="tag warn" title="此浏览器不支持媒体加密或未下发密钥">未加密</span>
        {/if}
        {#if !inThisRoom}
          <span class="hint">（在别的会话里）</span>
        {/if}
      </div>
      <div class="row wrap call-controls">
        <button
          class={{ ghost: true, off: !state.microphone }}
          onclick={() => run(() => calls.setMicrophone(!state.microphone))}
          {@attach ccNode({
            id: 'call.toggle-mic',
            role: 'button',
            label: state.microphone ? '静音' : '取消静音',
            actions: ['press'],
            mutating: true,
            state: { on: state.microphone },
            invoke: () => calls.setMicrophone(!state.microphone)
          })}
        >
          {state.microphone ? '麦克风开' : '已静音'}
        </button>
        <button
          class={{ ghost: true, off: !state.camera }}
          onclick={() => run(() => calls.setCamera(!state.camera))}
          {@attach ccNode({
            id: 'call.toggle-camera',
            role: 'button',
            label: state.camera ? '关闭摄像头' : '打开摄像头',
            actions: ['press'],
            mutating: true,
            state: { on: state.camera },
            invoke: () => calls.setCamera(!state.camera)
          })}
        >
          {state.camera ? '摄像头开' : '摄像头关'}
        </button>
        <button
          class={{ ghost: true, on: state.screenShare }}
          onclick={() => run(() => calls.setScreenShare(!state.screenShare))}
          {@attach ccNode({
            id: 'call.toggle-screen',
            role: 'button',
            label: state.screenShare ? '停止共享' : '共享屏幕',
            actions: ['press'],
            mutating: true,
            state: { on: state.screenShare },
            invoke: () => calls.setScreenShare(!state.screenShare)
          })}
        >
          {state.screenShare ? '停止共享' : '共享屏幕'}
        </button>
        <button
          class="danger"
          onclick={() => run(() => calls.leave(), '已挂断')}
          {@attach ccNode({
            id: 'call.hangup',
            role: 'button',
            label: '挂断',
            actions: ['press'],
            mutating: true,
            invoke: () => calls.leave()
          })}
        >
          挂断
        </button>
      </div>
    </div>

    {#if state.peers.length > 0}
      <div class="call-peers">
        {#each state.peers as peer (peer.userId)}
          <div class={{ 'call-peer': true, speaking: peer.speaking }}>
            {#if peer.camera}
              <!-- svelte-ignore a11y_media_has_caption -->
              <video autoplay playsinline muted {@attach (n) => mountVideo(n, peer.userId)}></video>
            {:else}
              <Avatar src={null} name={nameInRoom(state.roomId, peer.userId, peer.userId)} size={40} />
            {/if}
            <span class="peer-name">{nameInRoom(state.roomId, peer.userId, peer.userId)}</span>
            {#if !peer.microphone}<span class="peer-muted">静音</span>{/if}
            <!-- 远端声音必须挂到 audio 元素才播得出来 -->
            <!-- svelte-ignore a11y_media_has_caption -->
            <audio autoplay {@attach (n) => mountAudio(n, peer.userId)}></audio>
          </div>
        {/each}
      </div>
    {:else if state.phase === 'connected'}
      <p class="hint">还没有其他人加入。他们在这个会话点「加入通话」即可。</p>
    {/if}

    {#if error}<p class="error">{error}</p>{/if}
  </div>
{:else if roomId}
  <div class="call-invite">
    {#if someoneInCall}
      <span class="hint">这个会话里有人正在通话。</span>
    {/if}
    <button
      class="ghost"
      disabled={busy}
      onclick={() => run(() => server && calls.join(server, roomId), '已接通')}
      {@attach ccNode({
        id: 'call.start',
        role: 'button',
        label: someoneInCall ? '加入通话' : '发起通话',
        actions: ['press'],
        mutating: true,
        invoke: () => (server ? calls.join(server, roomId) : undefined)
      })}
    >
      {someoneInCall ? '加入通话' : '发起通话'}
    </button>
    <button
      class="ghost"
      disabled={busy}
      onclick={() => run(() => server && calls.join(server, roomId, { audioOnly: true }), '已接通')}
      {@attach ccNode({
        id: 'call.start-audio',
        role: 'button',
        label: '纯语音通话',
        actions: ['press'],
        mutating: true,
        invoke: () => (server ? calls.join(server, roomId, { audioOnly: true }) : undefined)
      })}
    >
      纯语音
    </button>
    {#if error}<span class="error">{error}</span>{/if}
  </div>
{/if}
