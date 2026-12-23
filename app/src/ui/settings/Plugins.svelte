<!--
  设置 → 插件：本账号的插件列表。
  每行显示状态、来源、授权进度，以及当前可做的操作（启用 / 关闭 / 重新加载 / 授权 / 卸载）。
-->
<script lang="ts">
  import { CAPABILITIES, type CapabilityId } from '../../kernel/capabilities';
  import { kernel } from '../../kernel/instance';
  import { packageDigest } from '../../kernel/market';
  import {
    EXAMPLE_PLUGIN,
    PLUGIN_STATUS_LABEL,
    pluginError,
    pluginStatus,
    type InstalledPlugin
  } from '../../kernel/plugin-host.svelte';
  import { ui } from '../../kernel/ui.svelte';
  import { ccNode } from '../automation';
  import ModuleSlot from '../ModuleSlot.svelte';

  const host = kernel.pluginHost;
  const plugins = $derived(host.list());

  let showInstall = $state(false);
  let manifestText = $state('');
  let workerText = $state('');
  let uiText = $state('');
  let error = $state<string | null>(null);
  let notice = $state<string | null>(null);
  let expanded = $state<string | null>(null);
  let filter = $state<'all' | 'running' | 'disabled'>('all');
  let confirmRemove = $state<string | null>(null);

  const counts = $derived({
    all: plugins.length,
    running: plugins.filter((p) => host.isRunning(p.manifest.id)).length,
    disabled: plugins.filter((p) => !host.isRunning(p.manifest.id)).length
  });

  const visible = $derived(
    plugins.filter((plugin) => {
      if (filter === 'all') return true;
      const running = host.isRunning(plugin.manifest.id);
      return filter === 'running' ? running : !running;
    })
  );

  function fillExample() {
    manifestText = JSON.stringify(EXAMPLE_PLUGIN.manifest, null, 2);
    workerText = EXAMPLE_PLUGIN.workerCode;
    uiText = EXAMPLE_PLUGIN.uiCode;
    error = null;
  }

  async function install() {
    error = null;
    notice = null;
    try {
      const manifest = JSON.parse(manifestText);
      // 本地粘贴也要算指纹：改了代码就该重新确认授权。
      const digest = await packageDigest({ manifest, workerCode: workerText, uiCode: uiText });
      const plugin = host.install({ manifest, workerCode: workerText, uiCode: uiText, source: 'local', digest });
      notice = plugin.pendingReview
        ? `「${plugin.manifest.name}」的代码变了，请重新确认授权后再启用`
        : `已安装「${plugin.manifest.name}」，授权后即可启用`;
      showInstall = false;
      expanded = plugin.manifest.id;
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    }
  }

  function run(action: () => unknown, ok?: string) {
    error = null;
    notice = null;
    try {
      action();
      if (ok) notice = ok;
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    }
  }

  function toggleGrant(plugin: InstalledPlugin, capability: CapabilityId) {
    const next = plugin.granted.includes(capability)
      ? plugin.granted.filter((item) => item !== capability)
      : [...plugin.granted, capability];
    host.grant(plugin.manifest.id, next);
    if (plugin.enabled) host.reload(plugin.manifest.id);
  }

  function grantAll(plugin: InstalledPlugin) {
    host.grant(plugin.manifest.id, [...plugin.manifest.permissions]);
    if (plugin.enabled) host.reload(plugin.manifest.id);
  }

  async function readFile(event: Event, target: 'manifest' | 'worker' | 'ui') {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    const text = await file.text();
    if (target === 'manifest') manifestText = text;
    else if (target === 'worker') workerText = text;
    else uiText = text;
    input.value = '';
  }

  function fmtTime(value?: number): string {
    if (!value) return '-';
    return new Date(value).toLocaleString('zh-CN', { hour12: false });
  }

  const riskLabel = { low: '低', medium: '中', high: '高' } as const;
</script>

