<script lang="ts">
  import { onDestroy } from 'svelte';
  import type { ExtPart } from '../kernel/cep';
  import { kernel } from '../kernel/instance';

  let {
    part,
    roomId,
    messageId,
    onlyEnvelope = false
  }: { part: ExtPart; roomId: string; messageId: string; onlyEnvelope?: boolean } = $props();

  // 渲染管线：语义（part）交给本地渲染器，渲染器只读不改。
  const output = $derived(kernel.renderers.render(part, { roomId, messageId, onlyEnvelope }));

  let busy = $state(false);
  let error = $state<string | null>(null);

  async function run(rendererId: string, action: string) {
    if (busy) return;
    busy = true;
    error = null;
    try {
      await kernel.renderers.invoke(rendererId, action, part, { roomId, messageId, onlyEnvelope });
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      busy = false;
    }
  }

  // 插件渲染器：sandboxed iframe，宿主把消息语义发过去，插件自己画。
  let frame: HTMLIFrameElement | undefined = $state();
  let frameHeight = $state(0);
  let release: (() => void) | null = null;

  function onFrameLoad() {
    const contentWindow = frame?.contentWindow;
    if (!contentWindow || output.kind !== 'frame') return;
    release?.();
    release = kernel.pluginHost.adoptFrame(output.pluginId, contentWindow, {
      kind: 'renderer',
      rendererId: output.rendererId,
      type: output.type,
      part: { type: part.type, schema: part.schema ?? null, payload: part.payload },
      roomId,
      messageId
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

{#if output.kind === 'json'}
  <!-- 没有对应插件时的兜底：技术细节默认收起，不干扰阅读 -->
  <details class="ext raw">
    <summary class="ext-type">{output.type}</summary>
    <pre>{JSON.stringify(output.payload, null, 2)}</pre>
  </details>
{:else if output.kind === 'hidden'}
  <!-- 纯数据消息：不在时间线占位 -->
{:else if output.kind === 'frame'}
  <div class="ext plain">
    <iframe
      class="module-iframe"
      bind:this={frame}
      srcdoc={output.srcdoc}
      title={output.rendererId}
      sandbox="allow-scripts"
      onload={onFrameLoad}
      style={`height:${frameHeight || 96}px`}
    ></iframe>
  </div>
{:else if output.kind === 'card'}
  <div class="ext card">
    <span class="ext-type">{output.type}</span>
    <p class="card-title">{output.title}</p>
    {#each output.lines as line}
      <p class="card-line">{line}</p>
    {/each}
    {#if output.actions.length > 0}
      <div class="card-actions">
        {#each output.actions as action (action.id)}
          <button
            onclick={() => run(output.rendererId, action.id)}
            disabled={busy}
            class={{ primary: action.id === 'accept' }}
          >
            {action.label}
          </button>
        {/each}
      </div>
    {/if}
    {#if error}
      <p class="error">{error}</p>
    {/if}
  </div>
{:else if output.kind === 'text'}
  <p class="text">{output.text}</p>
{:else}
  <div class="ext unsupported">此消息需要插件「{output.type}」查看</div>
{/if}
