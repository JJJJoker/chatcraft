<!-- 设置 → 高级：插件开发文档。只讲效果与接口，不讲底层实现。 -->
<script lang="ts">
  import { kernel } from '../../kernel/instance';
  import { ui } from '../../kernel/ui.svelte';
  import { ccNode } from '../automation';
  import { PLUGIN_DEV_DOC } from './docs';

  let copied = $state<string | null>(null);

  async function copy(code: string, key: string) {
    try {
      await navigator.clipboard.writeText(code);
      copied = key;
      setTimeout(() => (copied = null), 1500);
    } catch {
      copied = null;
    }
  }

  function goInstall() {
    ui.settingsTab = 'plugins';
  }

  /** 导出当前生效的模块与槽位，方便对着写插件。 */
  function inspect() {
    const tree = kernel.modules.tree().map((module) => ({
      id: module.id,
      slot: module.slot,
      order: module.order,
      title: module.title ?? null
    }));
    return JSON.stringify({ slots: kernel.modules.slots(), modules: tree }, null, 2);
  }

  let snapshot = $state<string | null>(null);
</script>

<div class="settings-panel docs">
  <div class="row spread">
    <h3>插件开发文档</h3>
    <div class="row">
      <button
        class="ghost"
        onclick={() => (snapshot = snapshot ? null : inspect())}
        {@attach ccNode({
          id: 'docs.inspect',
          role: 'button',
          label: '查看当前模块与槽位',
          actions: ['press'],
          mutating: false
        })}
      >
        {snapshot ? '隐藏结构' : '当前结构'}
      </button>
      <button
        onclick={goInstall}
        {@attach ccNode({
          id: 'docs.go-install',
          role: 'button',
          label: '去安装插件',
          actions: ['press'],
          mutating: false,
          invoke: () => goInstall()
        })}
      >
        去安装
      </button>
    </div>
  </div>

  {#if snapshot}
    <pre class="code-block">{snapshot}</pre>
  {/if}

  <nav class="doc-nav">
    {#each PLUGIN_DEV_DOC as section (section.id)}
      <a href="#doc-{section.id}">{section.title}</a>
    {/each}
  </nav>

  {#each PLUGIN_DEV_DOC as section (section.id)}
    <section class="doc-section" id="doc-{section.id}">
      <h4>{section.title}</h4>
      {#each section.blocks as block, index (index)}
        {#if block.kind === 'text'}
          <p>{block.text}</p>
        {:else if block.kind === 'list'}
          <ul>
            {#each block.items as item (item)}
              <li>{item}</li>
            {/each}
          </ul>
        {:else if block.kind === 'code'}
          <div class="code-wrap">
            <button class="ghost copy" onclick={() => copy(block.code, `${section.id}-${index}`)}>
              {copied === `${section.id}-${index}` ? '已复制' : '复制'}
            </button>
            <pre class="code-block">{block.code}</pre>
          </div>
        {:else if block.kind === 'table'}
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  {#each block.head as cell (cell)}
                    <th>{cell}</th>
                  {/each}
                </tr>
              </thead>
              <tbody>
                {#each block.rows as row, rowIndex (rowIndex)}
                  <tr>
                    {#each row as cell, cellIndex (cellIndex)}
                      <td>{cell}</td>
                    {/each}
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        {/if}
      {/each}
    </section>
  {/each}
</div>
