<!-- 上传社区插件：名称、说明、版本、分类、标签、代码、截图。 -->
<script lang="ts">
  import { CAPABILITIES, type CapabilityId } from '../../kernel/capabilities';
  import { uploadPlugin, checkPluginId, type IdCheck, type MarketCategory } from '../../kernel/market';
  import { toast } from '../../kernel/ui.svelte';
  import { ccNode } from '../automation';

  let { categories, onclose, ondone }: {
    categories: MarketCategory[];
    onclose: () => void;
    ondone: () => void;
  } = $props();

  let id = $state('');
  let name = $state('');
  let version = $state('1.0.0');
  let description = $state('');
  let category = $state('tool');
  let tagsText = $state('');
  let readme = $state('');
  let workerCode = $state('');
  let uiCode = $state('');
  let permissions = $state<CapabilityId[]>([]);
  let shots = $state<string[]>([]);
  let busy = $state(false);
  let error = $state<string | null>(null);
  let fileInput: HTMLInputElement | undefined = $state();
  let idCheck = $state<IdCheck | null>(null);
  let checking = $state(false);

  // id 一变就预检，别让人填完整张表才被拒。防抖 400ms。
  $effect(() => {
    const value = id.trim();
    if (!value) {
      idCheck = null;
      return;
    }
    checking = true;
    const timer = setTimeout(async () => {
      const result = await checkPluginId(value);
      // 期间用户又改了就不再覆盖
      if (id.trim() === value) {
        idCheck = result;
        checking = false;
      }
    }, 400);
    return () => {
      clearTimeout(timer);
      checking = false;
    };
  });

  const caps = Object.entries(CAPABILITIES) as [CapabilityId, (typeof CAPABILITIES)[CapabilityId]][];

  function togglePerm(cap: CapabilityId) {
    permissions = permissions.includes(cap)
      ? permissions.filter((item) => item !== cap)
      : [...permissions, cap];
  }

  /** 读文件为 data URL，并压到合适尺寸以免超过上限。 */
  async function addShots(files: FileList | null) {
    if (!files) return;
    error = null;
    for (const file of [...files].slice(0, 4 - shots.length)) {
      if (!file.type.startsWith('image/')) {
        error = '只能上传图片';
        continue;
      }
      try {
        const dataUrl = await shrink(file);
        shots = [...shots, dataUrl];
      } catch {
        error = '图片读取失败';
      }
    }
  }

  /** 缩到最长边 1280、JPEG 质量 0.82，控制在 900 KB 内。 */
  function shrink(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('read'));
      reader.onload = () => {
        const image = new Image();
        image.onerror = () => reject(new Error('decode'));
        image.onload = () => {
          const scale = Math.min(1, 1280 / Math.max(image.width, image.height));
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(image.width * scale);
          canvas.height = Math.round(image.height * scale);
          const ctx = canvas.getContext('2d');
          if (!ctx) return reject(new Error('canvas'));
          ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/jpeg', 0.82));
        };
        image.src = String(reader.result);
      };
      reader.readAsDataURL(file);
    });
  }

  async function readCode(file: File | undefined, target: 'worker' | 'ui') {
    if (!file) return;
    const text = await file.text();
    if (target === 'worker') workerCode = text;
    else uiCode = text;
  }

  async function submit() {
    if (busy) return;
    error = null;
    const tags = tagsText.split(/[,，\s]+/).map((t) => t.trim()).filter(Boolean).slice(0, 6);
    const manifest = {
      id: id.trim(),
      name: name.trim(),
      version: version.trim(),
      description: description.trim(),
      permissions,
      tags
    };
    if (!workerCode && !uiCode) {
      error = '至少要提供 worker.js 或 ui.html 之一';
      return;
    }
    if (shots.length === 0) {
      error = '至少上传一张截图';
      return;
    }
    busy = true;
    try {
      const result = await uploadPlugin({
        manifest,
        category,
        workerCode,
        uiCode,
        readme,
        screenshots: shots
      });
      toast(result.updated ? '已更新你的插件' : '已发布到社区市场');
      ondone();
      onclose();
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      busy = false;
    }
  }
</script>

