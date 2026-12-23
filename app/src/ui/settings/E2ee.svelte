<!--
  端到端加密设置：启用、解锁、锁定、改口令、看指纹。
  私钥只在内存，绝不落盘；包裹后的私钥随账号同步。
-->
<script lang="ts">
  import { e2ee } from '../../kernel/e2ee.svelte';
  import { toast } from '../../kernel/ui.svelte';
  import { ccNode } from '../automation';

  let password = $state('');
  let confirm = $state('');
  let oldPassword = $state('');
  let busy = $state(false);
  let error = $state<string | null>(null);
  let mode = $state<'create' | 'unlock' | 'rewrap'>('create');

  const state = $derived(e2ee.state);
  const fingerprint = $derived(e2ee.myFingerprint);

  // 状态变化时切到合适的表单。
  $effect(() => {
    if (state === 'absent') mode = 'create';
    else if (state === 'locked') mode = 'unlock';
  });

  async function run(action: () => Promise<void>, ok: string) {
    if (busy) return;
    busy = true;
    error = null;
    try {
      await action();
      password = '';
      confirm = '';
      oldPassword = '';
      toast(ok);
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      busy = false;
    }
  }

  function create() {
    if (password.length < 8) {
      error = '加密口令至少 8 位';
      return;
    }
    if (password !== confirm) {
      error = '两次输入的口令不一致';
      return;
    }
    void run(() => e2ee.createIdentity(password), '端到端加密已启用');
  }

  function unlock() {
    void run(() => e2ee.unlock(password), '已解锁，可以收发加密消息');
  }

  function rewrap() {
    if (password.length < 8) {
      error = '新口令至少 8 位';
      return;
    }
    if (password !== confirm) {
      error = '两次输入的口令不一致';
      return;
    }
    void run(() => e2ee.rewrap(oldPassword, password), '加密口令已更换，历史消息仍可读');
  }

  function lock() {
    e2ee.lock();
    toast('已锁定，加密消息暂时不可读');
  }
</script>

