<!-- 头像：有图显示图，没图显示首字母。群头像用本地偏好。 -->
<script lang="ts">
  let {
    src = null,
    name = '',
    size = 32,
    square = false
  }: { src?: string | null; name?: string; size?: number; square?: boolean } = $props();

  const initial = $derived((name.trim()[0] ?? '?').toUpperCase());
  /** 名字决定底色，同一个人始终同色。 */
  const hue = $derived(
    [...name].reduce((sum, char) => sum + char.codePointAt(0)!, 0) % 360
  );
  const style = $derived(
    `width:${size}px;height:${size}px;font-size:${Math.round(size * 0.42)}px;` +
      (src ? '' : `background:hsl(${hue} 52% 46%);`) +
      (square ? 'border-radius:8px;' : 'border-radius:50%;')
  );
</script>

<span class="avatar" {style} aria-hidden="true">
  {#if src}
    <img {src} alt="" loading="lazy" />
  {:else}
    {initial}
  {/if}
</span>
