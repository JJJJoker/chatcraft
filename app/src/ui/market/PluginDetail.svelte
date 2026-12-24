<!-- 插件详情：截图、评分分布、评论、安装。 -->
<script lang="ts">
  import { CAPABILITIES, isCapability, type CapabilityId } from '../../kernel/capabilities';
  import { kernel } from '../../kernel/instance';
  import {
    fetchDetail,
    fetchPackage,
    ratePlugin,
    commentPlugin,
    deleteComment,
    reportInstall,
    withdrawPlugin,
    shotUrl,
    type MarketDetail,
    type MarketEntry
  } from '../../kernel/market';
  import { toast } from '../../kernel/ui.svelte';
  import { currentServer } from '../../session.svelte';
  import { ccNode } from '../automation';
  import Stars from './Stars.svelte';

  let { entry, onclose, oninstalled }: {
    entry: MarketEntry;
    onclose: () => void;
    oninstalled?: () => void;
  } = $props();

  const host = kernel.pluginHost;
  let detail = $state<MarketDetail | null>(null);
  let loading = $state(true);
  let error = $state<string | null>(null);
  let busy = $state(false);
  let draft = $state('');
  let myStars = $state(0);
  let lightbox = $state<string | null>(null);

  const installed = $derived(host.list().some((p) => p.manifest.id === entry.id));
  const viewerId = $derived(currentServer()?.viewerId ?? '');
  const mine = $derived(detail?.publisherId != null && detail.publisherId === viewerId);
  const totalRatings = $derived(detail?.rating.count ?? 0);

  $effect(() => {
    void load();
  });

  async function load() {
    loading = true;
    error = null;
    try {
      detail = await fetchDetail(entry.id);
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      loading = false;
    }
  }

  async function install() {
    if (busy) return;
    busy = true;
    error = null;
    try {
      const pkg = await fetchPackage(entry);
      host.install({
        manifest: pkg.manifest,
        workerCode: pkg.workerCode,
        uiCode: pkg.uiCode,
        source: 'market',
        digest: pkg.sha256
      });
      // 市场安装即授予申请的权限（用户可在「插件」tab 改）。
      const permissions = (pkg.manifest.permissions ?? []).filter(isCapability) as CapabilityId[];
      host.grant(entry.id, permissions);
      host.enable(entry.id);
      await reportInstall(entry.id);
      toast(`已安装并启用「${entry.name}」`);
      oninstalled?.();
      await load();
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      busy = false;
    }
  }

  async function pick(stars: number) {
    if (busy) return;
    busy = true;
    error = null;
    try {
      const result = await ratePlugin(entry.id, stars);
      myStars = result.mine;
      if (detail) detail = { ...detail, rating: result.rating };
      toast(`已评 ${stars} 星`);
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      busy = false;
    }
  }

  async function send() {
    const text = draft.trim();
    if (!text || busy) return;
    busy = true;
    error = null;
    try {
      const { comment } = await commentPlugin(entry.id, text);
      draft = '';
      if (detail) {
        detail = {
          ...detail,
          comments: [comment, ...detail.comments],
          commentCount: detail.commentCount + 1
        };
      }
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      busy = false;
    }
  }

  async function remove(commentId: string) {
    if (busy) return;
    busy = true;
    try {
      await deleteComment(entry.id, commentId);
      if (detail) {
        detail = {
          ...detail,
          comments: detail.comments.filter((c) => c.id !== commentId),
          commentCount: Math.max(0, detail.commentCount - 1)
        };
      }
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      busy = false;
    }
  }

  async function withdraw() {
    if (busy) return;
    busy = true;
    try {
      await withdrawPlugin(entry.id);
      toast('已下架');
      oninstalled?.();
      onclose();
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      busy = false;
    }
  }

  function fmtDate(at?: number): string {
    if (!at) return '';
    return new Date(at).toLocaleDateString('zh-CN');
  }
</script>