<div class="dialog-backdrop" role="presentation" onclick={onclose} onkeydown={(e) => e.key === 'Escape' && onclose()}>
  <div
    class="dialog wide upload-form"
    role="dialog"
    aria-label="上传插件"
    tabindex="-1"
    onclick={(e) => e.stopPropagation()}
    onkeydown={() => {}}
  >
    <div class="row spread">
      <h3>上传插件</h3>
      <button class="ghost" onclick={onclose}>关闭</button>
    </div>
    <p class="hint">
      <strong>任何登录用户都能发布</strong>，不需要审核或白名单。你的插件会标为「社区」并带上你的作者名。
      同一个 id 只有你能更新——所以用带你自己名字的 id，别照抄文档里的 <code>com.example.*</code>，那会和别人撞车。
    </p>

    <div class="grid2">
      <label class="field">
        插件 id（反向域名）
        <input
          bind:value={id}
          placeholder="com.yourname.coolplugin"
          {@attach ccNode({
            id: 'upload.id',
            role: 'textbox',
            label: '插件 id',
            actions: ['set'],
            mutating: false,
            state: { value: id },
            invoke: (action, params) => {
              if (action === 'set') id = String(params?.value ?? '');
            }
          })}
        />
        {#if checking}
          <span class="hint">检查中…</span>
        {:else if idCheck?.available}
          <span class="hint ok">
            {idCheck.ownedByYou ? `可用（你的插件，当前 ${idCheck.currentVersion}）` : '这个 id 可用'}
          </span>
        {:else if idCheck}
          <span class="hint bad">{idCheck.reason}</span>
        {:else}
          <span class="hint">用带你自己名字的 id，别用 com.example.* —— 那会和别人撞车。</span>
        {/if}
      </label>
      <label class="field">
        版本号
        <input
          bind:value={version}
          placeholder="1.0.0"
          {@attach ccNode({
            id: 'upload.version',
            role: 'textbox',
            label: '版本号',
            actions: ['set'],
            mutating: false,
            state: { value: version },
            invoke: (action, params) => {
              if (action === 'set') version = String(params?.value ?? '');
            }
          })}
        />
      </label>
    </div>

    <label class="field">
      名称
      <input
        bind:value={name}
        placeholder="例如：待办清单"
        maxlength="40"
        {@attach ccNode({
          id: 'upload.name',
          role: 'textbox',
          label: '插件名称',
          actions: ['set'],
          mutating: false,
          state: { value: name },
          invoke: (action, params) => {
            if (action === 'set') name = String(params?.value ?? '');
          }
        })}
      />
    </label>

    <label class="field">
      功能说明（10~600 字）
      <textarea
        bind:value={description}
        rows="3"
        maxlength="600"
        placeholder="它做什么、怎么用、有什么限制"
        {@attach ccNode({
          id: 'upload.description',
          role: 'textbox',
          label: '功能说明',
          actions: ['set'],
          mutating: false,
          state: { value: description },
          invoke: (action, params) => {
            if (action === 'set') description = String(params?.value ?? '');
          }
        })}
      ></textarea>
    </label>

    <div class="grid2">
      <label class="field">
        分类
        <select
          bind:value={category}
          {@attach ccNode({
            id: 'upload.category',
            role: 'combobox',
            label: '分类',
            actions: ['set'],
            mutating: false,
            state: { value: category },
            invoke: (action, params) => {
              if (action === 'set') category = String(params?.value ?? 'other');
            }
          })}
        >
          {#each categories as item (item.id)}
            <option value={item.id}>{item.label}</option>
          {/each}
        </select>
      </label>
      <label class="field">
        标签（逗号分隔，最多 6 个）
        <input bind:value={tagsText} placeholder="工具, 效率, 提醒" />
      </label>
    </div>

    <div class="field">
      <span>申请的权限</span>
      <div class="perm-grid">
        {#each caps as [cap, info] (cap)}
          <label class="perm-item" class:on={permissions.includes(cap)}>
            <input type="checkbox" checked={permissions.includes(cap)} onchange={() => togglePerm(cap)} />
            <span>
              <b>{info.label}</b>
              <small class="risk {info.risk}">{info.risk === 'high' ? '高风险' : info.risk === 'medium' ? '中风险' : '低风险'}</small>
            </span>
          </label>
        {/each}
      </div>
      <p class="hint">只申请真正需要的。用户安装时会看到这份清单。</p>
    </div>

    <div class="grid2">
      <label class="field">
        worker.js（逻辑，可选）
        <input type="file" accept=".js,text/javascript" onchange={(e) => readCode(e.currentTarget.files?.[0], 'worker')} />
        <small class="hint">{workerCode ? `${workerCode.length} 字符已载入` : '未选择'}</small>
      </label>
      <label class="field">
        ui.html（界面，可选）
        <input type="file" accept=".html,text/html" onchange={(e) => readCode(e.currentTarget.files?.[0], 'ui')} />
        <small class="hint">{uiCode ? `${uiCode.length} 字符已载入` : '未选择'}</small>
      </label>
    </div>
    <p class="hint">两者至少提供一个，总量不超过 256 KB。也可以直接粘贴：</p>
    <details class="readme">
      <summary>粘贴代码</summary>
      <label class="field">
        worker.js
        <textarea bind:value={workerCode} rows="5" spellcheck="false" class="mono"></textarea>
      </label>
      <label class="field">
        ui.html
        <textarea bind:value={uiCode} rows="5" spellcheck="false" class="mono"></textarea>
      </label>
    </details>

    <div class="field">
      <span>截图（1~4 张，必填）</span>
      <input
        type="file"
        accept="image/*"
        multiple
        bind:this={fileInput}
        onchange={(e) => addShots(e.currentTarget.files)}
        {@attach ccNode({
          id: 'upload.shots',
          role: 'button',
          label: '选择截图',
          actions: [],
          mutating: false
        })}
      />
      {#if shots.length > 0}
        <div class="shot-strip">
          {#each shots as shot, index (index)}
            <div class="shot-thumb-wrap">
              <img src={shot} alt={`截图 ${index + 1}`} />
              <button class="ghost tiny" onclick={() => (shots = shots.filter((_, i) => i !== index))}>移除</button>
            </div>
          {/each}
        </div>
      {/if}
      <p class="hint">会自动缩到最长边 1280 并转 JPEG，单张不超过 900 KB。</p>
    </div>

    <label class="field">
      详细说明（可选，最多 4000 字）
      <textarea bind:value={readme} rows="4" maxlength="4000" placeholder="安装步骤、配置项、已知限制"></textarea>
    </label>

    {#if error}<p class="error">{error}</p>{/if}

    <div class="row spread footer-row">
      <button class="ghost" onclick={onclose}>取消</button>
      <button
        class="primary"
        onclick={submit}
        disabled={busy || checking || idCheck?.available === false || !id.trim() || !name.trim() || description.trim().length < 10 || shots.length === 0}
        {@attach ccNode({
          id: 'upload.submit',
          role: 'button',
          label: '发布插件',
          actions: ['press'],
          mutating: true,
          invoke: () => submit()
        })}
      >
        {busy ? '发布中…' : '发布到社区市场'}
      </button>
    </div>
  </div>
</div>
