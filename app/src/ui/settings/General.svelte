<!-- 设置 → 常规：账号信息与主题。 -->
<script lang="ts">
  import { kernel } from '../../kernel/instance';
  import type { NotificationsService } from '../../plugins/notifications';
  import { REPO, type UpdateService } from '../../plugins/updates.svelte';
  import { currentServer, signOut } from '../../session.svelte';
  import { ccNode } from '../automation';

  const server = $derived(currentServer());
  const sync = $derived(kernel.sync.state);

  const update = kernel.services.resolve<UpdateService>('updates');
  const platform = $derived(update.platform());
  const isWebLike = $derived(platform === 'web' || platform === 'pwa' || platform === 'ios' || platform === 'android');
  const downloadAsset = $derived(update.state.latest ? update.assetForPlatform() : null);
  const platformLabel = $derived(
    ({ macos: 'macOS 客户端', windows: 'Windows 客户端', linux: 'Linux 客户端', ios: 'iOS', android: 'Android', pwa: '已安装的应用', web: '网页' } as Record<string, string>)[platform] ?? platform
  );

  const notify = () => kernel.services.resolve<NotificationsService>('notifications');
  let desktop = $state(notify().desktopState());
  let pushOn = $state(false);
  let notifyError = $state<string | null>(null);
  const desktopLabel = $derived(
    desktop === 'granted' ? '已允许' : desktop === 'denied' ? '已被浏览器拒绝' : desktop === 'unsupported' ? '浏览器不支持' : '未询问'
  );

  $effect(() => {
    if (!server) return;
    void notify().pushEnabled().then((value) => (pushOn = value)).catch(() => (pushOn = false));
    void notify().refresh(server).catch(() => {});
  });

  async function runNotify(action: () => unknown) {
    notifyError = null;
    try {
      await action();
      desktop = notify().desktopState();
    } catch (cause) {
      notifyError = cause instanceof Error ? cause.message : String(cause);
    }
  }
  const viewer = $derived(server?.viewerUser);

  let accent = $state('#4c8dff');

  function applyAccent() {
    kernel.theme.set('--cc-accent', accent);
  }

  function resetTheme() {
    kernel.theme.reset();
    accent = '#4c8dff';
  }
</script>

