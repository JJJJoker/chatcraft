<!--
  客户端专属设置：原生通知、托盘常驻、开机自启、本地数据目录。
  网页版显示说明与对比，让用户知道客户端多了什么。
-->
<script lang="ts">
  import { kernel } from '../../kernel/instance';
  import type { LocalDataService } from '../../plugins/localdata';
  import type { NotificationsService } from '../../plugins/notifications';
  import { shell, type GrantedDir } from '../../kernel/shell';
  import { currentServer } from '../../session.svelte';
  import { ccNode } from '../automation';

  const notify = () => kernel.services.resolve<NotificationsService>('notifications');
  const local = () => kernel.services.resolve<LocalDataService>('localdata');

  const native = $derived(notify().isNative());
  const server = $derived(currentServer());

  let dirs = $state<GrantedDir[]>([]);
  let minimize = $state(true);
  let autostartOn = $state(false);
  let busy = $state(false);
  let error = $state<string | null>(null);
  let notice = $state<string | null>(null);
  let newLabel = $state('data');

  $effect(() => {
    if (!native) return;
    void refresh();
  });

  async function refresh() {
    try {
      dirs = await local().list();
      minimize = await shell.getMinimizeToTray();
      autostartOn = await shell.autostartEnabled().catch(() => false);
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    }
  }

  async function run(action: () => Promise<unknown>, ok?: string) {
    busy = true;
    error = null;
    notice = null;
    try {
      await action();
      if (ok) notice = ok;
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      busy = false;
    }
  }

  const requestDir = () =>
    run(async () => {
      const label = newLabel.trim() || 'data';
      const granted = await local().request(label, `选择「${label}」的数据保存目录`);
      if (!granted) {
        notice = '已取消';
        return;
      }
      dirs = await local().list();
      notice = `已授权：${granted.path}`;
    });

  const revokeDir = (label: string) =>
    run(async () => {
      await local().revoke(label);
      dirs = await local().list();
    }, '已撤销授权（文件未删除）');

  const testWrite = (label: string) =>
    run(async () => {
      const stamp = new Date().toISOString();
      await local().writeJson(label, 'chatcraft-probe.json', { ok: true, at: stamp });
      const back = await local().readJson<{ at?: string }>(label, 'chatcraft-probe.json', {});
      if (back.at !== stamp) throw new Error('回读校验失败');
    }, '读写测试通过（写入了 chatcraft-probe.json）');

  const toggleMinimize = () =>
    run(async () => {
      minimize = await notify().minimizeToTray(!minimize);
    }, '已更新');

  const toggleAutostart = () =>
    run(async () => {
      await notify().autostart(!autostartOn);
      autostartOn = !autostartOn;
    }, '已更新');

  const sendTest = () =>
    run(async () => {
      if (!server) throw new Error('尚未登录');
      await notify().notify(server, 'ChatCraft 测试通知', '如果你看到这条，说明通知通道正常。');
    }, '已发送测试通知');

  const syncBadge = () =>
    run(async () => {
      if (!server) throw new Error('尚未登录');
      await notify().syncBadge(server);
    }, '角标已同步');
</script>

