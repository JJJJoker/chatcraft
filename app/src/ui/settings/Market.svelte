<!-- 设置 → 插件市场：浏览官方插件、下载校验、安装并热加载。 -->
<script lang="ts">
  import { CAPABILITIES, isCapability, type CapabilityId } from '../../kernel/capabilities';
  import { kernel } from '../../kernel/instance';
  import { fetchIndex, fetchPackage, type MarketEntry } from '../../kernel/market';
  import { ui } from '../../kernel/ui.svelte';
  import { ccNode } from '../automation';

  const host = kernel.pluginHost;

  let entries = $state<MarketEntry[]>([]);
  let loading = $state(false);
  let error = $state<string | null>(null);
  let notice = $state<string | null>(null);
  let busyId = $state<string | null>(null);
  let loaded = $state(false);

  const installedIds = $derived(host.list().map((plugin) => plugin.manifest.id));

  async function guard(action: () => Promise<unknown>) {
    error = null;
    try {
      await action();
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    }
  }

  async function refresh() {
    loading = true;
    await guard(async () => {
      const index = await fetchIndex();
      entries = index.plugins;
      loaded = true;
    });
    loading = false;
  }

  /** 下载 → 校验 → 安装 → 授权 → 启用（一步到位，但每步都可失败）。 */
  function installAndEnable(entry: MarketEntry) {
    busyId = entry.id;
    notice = null;
    return guard(async () => {
      const pkg = await fetchPackage(entry);
      host.install({
        manifest: pkg.manifest,
        workerCode: pkg.workerCode,
        uiCode: pkg.uiCode,
        source: 'market'
      });
      const permissions = (pkg.manifest.permissions ?? []).filter(isCapability) as CapabilityId[];
      host.grant(entry.id, permissions);
      host.enable(entry.id);
      notice = `已安装并启用「${entry.name}」，去「插件」tab 可以关闭或改授权`;
    }).finally(() => {
      busyId = null;
    });
  }

  function goPlugins() {
    ui.settingsTab = 'plugins';
  }

  // 首次进入自动拉一次
  $effect(() => {
    if (!loaded && !loading) void refresh();
  });
</script>

<div class="settings-panel">
  <div class="row spread">
    <h3>官方插件市场</h3>
    <div class="row">
      <button
        class="ghost"
        onclick={refresh}
        disabled={loading}
        {@attach ccNode({
          id: 'market.refresh',
          role: 'button',
          label: '刷新市场',
          actions: ['press'],
          mutating: false,
          invoke: () => refresh()
        })}
      >
        {loading ? '加载中…' : '刷新'}
      </button>
      <button class="ghost" onclick={goPlugins}>我的插件</button>
    </div>
  </div>

  <p class="hint">
    下载后会先核对 sha256，再安装。启用前需要的权限会一并授予，你可以随时在「插件」tab 里改授权或关闭。
  </p>

  {#if notice}<p class="notice">{notice}</p>{/if}
  {#if error}<p class="error">{error}</p>{/if}

  <ul class="plugin-list">
    {#each entries as entry (entry.id)}
      {@const installed = installedIds.includes(entry.id)}
      <li class="plugin">
        <div class="row spread">
          <div>
            <strong>{entry.name}</strong>
            <span class="tag">{entry.version}</span>
            {#if entry.official}<span class="tag on">官方</span>{/if}
            {#if installed}<span class="tag">已安装</span>{/if}
          </div>
          <button
            class="primary"
            onclick={() => installAndEnable(entry)}
            disabled={busyId === entry.id}
            {@attach ccNode({
              id: `market.install:${entry.id}`,
              role: 'button',
              label: `${installed ? '重新安装' : '下载安装'} ${entry.name}`,
              actions: ['press'],
              mutating: true,
              invoke: () => installAndEnable(entry)
            })}
          >
            {busyId === entry.id ? '处理中…' : installed ? '重新安装' : '下载安装'}
          </button>
        </div>
        <p class="hint mono">{entry.id} · {entry.author}</p>
        <p>{entry.description}</p>
        <div class="row wrap">
          {#each entry.permissions as permission (permission)}
            <span class="tag">{isCapability(permission) ? CAPABILITIES[permission].label : permission}</span>
          {/each}
        </div>
      </li>
    {:else}
      <li class="hint">{loading ? '正在读取市场…' : '市场里没有插件'}</li>
    {/each}
  </ul>
</div>
