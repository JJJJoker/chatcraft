<!-- 设置 → 插件市场：官方/社区分级、分类与搜索、评分评论、上传。 -->
<script lang="ts">
  import { CAPABILITIES, isCapability, type CapabilityId } from '../../kernel/capabilities';
  import { kernel } from '../../kernel/instance';
  import {
    fetchIndex,
    fetchPackage,
    reportInstall,
    shotUrl,
    type MarketEntry,
    type MarketCategory
  } from '../../kernel/market';
  import { ui, toast } from '../../kernel/ui.svelte';
  import { ccNode } from '../automation';
  import Stars from '../market/Stars.svelte';
  import PluginDetail from '../market/PluginDetail.svelte';
  import UploadPlugin from '../market/UploadPlugin.svelte';

  const host = kernel.pluginHost;

  let entries = $state<MarketEntry[]>([]);
  let categories = $state<MarketCategory[]>([]);
  let loading = $state(false);
  let error = $state<string | null>(null);
  let busyId = $state<string | null>(null);
  let loaded = $state(false);

  // 筛选与排序
  let keyword = $state('');
  let source = $state<'all' | 'official' | 'community'>('all');
  let activeCategory = $state('all');
  let sort = $state<'popular' | 'rating' | 'newest' | 'name'>('popular');
  let detail = $state<MarketEntry | null>(null);
  let uploading = $state(false);

  const installedIds = $derived(host.list().map((plugin) => plugin.manifest.id));

  const filtered = $derived.by(() => {
    const q = keyword.trim().toLowerCase();
    let list = entries.filter((entry) => {
      if (source === 'official' && !entry.official) return false;
      if (source === 'community' && entry.official) return false;
      if (activeCategory !== 'all' && entry.category !== activeCategory) return false;
      if (!q) return true;
      // 名称、id、说明、标签、作者都参与匹配
      return [entry.name, entry.id, entry.description, entry.author, ...entry.tags]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
    const by: Record<typeof sort, (a: MarketEntry, b: MarketEntry) => number> = {
      popular: (a, b) => b.installs - a.installs || b.rating.count - a.rating.count,
      rating: (a, b) => b.rating.average - a.rating.average || b.rating.count - a.rating.count,
      newest: (a, b) => (b.updatedAt ?? b.createdAt ?? 0) - (a.updatedAt ?? a.createdAt ?? 0),
      name: (a, b) => a.name.localeCompare(b.name, 'zh-CN')
    };
    return [...list].sort(by[sort]);
  });

  const officialCount = $derived(entries.filter((e) => e.official).length);
  const communityCount = $derived(entries.filter((e) => !e.official).length);

  function categoryLabel(id: string): string {
    return categories.find((item) => item.id === id)?.label ?? id;
  }

  async function refresh() {
    loading = true;
    error = null;
    try {
      const index = await fetchIndex();
      entries = index.plugins;
      categories = index.categories ?? [];
      loaded = true;
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      loading = false;
    }
  }

  function installAndEnable(entry: MarketEntry) {
    busyId = entry.id;
    error = null;
    const run = async () => {
      const pkg = await fetchPackage(entry);
      host.install({
        manifest: pkg.manifest,
        workerCode: pkg.workerCode,
        uiCode: pkg.uiCode,
        source: 'market',
        digest: pkg.sha256
      });
      const permissions = (pkg.manifest.permissions ?? []).filter(isCapability) as CapabilityId[];
      host.grant(entry.id, permissions);
      host.enable(entry.id);
      await reportInstall(entry.id);
      toast(`已安装并启用「${entry.name}」`);
      await refresh();
    };
    void run()
      .catch((cause) => {
        error = cause instanceof Error ? cause.message : String(cause);
      })
      .finally(() => {
        busyId = null;
      });
  }

  function goPlugins() {
    ui.settingsTab = 'plugins';
  }

  $effect(() => {
    if (!loaded && !loading) void refresh();
  });
</script>

<div class="settings-panel">
  <div class="row spread">
    <h3>插件市场</h3>
    <div class="row">
      <button
        class="ghost"
        onclick={() => (uploading = true)}
        {@attach ccNode({
          id: 'market.upload-open',
          role: 'button',
          label: '上传插件',
          actions: ['press'],
          mutating: false,
          invoke: () => {
            uploading = true;
          }
        })}
      >上传插件</button>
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
      >{loading ? '加载中…' : '刷新'}</button>
      <button class="ghost" onclick={goPlugins}>我的插件</button>
    </div>
  </div>

  <p class="hint">
    下载后先核对 sha256 再安装。<strong>官方</strong>插件由项目维护；<strong>社区</strong>插件<strong>任何登录用户都能上传</strong>，卡片上标出作者名，未经审核——安装前请看清权限清单。
  </p>

  <!-- 搜索与筛选 -->
  <div class="market-controls">
    <input
      class="market-search"
      bind:value={keyword}
      placeholder="按名称、说明、标签或作者搜索"
      {@attach ccNode({
        id: 'market.search',
        role: 'textbox',
        label: '搜索插件',
        actions: ['set'],
        mutating: false,
        state: { value: keyword },
        invoke: (action, params) => {
          if (action === 'set') keyword = String(params?.value ?? '');
        }
      })}
    />
    <select
      bind:value={sort}
      {@attach ccNode({
        id: 'market.sort',
        role: 'combobox',
        label: '排序',
        actions: ['set'],
        mutating: false,
        state: { value: sort },
        invoke: (action, params) => {
          if (action === 'set') sort = String(params?.value ?? 'popular') as typeof sort;
        }
      })}
    >
      <option value="popular">最多安装</option>
      <option value="rating">评分最高</option>
      <option value="newest">最近更新</option>
      <option value="name">名称</option>
    </select>
  </div>

  <div class="chip-row">
    <button class="chip" class:on={source === 'all'} onclick={() => (source = 'all')}>全部 {entries.length}</button>
    <button
      class="chip"
      class:on={source === 'official'}
      onclick={() => (source = 'official')}
      {@attach ccNode({
        id: 'market.source:official',
        role: 'button',
        label: '只看官方',
        actions: ['press'],
        mutating: false,
        invoke: () => {
          source = 'official';
        }
      })}
    >官方 {officialCount}</button>
    <button
      class="chip"
      class:on={source === 'community'}
      onclick={() => (source = 'community')}
      {@attach ccNode({
        id: 'market.source:community',
        role: 'button',
        label: '只看社区',
        actions: ['press'],
        mutating: false,
        invoke: () => {
          source = 'community';
        }
      })}
    >社区 {communityCount}</button>
  </div>

  <div class="chip-row">
    <button class="chip small" class:on={activeCategory === 'all'} onclick={() => (activeCategory = 'all')}>全部分类</button>
    {#each categories as item (item.id)}
      <button
        class="chip small"
        class:on={activeCategory === item.id}
        onclick={() => (activeCategory = item.id)}
        {@attach ccNode({
          id: `market.category:${item.id}`,
          role: 'button',
          label: `分类 ${item.label}`,
          actions: ['press'],
          mutating: false,
          invoke: () => {
            activeCategory = item.id;
          }
        })}
      >{item.label}</button>
    {/each}
  </div>

  {#if error}<p class="error">{error}</p>{/if}

  <ul class="plugin-list market-list">
    {#each filtered as entry (entry.id)}
      {@const installed = installedIds.includes(entry.id)}
      <li class="plugin market-card">
        <div class="row spread">
          <div class="market-title">
            <strong>{entry.name}</strong>
            <span class="tag">{entry.version}</span>
            {#if entry.official}
              <span class="tag on">官方</span>
            {:else}
              <span class="tag warn">社区</span>
              <!-- 非官方一律标出作者：谁做的要一眼看到 -->
              <span class="tag author" title={`由 ${entry.author} 上传，未经官方审核`}>
                @{entry.author}
              </span>
            {/if}
            {#if installed}<span class="tag">已安装</span>{/if}
          </div>
          <div class="row">
            <button
              class="ghost"
              onclick={() => (detail = entry)}
              {@attach ccNode({
                id: `market.detail:${entry.id}`,
                role: 'button',
                label: `查看 ${entry.name} 详情`,
                actions: ['press'],
                mutating: false,
                invoke: () => {
                  detail = entry;
                }
              })}
            >详情</button>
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
            >{busyId === entry.id ? '处理中…' : installed ? '重新安装' : '安装'}</button>
          </div>
        </div>

        <div class="row wrap market-meta">
          <Stars value={entry.rating.average} count={entry.rating.count} size="small" />
          <span class="hint">{entry.installs} 次安装</span>
          <span class="hint">{entry.commentCount} 条评论</span>
          <span class="tag tiny">{categoryLabel(entry.category)}</span>
        </div>

        <p class="market-desc">{entry.description}</p>

        {#if entry.screenshots.length > 0}
          <div class="shot-strip compact">
            {#each entry.screenshots.slice(0, 3) as shot (shot)}
              <img src={shotUrl(shot)} alt="" loading="lazy" />
            {/each}
          </div>
        {/if}

        <div class="row wrap">
          <span class="hint mono tiny">{entry.id}</span>
          <span class="hint tiny">· {entry.author}</span>
          {#each entry.tags.slice(0, 4) as tag (tag)}
            <span class="tag tiny">{tag}</span>
          {/each}
        </div>
      </li>
    {:else}
      <li class="hint">
        {loading ? '正在读取市场…' : keyword || activeCategory !== 'all' || source !== 'all' ? '没有匹配的插件，换个条件试试。' : '市场里没有插件'}
      </li>
    {/each}
  </ul>
</div>

{#if detail}
  <PluginDetail
    entry={detail}
    onclose={() => (detail = null)}
    oninstalled={() => void refresh()}
  />
{/if}

{#if uploading}
  <UploadPlugin
    {categories}
    onclose={() => (uploading = false)}
    ondone={() => void refresh()}
  />
{/if}