<div class="settings-panel">
  <h3>账号</h3>
  <dl class="kv">
    <dt>用户名</dt>
    <dd>{viewer?.login ?? '-'}</dd>
    <dt>昵称</dt>
    <dd>{viewer?.displayName ?? '-'}</dd>
    <dt>服务器</dt>
    <dd>{server?.serverUrl ?? '-'}</dd>
  </dl>

  <h3>通知</h3>
  <dl class="kv">
    <dt>桌面通知</dt>
    <dd>{desktopLabel}</dd>
    <dt>后台推送</dt>
    <dd>{pushOn ? '已开启' : '未开启'}</dd>
  </dl>
  <div class="row wrap">
    <button
      onclick={() => runNotify(() => notify().requestDesktop())}
      disabled={desktop === 'granted' || desktop === 'unsupported'}
      {@attach ccNode({
        id: 'settings.notify-desktop',
        role: 'button',
        label: '允许桌面通知',
        actions: ['press'],
        mutating: true
      })}
    >
      允许桌面通知
    </button>
    {#if pushOn}
      <button
        onclick={() => runNotify(async () => { await notify().disablePush(server!); pushOn = false; })}
        {@attach ccNode({
          id: 'settings.push-off',
          role: 'button',
          label: '关闭后台推送',
          actions: ['press'],
          mutating: true
        })}
      >
        关闭后台推送
      </button>
    {:else}
      <button
        class="primary"
        onclick={() => runNotify(async () => { await notify().enablePush(server!); pushOn = true; })}
        {@attach ccNode({
          id: 'settings.push-on',
          role: 'button',
          label: '开启后台推送',
          actions: ['press'],
          mutating: true
        })}
      >
        开启后台推送
      </button>
    {/if}
  </div>
  {#if notifyError}<p class="error">{notifyError}</p>{/if}
  <p class="hint">
    桌面通知在页面开着但不在前台时弹；后台推送需要 https，关掉页面也能收到。
  </p>

  <h3>关于与更新</h3>
  <dl class="kv">
    <dt>当前版本</dt>
    <dd>{update.version}</dd>
    <dt>运行形态</dt>
    <dd>{platformLabel}</dd>
    <dt>最新版本</dt>
    <dd>
      {#if update.state.status === 'checking'}检查中…
      {:else if update.state.latest}{update.state.latest.version}
      {:else}未检查{/if}
    </dd>
  </dl>

  {#if update.state.status === 'available'}
    <p class="notice">
      有新版本 {update.state.latest?.version}。
      {#if downloadAsset}
        <a href={downloadAsset.url} target="_blank" rel="noreferrer">下载 {downloadAsset.name}</a>
      {:else if isWebLike}
        刷新页面即可用上新版。
      {/if}
      <a href={update.state.latest?.url} target="_blank" rel="noreferrer">查看更新说明</a>
    </p>
    {#if isWebLike}
      <button class="primary" onclick={() => window.location.reload()}>立即刷新</button>
    {/if}
  {:else if update.state.status === 'current'}
    <p class="hint">{update.state.message ?? '已经是最新版本'}</p>
  {:else if update.state.status === 'error'}
    <p class="error">检查更新失败：{update.state.message}</p>
  {/if}

  <div class="row wrap">
    <button
      onclick={() => update.check()}
      disabled={update.state.status === 'checking'}
      {@attach ccNode({
        id: 'settings.check-update',
        role: 'button',
        label: '检查更新',
        actions: ['press'],
        mutating: false,
        invoke: () => update.check()
      })}
    >
      检查更新
    </button>
    <a class="ghost-link" href={`https://github.com/${REPO.owner}/${REPO.name}`} target="_blank" rel="noreferrer">
      GitHub 仓库
    </a>
    <a class="ghost-link" href={`https://github.com/${REPO.owner}/${REPO.name}/blob/main/CLIENT.md`} target="_blank" rel="noreferrer">
      构建说明
    </a>
  </div>
  <p class="hint">
    {#if isWebLike}
      网页版刷新页面就是最新。要装桌面客户端请按「构建说明」自己构建（目前不提供预编译包）。
    {:else}
      桌面端要更新到新版，需按「构建说明」重新构建并覆盖安装。
    {/if}
  </p>

  <h3>账号同步</h3>
  <dl class="kv">
    <dt>状态</dt>
    <dd>
      {#if sync.status === 'synced'}已同步
      {:else if sync.status === 'syncing'}同步中…
      {:else if sync.status === 'error'}同步失败
      {:else}未开始{/if}
    </dd>
    <dt>版本</dt>
    <dd>r{sync.revision}</dd>
    {#if sync.lastSyncAt}
      <dt>最近同步</dt>
      <dd>{new Date(sync.lastSyncAt).toLocaleString('zh-CN', { hour12: false })}</dd>
    {/if}
  </dl>
  {#if sync.message}<p class="error">{sync.message}</p>{/if}
  <div class="row">
    <button
      onclick={() => kernel.sync.push()}
      {@attach ccNode({
        id: 'settings.sync-now',
        role: 'button',
        label: '立即同步',
        actions: ['press'],
        mutating: true,
        invoke: () => kernel.sync.push()
      })}
    >
      立即同步
    </button>
    <button class="ghost" onclick={() => kernel.sync.pull()}>拉取远端</button>
  </div>
  <p class="hint">
    插件安装记录、授权、主题设置与插件数据（界面方案等）随账号走。换设备登录同一账号会自动恢复。
  </p>

  <h3>外观</h3>
  <label class="field">
    强调色
    <div class="row">
      <input type="color" bind:value={accent} />
      <button onclick={applyAccent}>应用</button>
      <button
        class="ghost"
        onclick={resetTheme}
        {@attach ccNode({
          id: 'settings.theme-reset',
          role: 'button',
          label: '还原默认主题',
          actions: ['press'],
          mutating: true,
          invoke: () => resetTheme()
        })}
      >
        还原默认
      </button>
    </div>
  </label>
  <p class="hint">主题变量对所有模块生效；插件也可以贡献自己的变量，关闭插件后自动撤回。</p>

  <h3>会话</h3>
  <button class="danger" onclick={signOut}>退出登录</button>
</div>
