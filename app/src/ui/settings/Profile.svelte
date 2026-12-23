<!-- 我的资料：头像、昵称、简介、密码。都是服务端账号数据。 -->
<script lang="ts">
  import { kernel } from '../../kernel/instance';
  import {
    avatarRejection,
    passwordRejection,
    PASSWORD_MIN,
    type ProfileService
  } from '../../plugins/profile';
  import { currentServer, signIn } from '../../session.svelte';
  import { ui, toast } from '../../kernel/ui.svelte';
  import Avatar from '../Avatar.svelte';
  import { ccNode } from '../automation';

  const service = () => kernel.services.resolve<ProfileService>('profile');
  const me = $derived(currentServer() ? service().me(currentServer()!) : null);

  let displayName = $state('');
  let bio = $state('');
  let busy = $state(false);
  let error = $state<string | null>(null);
  let notice = $state<string | null>(null);
  let fileInput: HTMLInputElement | undefined = $state();

  // 改密码：三个字段都不持久化，提交后立即清空。
  let currentPassword = $state('');
  let nextPassword = $state('');
  let confirmPassword = $state('');
  let pwBusy = $state(false);
  let pwError = $state<string | null>(null);
  let pwNotice = $state<string | null>(null);
  let showPasswords = $state(false);

  async function changePassword() {
    const server = currentServer();
    if (!server || pwBusy) return;
    const reason = passwordRejection(currentPassword, nextPassword, confirmPassword);
    if (reason) {
      pwError = reason;
      pwNotice = null;
      return;
    }
    pwBusy = true;
    pwError = null;
    pwNotice = null;
    // 改密前先记下登录信息：Chatto 会吊销所有会话，得用新密码重新登录。
    // baseUrl 是 API 端点（带 /api/connect），登录要用站点 origin。
    const serverUrl = new URL(server.connection.apiConfig.baseUrl).origin;
    const login = service().me(server)?.login ?? '';
    // 新密码要先存一份：下面会清空表单，重登还得用它。
    const appliedPassword = nextPassword;
    try {
      await kernel.call('profile.changePassword', [server, currentPassword, appliedPassword]);
      currentPassword = '';
      nextPassword = '';
      confirmPassword = '';
      // 旧 token 此刻已失效，静默换一个新会话，用户不用手动重登。
      if (login) {
        await signIn(serverUrl, login, appliedPassword);
        // 重新登录后回到资料页，让用户看到结果。
        ui.settings = true;
        ui.settingsTab = 'profile';
      }
      // 用全局提示：重登会重建本组件，局部 state 会丢。
      toast('密码已修改，本机已用新密码重新登录。其他设备需要重新登录。');
    } catch (cause) {
      pwError = cause instanceof Error ? cause.message : String(cause);
    } finally {
      pwBusy = false;
    }
  }

  // 服务端资料到达后填入表单（只在你没在编辑时覆盖）。
  let touched = $state(false);
  $effect(() => {
    if (touched || !me) return;
    displayName = me.displayName;
    bio = me.bio;
  });

  async function run(action: () => Promise<void>, ok: string) {
    if (busy) return;
    busy = true;
    error = null;
    notice = null;
    try {
      await action();
      notice = ok;
      touched = false;
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      busy = false;
    }
  }

  const save = () =>
    run(async () => {
      const server = currentServer();
      if (!server) throw new Error('尚未登录');
      await service().update(server, { displayName, bio });
    }, '资料已保存');

  async function pickAvatar(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    const reason = avatarRejection(file);
    if (reason) {
      error = reason;
      return;
    }
    await run(async () => {
      const server = currentServer();
      if (!server) throw new Error('尚未登录');
      await service().uploadAvatar(server, file);
    }, '头像已更新');
  }

  const removeAvatar = () =>
    run(async () => {
      const server = currentServer();
      if (!server) throw new Error('尚未登录');
      await service().removeAvatar(server);
    }, '头像已移除');
</script>

