<!--
  私聊的端到端加密面板：开关、对端指纹、安全码。
  双方都开启后消息才真正加密；只有一方开启时会明确提示等待。
-->
<script lang="ts">
  import { kernel } from '../kernel/instance';
  import { e2ee } from '../kernel/e2ee.svelte';
  import { ui, toast } from '../kernel/ui.svelte';
  import { currentServer } from '../session.svelte';
  import { offerBody } from '../plugins/e2ee';
  import { ccNode } from './automation';

  const server = $derived(currentServer());
  const roomId = $derived(ui.currentRoomId ?? '');
  const enabled = $derived(roomId ? e2ee.isEnabled(roomId) : false);
  const peer = $derived(roomId ? e2ee.peerOf(roomId) : null);
  const state = $derived(e2ee.state);
  const ready = $derived(roomId ? e2ee.canEncrypt(roomId) : false);

  let safety = $state<string | null>(null);
  let busy = $state(false);
  let error = $state<string | null>(null);

  // 对端公钥或房间变化时重算安全码。
  $effect(() => {
    const rid = roomId;
    const peerKey = peer?.key;
    if (!rid || !peerKey) {
      safety = null;
      return;
    }
    let cancelled = false;
    void e2ee.safetyNumber(rid).then((value) => {
      if (!cancelled) safety = value;
    });
    return () => {
      cancelled = true;
    };
  });

  async function enable() {
    const active = server;
    if (!active || !roomId || busy) return;
    if (state !== 'unlocked') {
      error = '请先到「设置 → 端到端加密」启用并解锁';
      return;
    }
    busy = true;
    error = null;
    try {
      e2ee.enableRoom(roomId);
      const offer = e2ee.offerPayload();
      if (offer) {
        // 把自己的公钥发给对方，对方据此协商同一把密钥。
        await kernel.call('messages.send', [active, roomId, offerBody(offer)]);
      }
      toast('已开启该私聊的端到端加密');
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      busy = false;
    }
  }

  function disable() {
    if (!roomId) return;
    e2ee.disableRoom(roomId);
    toast('已关闭该私聊的加密，之后的消息不再加密');
  }

  async function resendOffer() {
    const active = server;
    const offer = e2ee.offerPayload();
    if (!active || !roomId || !offer || busy) return;
    busy = true;
    try {
      await kernel.call('messages.send', [active, roomId, offerBody(offer)]);
      toast('已重新发送加密公钥');
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      busy = false;
    }
  }
</script>

{#if roomId}
  <aside class="panel">
    <h3>端到端加密</h3>

    {#if state === 'absent'}
      <p class="hint">本机还没有加密身份。到「设置 → 端到端加密」启用后才能在这里开启。</p>
    {:else if state === 'locked'}
      <p class="hint">加密已锁定。到「设置 → 端到端加密」输入口令解锁。</p>
    {:else if !enabled}
      <p class="hint">开启后这个私聊的消息在本机加密，服务器只存密文。</p>
      <button
        class="primary"
        onclick={enable}
        disabled={busy}
        {@attach ccNode({
          id: 'e2ee.room-enable',
          role: 'button',
          label: '开启该私聊加密',
          actions: ['press'],
          mutating: true,
          scope: `room:${roomId}`,
          invoke: () => enable()
        })}
      >
        {busy ? '开启中…' : '开启加密'}
      </button>
    {:else}
      <div class="e2ee-status">
        {#if ready}
          <span class="e2ee-badge">🔒 加密中</span>
        {:else}
          <span class="e2ee-badge locked">等待对方开启</span>
        {/if}
      </div>

      {#if !peer}
        <p class="hint">还没收到对方的加密公钥。对方也开启后会自动交换。</p>
        <button onclick={resendOffer} disabled={busy}>重发我的公钥</button>
      {:else}
        <div class="field">
          <span>对方指纹</span>
          <p class="fingerprint">{peer.fingerprint}</p>
        </div>
        {#if safety}
          <div class="field">
            <span>安全码（双方应完全一致）</span>
            <p class="safety-number" data-cc-id="e2ee.safety-number">{safety}</p>
            <p class="hint">用另一个渠道（电话、见面）核对这串数字。一致才能排除中间人。</p>
          </div>
        {/if}
        <button onclick={disable} disabled={busy}>关闭加密</button>
        <p class="hint">关闭只影响之后的消息；已加密的历史仍是密文。</p>
      {/if}
    {/if}

    {#if error}<p class="error">{error}</p>{/if}

    <hr class="section-rule" />
    <h4>加密会话里失效的功能</h4>
    <ul class="limit-list compact">
      <li><b>服务端搜索</b>服务器只有密文，搜不到内容。</li>
      <li><b>通知预览</b>推送只显示「加密消息」，不显示正文。</li>
      <li><b>附件</b>仍走服务端存储，未加密。</li>
    </ul>
  </aside>
{/if}