<div class="settings-panel">
  <h3>客户端能力</h3>

  {#if native}
    <p class="hint">
      你正在用客户端。相比网页版，这里多了<strong>系统级通知</strong>、<strong>托盘常驻</strong>、<strong>角标</strong>与<strong>本地文件目录</strong>。
    </p>

    <h4>通知与常驻</h4>
    <div class="row wrap">
      <button
        onclick={sendTest}
        disabled={busy}
        {@attach ccNode({
          id: 'client.test-notify',
          role: 'button',
          label: '发送测试通知',
          actions: ['press'],
          mutating: false
        })}
      >
        发送测试通知
      </button>
      <button
        onclick={syncBadge}
        disabled={busy}
        {@attach ccNode({
          id: 'client.sync-badge',
          role: 'button',
          label: '同步角标',
          actions: ['press'],
          mutating: false
        })}
      >
        同步未读角标
      </button>
    </div>

    <label class="grant">
      <input
        type="checkbox"
        checked={minimize}
        onchange={toggleMinimize}
        disabled={busy}
        {@attach ccNode({
          id: 'client.minimize-tray',
          role: 'checkbox',
          label: '关闭窗口时最小化到托盘',
          actions: ['press'],
          mutating: true
        })}
      />
      <span>
        <b>关闭窗口时最小化到托盘</b><br />
        <span class="hint">关掉窗口不退出，继续在后台收消息并弹通知。要真正退出请用托盘菜单。</span>
      </span>
    </label>

    <label class="grant">
      <input
        type="checkbox"
        checked={autostartOn}
        onchange={toggleAutostart}
        disabled={busy}
        {@attach ccNode({
          id: 'client.autostart',
          role: 'checkbox',
          label: '开机自动启动',
          actions: ['press'],
          mutating: true
        })}
      />
      <span>
        <b>开机自动启动</b><br />
        <span class="hint">登录后自动运行并驻留托盘，不错过消息。</span>
      </span>
    </label>

    <h4>本地数据目录</h4>
    <p class="hint">
      自己指定一个目录，聊天数据导出、插件缓存等就能落到本机磁盘。路径由你在系统对话框里选定，可随时撤销；读写只允许在该目录内。
    </p>

    <div class="row">
      <label class="field grow">
        用途标签
        <input
          bind:value={newLabel}
          placeholder="例如 data / export / cache"
          {@attach ccNode({
            id: 'client.dir-label',
            role: 'textbox',
            label: '用途标签',
            actions: ['set'],
            mutating: false,
            state: { value: newLabel },
            invoke: (action, params) => {
              if (action === 'set') newLabel = String(params?.value ?? '');
            }
          })}
        />
      </label>
      <button
        class="primary self-end"
        onclick={requestDir}
        disabled={busy}
        {@attach ccNode({
          id: 'client.request-dir',
          role: 'button',
          label: '选择目录',
          actions: ['press'],
          mutating: true,
          invoke: () => requestDir()
        })}
      >
        选择目录…
      </button>
    </div>

    <ul class="dir-list">
      {#each dirs as dir (dir.label)}
        <li class="dir">
          <div>
            <b>{dir.label}</b>
            <p class="hint mono">{dir.path}</p>
          </div>
          <div class="row">
            <button
              onclick={() => testWrite(dir.label)}
              disabled={busy}
              {@attach ccNode({
                id: `client.dir-test:${dir.label}`,
                role: 'button',
                label: `测试读写 ${dir.label}`,
                actions: ['press'],
                mutating: true
              })}
            >
              测试读写
            </button>
            <button
              class="danger"
              onclick={() => revokeDir(dir.label)}
              disabled={busy}
              {@attach ccNode({
                id: `client.dir-revoke:${dir.label}`,
                role: 'button',
                label: `撤销 ${dir.label}`,
                actions: ['press'],
                mutating: true
              })}
            >
              撤销
            </button>
          </div>
        </li>
      {:else}
        <li class="hint">还没有授权任何目录。</li>
      {/each}
    </ul>
  {:else}
    <p class="hint">你正在用网页版。以下能力需要下载客户端：</p>
    <table class="compare">
      <thead>
        <tr><th>能力</th><th>网页版</th><th>客户端</th></tr>
      </thead>
      <tbody>
        <tr><td>页面开着时通知</td><td>支持</td><td>支持</td></tr>
        <tr><td>关掉页面后推送</td><td>需 Web Push</td><td>托盘常驻，直接收</td></tr>
        <tr><td>系统级通知</td><td>浏览器代理</td><td>原生，可带操作</td></tr>
        <tr><td>Dock / 任务栏角标</td><td>只能改标题</td><td>真实角标</td></tr>
        <tr><td>开机自启</td><td>不支持</td><td>支持</td></tr>
        <tr><td>本地文件目录</td><td>不支持</td><td>自选路径读写</td></tr>
      </tbody>
    </table>
    <p class="hint">
      到「常规 → 关于与更新」下载对应平台的安装包。
    </p>
  {/if}

  {#if notice}<p class="notice">{notice}</p>{/if}
  {#if error}<p class="error">{error}</p>{/if}
</div>