<div class="settings-panel">
  <div class="row spread">
    <h3>我的插件（{counts.all}）</h3>
    <div class="row">
      <button class="ghost" onclick={() => (ui.settingsTab = 'market')}>去市场</button>
      <button
        onclick={() => {
          showInstall = !showInstall;
          error = null;
        }}
        {@attach ccNode({
          id: 'plugins.install-toggle',
          role: 'button',
          label: '安装插件',
          actions: ['press'],
          mutating: false,
          invoke: () => {
            showInstall = !showInstall;
          }
        })}
      >
        {showInstall ? '收起' : '粘贴代码安装'}
      </button>
    </div>
  </div>

  <p class="hint">
    这是当前账号安装的插件。安装记录、授权与设置<strong>随账号同步</strong>，换设备登录同一账号会自动恢复。
  </p>

  <div class="row wrap filters">
    <button class={{ chip: true, on: filter === 'all' }} onclick={() => (filter = 'all')}>
      全部 {counts.all}
    </button>
    <button class={{ chip: true, on: filter === 'running' }} onclick={() => (filter = 'running')}>
      运行中 {counts.running}
    </button>
    <button class={{ chip: true, on: filter === 'disabled' }} onclick={() => (filter = 'disabled')}>
      未运行 {counts.disabled}
    </button>
  </div>

  {#if notice}<p class="notice">{notice}</p>{/if}
  {#if error}<p class="error">{error}</p>{/if}

  {#if showInstall}
    <div class="install-box">
      <div class="row spread">
        <strong>粘贴插件代码</strong>
        <button class="ghost" onclick={fillExample}>填入示例</button>
      </div>

      <label class="field">
        manifest（JSON）
        <textarea
          bind:value={manifestText}
          rows="7"
          spellcheck="false"
          {@attach ccNode({
            id: 'plugins.manifest',
            role: 'textbox',
            label: 'manifest',
            actions: [],
            mutating: false
          })}
        ></textarea>
      </label>
      <label class="file-pick">
        从文件读入
        <input type="file" accept=".json,application/json" onchange={(e) => readFile(e, 'manifest')} />
      </label>

      <label class="field">
        worker（逻辑，可选）
        <textarea bind:value={workerText} rows="6" spellcheck="false"></textarea>
      </label>
      <label class="file-pick">
        从文件读入
        <input type="file" accept=".js,.mjs,text/javascript" onchange={(e) => readFile(e, 'worker')} />
      </label>

      <label class="field">
        ui（界面，可选）
        <textarea bind:value={uiText} rows="8" spellcheck="false"></textarea>
      </label>
      <label class="file-pick">
        从文件读入
        <input type="file" accept=".html,.htm,text/html" onchange={(e) => readFile(e, 'ui')} />
      </label>

      <button
        class="primary"
        onclick={install}
        disabled={!manifestText.trim()}
        {@attach ccNode({
          id: 'plugins.install',
          role: 'button',
          label: '安装',
          actions: ['press'],
          mutating: true,
          invoke: () => install()
        })}
      >
        安装
      </button>
      <p class="hint">开发接口见「高级」tab。</p>
    </div>
  {/if}

  <ul class="plugin-list">
    {#each visible as plugin (plugin.manifest.id)}
      {@const id = plugin.manifest.id}
      {@const running = host.isRunning(id)}
      {@const status = pluginStatus(plugin, running)}
      {@const grantedCount = plugin.granted.length}
      {@const needCount = plugin.manifest.permissions.length}
      <li class={{ plugin: true, [status]: true }}>
        <div class="row spread">
          <div class="plugin-title">
            <strong>{plugin.manifest.name}</strong>
            <span class="tag">{plugin.manifest.version}</span>
            <span class={{ 'status-badge': true, [status]: true }}>
              {PLUGIN_STATUS_LABEL[status]}
            </span>
            <span class="tag">{plugin.source === 'market' ? '市场' : '本地'}</span>
            {#if plugin.pendingReview}
              <span class="tag warn" title="代码变了，旧授权已撤销">待重新授权</span>
            {/if}
          </div>
          <button
            class="ghost"
            onclick={() => (expanded = expanded === id ? null : id)}
            {@attach ccNode({
              id: `plugins.detail:${id}`,
              role: 'button',
              label: `${plugin.manifest.name} 详情`,
              actions: ['press'],
              mutating: false
            })}
          >
            {expanded === id ? '收起' : '详情'}
          </button>
        </div>

        <p class="hint mono">{id}</p>
        {#if plugin.manifest.description}
          <p class="hint">{plugin.manifest.description}</p>
        {/if}

        <dl class="plugin-meta">
          <dt>授权</dt>
          <dd>{grantedCount} / {needCount} 项{needCount > grantedCount ? '（未全部授予）' : ''}</dd>
          <dt>安装于</dt>
          <dd>{fmtTime(plugin.installedAt)}</dd>
          {#if plugin.updatedAt && plugin.updatedAt !== plugin.installedAt}
            <dt>更新于</dt>
            <dd>{fmtTime(plugin.updatedAt)}</dd>
          {/if}
        </dl>

        {#if status === 'error'}
          <p class="error">运行出错：{pluginError(id)}</p>
        {/if}

        {#if plugin.pendingReview}
          <div class="notice-box compact">
            <b>代码已变更，需要重新确认</b>
            这个插件的代码和上次授权时不一样了。旧授权已撤销、插件已停止运行。
            请在下方逐项核对它申请的能力，确认后再启用。
          </div>
        {/if}
        {#if status === 'unauthorized'}
          <p class="hint">还没授权，点「授权」勾选能力后才能启用。</p>
        {/if}

        <div class="row wrap">
          {#if running}
            <button
              onclick={() => run(() => host.disable(id), '已关闭，界面已还原')}
              {@attach ccNode({
                id: `plugins.disable:${id}`,
                role: 'button',
                label: `关闭 ${plugin.manifest.name}`,
                actions: ['press'],
                mutating: true
              })}
            >
              关闭
            </button>
            <button
              onclick={() => run(() => host.reload(id), '已重新加载')}
              {@attach ccNode({
                id: `plugins.reload:${id}`,
                role: 'button',
                label: `重新加载 ${plugin.manifest.name}`,
                actions: ['press'],
                mutating: true
              })}
            >
              重新加载
            </button>
          {:else}
            <button
              class="primary"
              onclick={() => run(() => host.enable(id), '已启用')}
              disabled={status === 'unauthorized'}
              {@attach ccNode({
                id: `plugins.enable:${id}`,
                role: 'button',
                label: `启用 ${plugin.manifest.name}`,
                actions: ['press'],
                mutating: true
              })}
            >
              启用
            </button>
          {/if}

          <button
            onclick={() => (expanded = id)}
            {@attach ccNode({
              id: `plugins.grant:${id}`,
              role: 'button',
              label: `授权 ${plugin.manifest.name}`,
              actions: ['press'],
              mutating: false
            })}
          >
            授权
          </button>

          {#if status === 'error'}
            <button class="ghost" onclick={() => run(() => host.clearError(id))}>清除错误</button>
          {/if}

          {#if confirmRemove === id}
            <span class="hint">确认卸载？</span>
            <button
              class="danger"
              onclick={() => {
                confirmRemove = null;
                run(() => host.uninstall(id), '已卸载');
              }}
              {@attach ccNode({
                id: `plugins.uninstall-confirm:${id}`,
                role: 'button',
                label: `确认卸载 ${plugin.manifest.name}`,
                actions: ['press'],
                mutating: true
              })}
            >
              确认卸载
            </button>
            <button class="ghost" onclick={() => (confirmRemove = null)}>取消</button>
          {:else}
            <button
              class="danger"
              onclick={() => (confirmRemove = id)}
              {@attach ccNode({
                id: `plugins.uninstall:${id}`,
                role: 'button',
                label: `卸载 ${plugin.manifest.name}`,
                actions: ['press'],
                mutating: true
              })}
            >
              卸载
            </button>
          {/if}
        </div>

        {#if expanded === id}
          <!-- 插件自己的设置放在最前：这是用户点进来最想改的东西 -->
          {#if running}
            <div class="plugin-settings">
              <div class="row spread">
                <strong>插件设置</strong>
                <span class="hint">由插件自己提供</span>
              </div>
              <ModuleSlot name={`plugin.settings.${id}`} />
            </div>
          {:else}
            <p class="hint">启用后这里会显示该插件自己的设置项。</p>
          {/if}

          <div class="grants">
            <div class="row spread">
              <strong>授权范围</strong>
              <button class="ghost" onclick={() => grantAll(plugin)}>全部授予</button>
            </div>
            {#each plugin.manifest.permissions as capability (capability)}
              <label class="grant">
                <input
                  type="checkbox"
                  checked={plugin.granted.includes(capability)}
                  onchange={() => toggleGrant(plugin, capability)}
                />
                <span>
                  <b>{CAPABILITIES[capability].label}</b>
                  <span class={{ risk: true, [CAPABILITIES[capability].risk]: true }}>
                    {riskLabel[CAPABILITIES[capability].risk]}风险
                  </span>
                  <br />
                  <span class="hint">{CAPABILITIES[capability].description}</span>
                </span>
              </label>
            {:else}
              <p class="hint">这个插件没有申请任何能力。</p>
            {/each}
            <p class="hint">改动授权会立即重建沙箱，新范围马上生效。</p>
          </div>
        {/if}
      </li>
    {:else}
      <li class="hint">
        {#if counts.all === 0}
          还没有插件。去「插件市场」下载，或点「粘贴代码安装」自己写一个。
        {:else}
          这个筛选下没有插件。
        {/if}
      </li>
    {/each}
  </ul>
</div>
