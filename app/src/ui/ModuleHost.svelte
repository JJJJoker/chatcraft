<!--
  模块宿主：把一个模块渲染出来，并处理它的装饰（class、局部 token、作用域 CSS）。
  渲染错误用 svelte:boundary 隔离：一个模块出错只影响它自己。
  插件模块是 sandboxed iframe，宿主在它就绪后把上下文交给插件宿主登记。
-->
<script lang="ts">
  import { onDestroy } from 'svelte';
  import type { ResolvedModule } from '../kernel/modules.svelte';
  import { kernel } from '../kernel/instance';

  let { module }: { module: ResolvedModule } = $props();

  const tokenStyle = $derived(
    [
      ...Object.entries(module.tokens).map(([name, value]) => `${name}:${value}`),
      module.style
    ]
      .filter(Boolean)
      .join(';')
  );
  /**
   * 只有真正需要盒子的布局项才让模块脱离 display:contents。
   * 只改顺序（order）时保持 contents，否则侧边栏这类 flex 容器会被打散。
   */
  const needsBox = $derived(
    /(^|;)\s*(width|min-width|max-width|height|min-height|max-height|padding|margin|flex-basis)\s*:/.test(
      module.style
    )
  );
  /**
   * 成盒的模块如果处在弹性槽位里，要继承该槽位的伸缩行为，
   * 否则它会按内容高度收缩，把后面的兄弟节点挤上来。
   *
   * 侧边栏与主区是纵向 flex：成盒后要自己成为纵向 flex 容器，
   * 里面的头部 / tab 区才能继续按原来的方式分配高度。
   */
  const flexSlot = $derived(
    ['sidebar', 'sidebar.tabs', 'room.body', 'settings'].includes(module.slot) ||
    module.slot.startsWith('settings.')
  );
  const boxStyle = $derived(
    needsBox && flexSlot
      ? `${tokenStyle};flex:1 1 auto;min-height:0;min-width:0;display:flex;flex-direction:column;overflow:hidden`
      : tokenStyle
  );
  const Component = $derived(module.render.kind === 'component' ? module.render.component : null);
  const props = $derived(module.render.kind === 'component' ? (module.render.props ?? {}) : {});

  // html 模块渲染进 shadow DOM，与宿主样式隔离。
  let htmlHost: HTMLDivElement | undefined = $state();
  const html = $derived(module.render.kind === 'html' ? module.render.html : '');

  $effect(() => {
    if (!htmlHost || !html) return;
    const root = htmlHost.shadowRoot ?? htmlHost.attachShadow({ mode: 'open' });
    root.innerHTML = html;
  });

  function reportError(error: unknown) {
    console.error(`[modules] "${module.id}" failed to render`, error);
    kernel.events.emit('module.error', { id: module.id, error });
  }

  // 模块的 automation 节点由注册表维护（隐藏的模块也要能 show 回来）；
  // 这里只把 id 写到 DOM 上，方便外部脚本定位。
  let host: HTMLDivElement | undefined = $state();
  $effect(() => {
    if (host) host.dataset.ccId = `module:${module.id}`;
  });

  // 插件 iframe：就绪后登记到插件宿主，并把上下文发过去。
  const frameRender = $derived(module.render.kind === 'iframe' ? module.render : null);
  let frame: HTMLIFrameElement | undefined = $state();
  let frameHeight = $state(0);
  let release: (() => void) | null = null;

  function onFrameLoad() {
    const contentWindow = frame?.contentWindow;
    const pluginId = frameRender?.pluginId;
    if (!contentWindow || !pluginId) return;
    release?.();
    release = kernel.pluginHost.adoptFrame(pluginId, contentWindow, {
      moduleId: module.id,
      slot: module.slot
    });
  }

  $effect(() =>
    kernel.events.on('plugin.frame-resize', (event) => {
      const payload = event.payload as { frame: MessageEventSource; height: number };
      if (frame?.contentWindow && payload.frame === frame.contentWindow && payload.height > 0) {
        frameHeight = payload.height;
      }
    })
  );

  onDestroy(() => release?.());
</script>

<div
  class={`module ${needsBox ? 'sized' : ''} ${module.className}`}
  data-module={module.id}
  style={boxStyle}
  bind:this={host}
>
  <svelte:boundary onerror={reportError}>
    {#if Component}
      <Component {...props} />
    {:else if module.render.kind === 'iframe'}
      <iframe
        class="module-iframe"
        bind:this={frame}
        src={module.render.url}
        srcdoc={module.render.srcdoc}
        title={module.render.title ?? module.title ?? module.id}
        sandbox="allow-scripts"
        onload={onFrameLoad}
        style={`height:${frameHeight || module.render.height || 240}px`}
      ></iframe>
    {:else if module.render.kind === 'html'}
      <div class="module-html" bind:this={htmlHost}></div>
    {/if}

    {#snippet failed()}
      <div class="module-error">模块「{module.id}」渲染失败</div>
    {/snippet}
  </svelte:boundary>
</div>