<div class="settings-section">
  <h3>端到端加密</h3>
  <p class="hint">
    只用于<strong>私聊</strong>。开启后消息在本机加密，服务器只存密文——它没有你的口令，读不了正文。
  </p>

  <div class="e2ee-status">
    {#if state === 'unlocked'}
      <span class="e2ee-badge">🔓 已解锁</span>
    {:else if state === 'locked'}
      <span class="e2ee-badge locked">🔒 已锁定</span>
    {:else}
      <span class="e2ee-badge locked">未启用</span>
    {/if}
  </div>

  {#if fingerprint}
    <div class="field">
      <span>本机指纹</span>
      <p class="fingerprint">{fingerprint}</p>
      <p class="hint">和对方核对指纹一致，才能排除中间人。</p>
    </div>
  {/if}

  {#if mode === 'create' && state === 'absent'}
    <div class="notice-box">
      <b>先想清楚再启用</b>
      <ul class="ticks">
        <li>口令<strong>无法找回</strong>。忘了它，加密历史永久不可读。</li>
        <li>加密会话里服务端搜索、消息预览推送都失效。</li>
        <li>口令与登录密码相互独立，建议不要相同。</li>
      </ul>
    </div>
    <label class="field">
      设置加密口令（至少 8 位）
      <input
        type="password"
        bind:value={password}
        autocomplete="new-password"
        {@attach ccNode({
          id: 'e2ee.create-password',
          role: 'textbox',
          label: '加密口令',
          actions: ['set'],
          mutating: false,
          sensitive: true,
          invoke: (action, params) => {
            if (action === 'set') password = String(params?.value ?? '');
          }
        })}
      />
    </label>
    <label class="field">
      确认口令
      <input
        type="password"
        bind:value={confirm}
        autocomplete="new-password"
        {@attach ccNode({
          id: 'e2ee.create-confirm',
          role: 'textbox',
          label: '确认加密口令',
          actions: ['set'],
          mutating: false,
          sensitive: true,
          invoke: (action, params) => {
            if (action === 'set') confirm = String(params?.value ?? '');
          }
        })}
      />
    </label>
    <button
      class="primary"
      onclick={create}
      disabled={busy || !password || !confirm}
      {@attach ccNode({
        id: 'e2ee.create',
        role: 'button',
        label: '启用端到端加密',
        actions: ['press'],
        mutating: true,
        invoke: () => create()
      })}
    >
      {busy ? '生成密钥中…' : '启用端到端加密'}
    </button>
  {:else if state === 'locked'}
    <label class="field">
      加密口令
      <input
        type="password"
        bind:value={password}
        autocomplete="current-password"
        {@attach ccNode({
          id: 'e2ee.unlock-password',
          role: 'textbox',
          label: '加密口令',
          actions: ['set'],
          mutating: false,
          sensitive: true,
          invoke: (action, params) => {
            if (action === 'set') password = String(params?.value ?? '');
          }
        })}
      />
    </label>
    <div class="row">
      <button
        class="primary"
        onclick={unlock}
        disabled={busy || !password}
        {@attach ccNode({
          id: 'e2ee.unlock',
          role: 'button',
          label: '解锁',
          actions: ['press'],
          mutating: true,
          invoke: () => unlock()
        })}
      >
        {busy ? '解锁中…' : '解锁'}
      </button>
      <button onclick={() => (mode = 'rewrap')} disabled={busy}>换口令</button>
    </div>
    {#if mode === 'rewrap'}
      <p class="hint">换口令需要旧口令。公钥不变，所以历史消息仍然可读。</p>
      <label class="field">
        当前口令
        <input type="password" bind:value={oldPassword} autocomplete="current-password" />
      </label>
      <label class="field">
        新口令（至少 8 位）
        <input type="password" bind:value={password} autocomplete="new-password" />
      </label>
      <label class="field">
        确认新口令
        <input type="password" bind:value={confirm} autocomplete="new-password" />
      </label>
      <button class="primary" onclick={rewrap} disabled={busy || !oldPassword || !password || !confirm}>
        {busy ? '更换中…' : '更换口令'}
      </button>
    {/if}
  {:else if state === 'unlocked'}
    <p class="hint">
      在私聊的会话面板里开启该会话的加密。双方都开启后，消息才真正端到端加密。
    </p>
    <div class="row">
      <button onclick={lock} disabled={busy}>立即锁定</button>
      <button onclick={() => (mode = 'rewrap')} disabled={busy}>换口令</button>
    </div>
    {#if mode === 'rewrap'}
      <label class="field">
        当前口令
        <input type="password" bind:value={oldPassword} autocomplete="current-password" />
      </label>
      <label class="field">
        新口令（至少 8 位）
        <input type="password" bind:value={password} autocomplete="new-password" />
      </label>
      <label class="field">
        确认新口令
        <input type="password" bind:value={confirm} autocomplete="new-password" />
      </label>
      <button class="primary" onclick={rewrap} disabled={busy || !oldPassword || !password || !confirm}>
        {busy ? '更换中…' : '更换口令'}
      </button>
    {/if}
  {/if}

  {#if error}<p class="error">{error}</p>{/if}

  <hr class="section-rule" />
  <h4>这套加密做不到什么</h4>
  <ul class="limit-list compact">
    <li><b>没有前向保密</b>每个会话一把固定密钥。做到 Signal 级别需要双棘轮，不在本版范围。</li>
    <li><b>公钥经服务器分发</b>所以必须核对指纹或安全码，否则无法排除中间人。</li>
    <li><b>群聊不支持</b>成员进出要轮换密钥，复杂度高，本版只做私聊。</li>
    <li><b>附件不加密</b>附件走服务端资产存储，仍是明文。加密会话里请避免发敏感文件。</li>
    <li><b>口令丢了就没了</b>没有找回后门，这是 E2EE 的代价而不是缺陷。</li>
  </ul>
</div>
