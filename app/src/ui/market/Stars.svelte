<!-- 五星评分：只读展示与可点选两种模式。 -->
<script lang="ts">
  let {
    value = 0,
    count = 0,
    size = 'normal',
    onpick = null,
    mine = 0,
    disabled = false
  }: {
    value?: number;
    count?: number;
    size?: 'small' | 'normal';
    onpick?: ((stars: number) => void) | null;
    mine?: number;
    disabled?: boolean;
  } = $props();

  let hover = $state(0);
  const shown = $derived(hover || mine || 0);
</script>

<span class="stars {size}" class:pickable={Boolean(onpick)}>
  {#each [1, 2, 3, 4, 5] as star (star)}
    {#if onpick}
      <button
        type="button"
        class="star-btn"
        class:on={star <= shown}
        {disabled}
        aria-label={`${star} 星`}
        onmouseenter={() => (hover = star)}
        onmouseleave={() => (hover = 0)}
        onclick={() => onpick?.(star)}
      >★</button>
    {:else}
      <span class="star" class:on={star <= Math.round(value)}>★</span>
    {/if}
  {/each}
  {#if !onpick}
    <span class="stars-num">{count ? value.toFixed(1) : '暂无'}</span>
    {#if count}<span class="stars-count">({count})</span>{/if}
  {/if}
</span>