<div class="dialog-backdrop" role="presentation" onclick={onclose} onkeydown={(e) => e.key === 'Escape' && onclose()}>
  <div
    class="dialog wide market-detail"
    role="dialog"
    aria-label={entry.name}
    tabindex="-1"
    onclick={(e) => e.stopPropagation()}
    onkeydown={() => {}}
  >
    <div class="row spread">
      <div>
        <h3>{entry.name}</h3>
        <p class="hint mono">{entry.id}</p>
      </div>
      <button class="ghost" onclick={onclose}>关闭</button>
    </div>

    <div class="row wrap meta-row">
      <span class="tag">{entry.version}</span>
      {#if entry.official}
        <span class="tag on">官方</span>
      {:else}
        <span class="tag warn">社区</span>
      {/if}
      {#if !entry.official}
        <span class="tag author" title={`由 ${entry.author} 上传，未经官方审核`}>@{entry.author}</span>
      {/if}
      {#if installed}<span class="tag">已安装</span>{/if}
      <Stars value={detail?.rating.average ?? entry.rating.average} count={detail?.rating.count ?? entry.rating.count} />
      <span class="hint">{detail?.installs ?? entry.installs} 次安装</span>
      {#if entry.updatedAt}<span class="hint">更新于 {fmtDate(entry.updatedAt)}</span>{/if}
    </div>

    <p>{entry.description}</p>

    {#if !entry.official}
      <p class="notice-box compact">
        社区插件未经官方审核。安装前请看清它申请的权限，代码会在沙箱里运行但仍应谨慎。
      </p>
    {/if}

    {#if loading}
      <p class="hint">加载详情…</p>
    {:else if detail}
      {#if detail.screenshots.length > 0}
        <div class="shot-strip">
          {#each detail.screenshots as shot (shot)}
            <button class="shot-thumb" onclick={() => (lightbox = shotUrl(shot))}>
              <img src={shotUrl(shot)} alt={`${entry.name} 截图`} loading="lazy" />
            </button>
          {/each}
        </div>
      {/if}

      {#if detail.readme}
        <details class="readme">
          <summary>详细说明</summary>
          <pre>{detail.readme}</pre>
        </details>
      {/if}

      <div class="field">
        <span>申请的权限</span>
        <div class="row wrap">
          {#each entry.permissions as permission (permission)}
            <span class="tag" title={isCapability(permission) ? CAPABILITIES[permission].description : ''}>
              {isCapability(permission) ? CAPABILITIES[permission].label : permission}
            </span>
          {:else}
            <span class="hint">不申请任何权限</span>
          {/each}
        </div>
      </div>

      <hr class="section-rule" />

      <div class="row spread">
        <h4>评分</h4>
        <Stars value={detail.rating.average} count={detail.rating.count} />
      </div>
      {#if totalRatings > 0}
        <div class="rating-bars">
          {#each [5, 4, 3, 2, 1] as star (star)}
            {@const n = detail.rating.distribution[star - 1]}
            <div class="rating-bar">
              <span class="rating-label">{star}★</span>
              <span class="rating-track">
                <span class="rating-fill" style={`width:${totalRatings ? (n / totalRatings) * 100 : 0}%`}></span>
              </span>
              <span class="rating-n">{n}</span>
            </div>
          {/each}
        </div>
      {/if}
      <div class="row">
        <span class="hint">你的评分</span>
        <Stars onpick={pick} mine={myStars} disabled={busy} />
      </div>

      <hr class="section-rule" />

      <h4>评论（{detail.comments.length}）</h4>
      <div class="comment-form">
        <textarea
          bind:value={draft}
          rows="2"
          maxlength="500"
          placeholder="说说使用体验，最多 500 字"
          {@attach ccNode({
            id: 'market.comment-draft',
            role: 'textbox',
            label: '评论内容',
            actions: ['set'],
            mutating: false,
            state: { value: draft },
            invoke: (action, params) => {
              if (action === 'set') draft = String(params?.value ?? '');
            }
          })}
        ></textarea>
        <button
          class="primary"
          onclick={send}
          disabled={busy || draft.trim().length < 2}
          {@attach ccNode({
            id: 'market.comment-send',
            role: 'button',
            label: '发表评论',
            actions: ['press'],
            mutating: true,
            invoke: () => send()
          })}
        >发表</button>
      </div>

      <ul class="comments">
        {#each detail.comments as comment (comment.id)}
          <li class="comment">
            <div class="row spread">
              <b>{comment.author}</b>
              <span class="hint">{fmtDate(comment.at)}</span>
            </div>
            <p>{comment.text}</p>
            {#if comment.userId === viewerId}
              <button class="ghost tiny" onclick={() => remove(comment.id)} disabled={busy}>删除</button>
            {/if}
          </li>
        {:else}
          <li class="hint">还没有评论。</li>
        {/each}
      </ul>
    {/if}

    {#if error}<p class="error">{error}</p>{/if}

    <div class="row spread footer-row">
      <div class="row">
        {#if mine}
          <button class="danger" onclick={withdraw} disabled={busy}>下架</button>
        {/if}
      </div>
      <button
        class="primary"
        onclick={install}
        disabled={busy}
        {@attach ccNode({
          id: `market.detail-install:${entry.id}`,
          role: 'button',
          label: installed ? '重新安装' : '下载安装',
          actions: ['press'],
          mutating: true,
          invoke: () => install()
        })}
      >
        {busy ? '处理中…' : installed ? '重新安装' : '下载安装'}
      </button>
    </div>
  </div>
</div>

{#if lightbox}
  <div class="lightbox" role="presentation" onclick={() => (lightbox = null)} onkeydown={() => {}}>
    <img src={lightbox} alt="截图放大" />
  </div>
{/if}
