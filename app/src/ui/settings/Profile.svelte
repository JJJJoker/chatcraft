<!-- 我的资料：头像、昵称、简介。都是服务端账号数据，改完全设备可见。 -->
<script lang="ts">
  import { kernel } from '../../kernel/instance';
  import { avatarRejection, type ProfileService } from '../../plugins/profile';
  import { currentServer } from '../../session.svelte';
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
</div>