<div class="settings-panel">
  <h3>我的资料</h3>
  <p class="hint">头像与昵称存在服务端，所有设备与所有联系人看到的都是这一份。</p>

  <div class="profile-head">
    <Avatar src={me?.avatarUrl ?? null} name={me?.displayName ?? ''} size={72} />
    <div class="profile-actions">
      <input bind:this={fileInput} type="file" accept="image/*" class="hidden-file" onchange={pickAvatar} aria-label="选择头像" />
      <button
        onclick={() => fileInput?.click()}
        disabled={busy}
        {@attach ccNode({
          id: 'profile.avatar-pick',
          role: 'button',
          label: '更换头像',
          actions: ['press'],
          mutating: true
        })}
      >
        更换头像
      </button>
      {#if me?.avatarUrl}
        <button class="ghost" onclick={removeAvatar} disabled={busy}>移除头像</button>
      {/if}
      <span class="hint">图片，最大 8 MB</span>
    </div>
  </div>

  <dl class="kv">
    <dt>用户名</dt>
    <dd class="mono">{me?.login ?? '-'}</dd>
  </dl>

  <label class="field">
    昵称
    <input
      bind:value={displayName}
      oninput={() => (touched = true)}
      maxlength="64"
      {@attach ccNode({
        id: 'profile.display-name',
        role: 'textbox',
        label: '昵称',
        actions: ['set'],
        mutating: false,
        state: { value: displayName },
        invoke: (action, params) => {
          if (action === 'set') {
            displayName = String(params?.value ?? '');
            touched = true;
          }
        }
      })}
    />
  </label>

  <label class="field">
    简介（可选）
    <textarea bind:value={bio} oninput={() => (touched = true)} rows="2" maxlength="500"></textarea>
  </label>

  <button
    class="primary"
    onclick={save}
    disabled={busy || !displayName.trim()}
    {@attach ccNode({
      id: 'profile.save',
      role: 'button',
      label: '保存资料',
      actions: ['press'],
      mutating: true,
      invoke: () => save()
    })}
  >
    {busy ? '保存中…' : '保存'}
  </button>

  {#if notice}<p class="notice">{notice}</p>{/if}
  {#if error}<p class="error">{error}</p>{/if}

  <hr class="section-rule" />

  <h3>修改密码</h3>
  <p class="hint">改完本机会自动用新密码重新登录，其他设备需要手动重新登录。</p>

  <label class="field">
    当前密码
    <input
      type={showPasswords ? 'text' : 'password'}
      bind:value={currentPassword}
      autocomplete="current-password"
      {@attach ccNode({
        id: 'profile.password-current',
        role: 'textbox',
        label: '当前密码',
        actions: ['set'],
        mutating: false,
        sensitive: true,
        invoke: (action, params) => {
          if (action === 'set') currentPassword = String(params?.value ?? '');
        }
      })}
    />
  </label>

  <label class="field">
    新密码（至少 {PASSWORD_MIN} 位）
    <input
      type={showPasswords ? 'text' : 'password'}
      bind:value={nextPassword}
      autocomplete="new-password"
      {@attach ccNode({
        id: 'profile.password-next',
        role: 'textbox',
        label: '新密码',
        actions: ['set'],
        mutating: false,
        sensitive: true,
        invoke: (action, params) => {
          if (action === 'set') nextPassword = String(params?.value ?? '');
        }
      })}
    />
  </label>

  <label class="field">
    确认新密码
    <input
      type={showPasswords ? 'text' : 'password'}
      bind:value={confirmPassword}
      autocomplete="new-password"
      {@attach ccNode({
        id: 'profile.password-confirm',
        role: 'textbox',
        label: '确认新密码',
        actions: ['set'],
        mutating: false,
        sensitive: true,
        invoke: (action, params) => {
          if (action === 'set') confirmPassword = String(params?.value ?? '');
        }
      })}
    />
  </label>

  <label class="checkbox-row">
    <input type="checkbox" bind:checked={showPasswords} />
    显示密码
  </label>

  <button
    class="primary"
    onclick={changePassword}
    disabled={pwBusy || !currentPassword || !nextPassword || !confirmPassword}
    {@attach ccNode({
      id: 'profile.password-submit',
      role: 'button',
      label: '修改密码',
      actions: ['press'],
      mutating: true,
      invoke: () => changePassword()
    })}
  >
    {pwBusy ? '修改中…' : '修改密码'}
  </button>

  {#if pwNotice}<p class="notice">{pwNotice}</p>{/if}
  {#if pwError}<p class="error">{pwError}</p>{/if}
</div>
