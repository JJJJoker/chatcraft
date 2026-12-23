<script lang="ts">
  import { kernel } from '../kernel/instance';
  import type { AccountsService } from '../plugins/accounts';
  import { ui } from '../kernel/ui.svelte';
  import { session, signIn } from '../session.svelte';
  import { ccNode } from './automation';
  import { defaultServerUrl } from './serverUrl';

  let serverUrl = $state(defaultServerUrl());
  let login = $state('');
  let displayName = $state('');
  let email = $state('');
  let password = $state('');
  let confirmation = $state('');
  let busy = $state(false);
  let error = $state<string | null>(null);

  const accounts = () => kernel.services.resolve<AccountsService>('accounts');

  async function submit() {
    if (busy) return;
    error = null;
    if (password !== confirmation) {
      error = '两次输入的密码不一致';
      return;
    }
    busy = true;
    try {
      await accounts().register(serverUrl, {
        login: login.trim(),
        password,
        displayName: displayName.trim() || undefined,
        email: email.trim() || undefined
      });
      // 建号成功后直接登录，省一步。
      await signIn(serverUrl, login.trim(), password);
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      busy = false;
    }
  }

  function backToLogin() {
    session.error = null;
    ui.authMode = 'login';
  }
</script>

<form
  class="login"
  onsubmit={(event) => {
    event.preventDefault();
    void submit();
  }}
>
  <h1>注册</h1>
  <p class="hint">用户名 + 密码即可，不需要邮箱验证码。同一个邮箱可以注册多个账号。</p>

  <label>
    服务器
    <input bind:value={serverUrl} autocomplete="url" />
  </label>

  <label>
    用户名（2-32 位，字母数字与 . _ -）
    <input
      bind:value={login}
      autocomplete="username"
      {@attach ccNode({
        id: 'register.login',
        role: 'textbox',
        label: '用户名',
        actions: [],
        mutating: false,
        state: { value: login }
      })}
    />
  </label>

  <label>
    昵称（可选）
    <input bind:value={displayName} autocomplete="nickname" />
  </label>

  <label>
    密码（至少 8 位）
    <input
      type="password"
      bind:value={password}
      autocomplete="new-password"
      {@attach ccNode({
        id: 'register.password',
        role: 'textbox',
        label: '密码',
        actions: [],
        mutating: false
      })}
    />
  </label>

  <label>
    确认密码
    <input type="password" bind:value={confirmation} autocomplete="new-password" />
  </label>

  <label>
    邮箱（可选，仅作联系信息；同一邮箱可用于多个账号）
    <input
      type="email"
      bind:value={email}
      autocomplete="email"
      {@attach ccNode({
        id: 'register.email',
        role: 'textbox',
        label: '邮箱',
        actions: [],
        mutating: false,
        state: { value: email }
      })}
    />
  </label>

  <button
    class="primary"
    type="submit"
    disabled={busy || login.trim().length < 2 || password.length < 8}
    {@attach ccNode({
      id: 'register.complete',
      role: 'button',
      label: '注册并登录',
      actions: ['press'],
      mutating: true,
      invoke: () => submit()
    })}
  >
    {busy ? '创建中…' : '注册并登录'}
  </button>

  <button type="button" class="ghost" onclick={backToLogin}>返回登录</button>

  {#if error}
    <p class="error">{error}</p>
  {/if}
</form>
