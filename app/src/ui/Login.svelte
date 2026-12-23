<script lang="ts">
  import { ui } from '../kernel/ui.svelte';
  import { session, signIn } from '../session.svelte';
  import { ccNode } from './automation';
  import { defaultServerUrl } from './serverUrl';

  let serverUrl = $state(defaultServerUrl());
  let login = $state('');
  let password = $state('');
  let busy = $state(false);

  async function submit() {
    if (busy) return;
    busy = true;
    await signIn(serverUrl, login, password);
    busy = false;
  }
</script>

<form
  class="login"
  onsubmit={(event) => {
    event.preventDefault();
    void submit();
  }}
>
  <h1>ChatCraft</h1>
  <p class="hint">基础版：内核 + 官方默认插件，没有第三方插件。</p>

  <label>
    服务器
    <input
      bind:value={serverUrl}
      autocomplete="url"
      {@attach ccNode({
        id: 'auth.server-url',
        role: 'textbox',
        label: '服务器地址',
        actions: [],
        mutating: false,
        state: { value: serverUrl }
      })}
    />
  </label>

  <label>
    用户名
    <input
      bind:value={login}
      autocomplete="username"
      {@attach ccNode({
        id: 'auth.login',
        role: 'textbox',
        label: '用户名',
        actions: [],
        mutating: false,
        state: { value: login }
      })}
    />
  </label>

  <label>
    密码
    <input
      type="password"
      bind:value={password}
      autocomplete="current-password"
      {@attach ccNode({
        id: 'auth.password',
        role: 'textbox',
        label: '密码',
        actions: [],
        mutating: false
      })}
    />
  </label>

  <button
    class="primary"
    type="submit"
    disabled={busy}
    {@attach ccNode({
      id: 'auth.submit',
      role: 'button',
      label: '登录',
      actions: ['press'],
      mutating: true,
      invoke: () => submit()
    })}
  >
    {busy ? '登录中…' : '登录'}
  </button>

  <button
    type="button"
    class="ghost"
    onclick={() => {
      session.error = null;
      ui.authMode = 'register';
    }}
    {@attach ccNode({
      id: 'auth.go-register',
      role: 'button',
      label: '注册新账号',
      actions: ['press'],
      mutating: false,
      invoke: () => {
        session.error = null;
        ui.authMode = 'register';
      }
    })}
  >
    没有账号？注册
  </button>

  {#if session.error}
    <p class="error">{session.error}</p>
  {/if}
</form>
