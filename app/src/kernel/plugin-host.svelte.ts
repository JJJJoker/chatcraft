/**
 * 第三方插件宿主：安装、授权、启用 / 关闭、热加载。
 *
 * 插件 = 在授信范围内运行的脚本：逻辑在 Worker、界面在 sandboxed iframe，
 * 两者只能通过 RPC 网关与宿主对话。网关逐次校验能力并写审计事件；
 * 插件拿不到宿主对象、网络、底层驱动与通信协议。
 */

import { uiDocument, workerSource } from '../plugins/bridge';
import type { Transport } from '../plugins/transport-chatto';
import {
  capabilityForCall,
  capabilityForEvent,
  isCapability,
  type CapabilityId
} from './capabilities';
import type { Kernel } from './index';
import type { ModuleLayout } from './modules.svelte';
import type { KeyValueStore } from './storage';

export type PluginManifest = {
  /** 反向域名，唯一。 */
  id: string;
  name: string;
  version: string;
  description?: string;
  /** 申请的能力。 */
  permissions: CapabilityId[];
};

export type InstalledPlugin = {
  manifest: PluginManifest;
  workerCode: string;
  uiCode: string;
  enabled: boolean;
  /** 用户已授予的能力。 */
  granted: CapabilityId[];
  installedAt: number;
  /** 来源：市场下载还是本地粘贴。 */
  source?: 'market' | 'local';
  /** 最近一次更新时间（重装 / 改授权）。 */
  updatedAt?: number;
  /**
   * 授权是针对**这一份代码**给的。换包后指纹变了，
   * 旧授权不能自动沿用——否则作者推个更新就能拿到新权限。
   */
  grantedDigest?: string;
  /** 换包后待用户确认：此期间不运行。 */
  pendingReview?: boolean;
};

type Running = {
  worker: Worker | null;
  workerUrl: string | null;
  disposers: (() => void)[];
  subscriptions: Map<string, () => void>;
  document: string | null;
  /**
   * 可撤销的装饰：按目标与种类记账。
   * 插件重复调整同一个模块时，先撤掉上一次同类装饰，避免叠加出「改不回去」的状态。
   */
   decorations: Map<string, () => void>;
  /** 发给插件的撤销句柄 → 撤销函数。插件调 undo 时用。 */
  handles: Map<string, () => void>;
};

type FrameOwner = { pluginId: string };

/** 已安装插件列表（响应式，设置界面读它）。 */
/**
 * 响应式状态：已安装列表 + 正在运行的 id。
 * 运行集合也放这里，界面才能随启用 / 关闭立即更新（私有 Map 不是响应式的）。
 */
const hostState = $state<{ installed: InstalledPlugin[]; running: string[] }>({
  installed: [],
  running: []
});

/** 每个插件最近一次运行错误，供列表显示。 */
const errorState = $state<{ byPlugin: Record<string, string> }>({ byPlugin: {} });

/** 插件当前状态：未授权 / 已关闭 / 运行中 / 出错。 */
export type PluginStatus = 'unauthorized' | 'disabled' | 'running' | 'error';

export function pluginStatus(plugin: InstalledPlugin, running: boolean): PluginStatus {
  if (errorState.byPlugin[plugin.manifest.id]) return 'error';
  if (running) return 'running';
  if (plugin.manifest.permissions.length > 0 && plugin.granted.length === 0) return 'unauthorized';
  return 'disabled';
}

export function pluginError(id: string): string | undefined {
  return errorState.byPlugin[id];
}

export const PLUGIN_STATUS_LABEL: Record<PluginStatus, string> = {
  running: '运行中',
  disabled: '已关闭',
  unauthorized: '待授权',
  error: '出错'
};

const RPC_CAPABILITIES: Record<string, CapabilityId> = {
  'modules.register': 'ui.modules',
  'modules.decorate': 'ui.layout',
  'modules.move': 'ui.layout',
  'modules.resize': 'ui.layout',
  'modules.hide': 'ui.modules',
  'modules.show': 'ui.modules',
  'modules.list': 'ui.layout',
  'renderers.register': 'ui.renderers',
  'theme.contribute': 'ui.theme',
  'theme.set': 'ui.theme',
  'theme.reset': 'ui.theme',
  'automation.register': 'ui.automation',
  'events.on': 'messages.read',
  call: 'messages.send',
  'calls.state': 'calls',
  'calls.activeIn': 'calls',
  'calls.join': 'calls',
  'calls.leave': 'calls',
  'calls.setMicrophone': 'calls',
  'calls.setCamera': 'calls',
  'calls.setScreenShare': 'calls',
  'storage.get': 'storage',
  'storage.set': 'storage',
  'storage.remove': 'storage'
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function stringRecord(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};
  const result: Record<string, string> = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === 'string') result[key] = item;
  }
  return result;
}

/** 校验并规整 manifest。 */
export function validateManifest(value: unknown): PluginManifest {
  if (!isRecord(value)) throw new Error('manifest 必须是 JSON 对象');
  const id = String(value.id ?? '');
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(id)) {
    throw new Error('manifest.id 必须是反向域名形式，例如 com.example.hello');
  }
  const name = String(value.name ?? '').trim();
  if (!name) throw new Error('manifest.name 不能为空');
  const permissions = Array.isArray(value.permissions) ? value.permissions.filter(isCapability) : [];
  return {
    id,
    name,
    version: String(value.version ?? '0.0.0'),
    description: value.description ? String(value.description) : undefined,
    permissions
  };
}

export class PluginHost {
  #kernel: Kernel;
  #running = new Map<string, Running>();
  #frames = new Map<Window, FrameOwner>();
  /** 每个插件当前贡献的主题 token，用于合并与撤回。 */
  #themeTokens = new Map<string, Record<string, string>>();
  #handleSeq = 0;
  #store: KeyValueStore | null = null;
  #data: KeyValueStore;
  /** 本地状态变化时通知外部（账号同步用）。 */
  #onChange: (() => void) | null = null;

  /** 注册变更回调；安装、授权、启用关闭、卸载都会触发。 */
  onChange(handler: (() => void) | null): void {
    this.#onChange = handler;
  }

  /** 导出安装记录（含源码），用于账号同步。 */
  exportInstalled(): InstalledPlugin[] {
    return hostState.installed.map((plugin) => ({ ...plugin, granted: [...plugin.granted] }));
  }

  /** 导出全部插件的本地数据（界面方案等）。 */
  exportData(): Record<string, unknown> {
    return this.#data.export();
  }

  /**
   * 用远端快照替换本地安装记录与插件数据。
   * 先停掉所有沙箱，再按新记录重建，避免旧贡献残留。
   */
  importInstalled(plugins: InstalledPlugin[], data: Record<string, unknown>): void {
    for (const id of [...this.#running.keys()]) this.#stop(id);
    hostState.installed = plugins.map((plugin) => ({
      ...plugin,
      granted: Array.isArray(plugin.granted) ? [...plugin.granted] : []
    }));
    this.#data.import(data);
    // 落地远端快照时只写本地存储，不触发变更通知——否则会把刚拉下来的状态又推回去。
    this.#store?.set('installed', hostState.installed);
    for (const plugin of hostState.installed) {
      if (plugin.enabled) this.#start(plugin);
    }
  }

  constructor(kernel: Kernel) {
    this.#kernel = kernel;
    this.#data = kernel.storage('plugin-data');
    if (typeof window !== 'undefined') {
      window.addEventListener('message', (event) => {
        this.handleFrameMessage(event.source, event.data);
      });
    }
  }

  // ---------- 安装与授权 ----------

  /** 绑定当前账号的插件列表并启动已启用的插件。 */
  attach(store: KeyValueStore): void {
    this.detach();
    this.#store = store;
    hostState.installed = store.get<InstalledPlugin[]>('installed', []);
    for (const plugin of hostState.installed) {
      if (plugin.enabled) this.#start(plugin);
    }
  }

  detach(): void {
    for (const id of [...this.#running.keys()]) this.#stop(id);
    hostState.installed = [];
    hostState.running = [];
    this.#store = null;
  }

  list(): InstalledPlugin[] {
    return hostState.installed;
  }

  get(id: string): InstalledPlugin | undefined {
    return hostState.installed.find((plugin) => plugin.manifest.id === id);
  }

  isRunning(id: string): boolean {
    return hostState.running.includes(id);
  }

  /** 安装或更新插件；已启用的会立即热加载。 */
  install(input: {
    manifest: unknown;
    workerCode: string;
    uiCode: string;
    source?: 'market' | 'local';
    /** 包指纹（sha256）。市场包必带；本地粘贴由宿主自己算。 */
    digest?: string;
  }): InstalledPlugin {
    const manifest = validateManifest(input.manifest);
    const existing = this.get(manifest.id);
    const digest = input.digest ?? '';
    // 【安全】代码变了就不能沿用旧授权。
    // 同 id 换包（作者推更新、或有人塞了个同 id 的包）必须重新确认，
    // 否则一次授权就永久有效，新申请的权限会被静默放行。
    const codeChanged = existing != null && existing.grantedDigest !== digest;
    const keepGrants = existing != null && !codeChanged;
    const plugin: InstalledPlugin = {
      manifest,
      workerCode: input.workerCode,
      uiCode: input.uiCode,
      // 代码变了就停下等确认，不自动运行。
      enabled: codeChanged ? false : (existing?.enabled ?? false),
      granted: keepGrants ? (existing?.granted ?? []) : [],
      grantedDigest: digest,
      pendingReview: codeChanged,
      installedAt: existing?.installedAt ?? Date.now(),
      source: input.source ?? existing?.source ?? 'local',
      updatedAt: Date.now()
    };
    if (existing) Object.assign(existing, plugin);
    else hostState.installed.push(plugin);
    delete errorState.byPlugin[manifest.id];
    this.#persist();
    if (codeChanged) {
      // 换包后先停掉正在跑的旧实例，避免旧代码继续持有已撤销的能力。
      this.#stop(manifest.id);
      this.#kernel.events.emit('plugin.review-required', {
        pluginId: manifest.id,
        version: manifest.version,
        permissions: manifest.permissions ?? []
      });
    } else if (plugin.enabled) {
      this.#stop(manifest.id);
      this.#start(plugin);
    }
    return plugin;
  }

  uninstall(id: string): void {
    this.#stop(id);
    delete errorState.byPlugin[id];
    const index = hostState.installed.findIndex((plugin) => plugin.manifest.id === id);
    if (index >= 0) hostState.installed.splice(index, 1);
    this.#persist();
  }

  /** 授予能力（可以只授予一部分）。 */
  grant(id: string, capabilities: CapabilityId[]): void {
    const plugin = this.get(id);
    if (!plugin) return;
    plugin.granted = capabilities.filter(isCapability);
    // 授权即视为已复核当前这份代码。
    plugin.pendingReview = false;
    plugin.updatedAt = Date.now();
    this.#persist();
  }

  /**
   * 启用：只要求至少授予一项能力。
   *
   * 部分授权是正常用法——用户可以只让插件改界面，不给它读消息。
   * 没授予的能力在网关处逐次拒绝，插件自己会收到「未授权」错误。
   */
  enable(id: string): void {
    const plugin = this.get(id);
    if (!plugin) throw new Error('插件未安装');
    if (plugin.manifest.permissions.length > 0 && plugin.granted.length === 0) {
      throw new Error('请先在详情里授权至少一项能力');
    }
    if (this.#running.has(id)) return;
    this.#start(plugin);
    plugin.enabled = true;
    this.#persist();
  }

  disable(id: string): void {
    this.#stop(id);
    const plugin = this.get(id);
    if (plugin) {
      plugin.enabled = false;
      this.#persist();
    }
  }

  /** 清掉记录的运行错误（不改启用状态）。 */
  clearError(id: string): void {
    delete errorState.byPlugin[id];
  }

  /** 热加载：销毁并按当前源码重新启动。 */
  reload(id: string): void {
    const plugin = this.get(id);
    if (!plugin) return;
    this.#stop(id);
    if (plugin.enabled) this.#start(plugin);
  }

  #persist(): void {
    this.#store?.set('installed', hostState.installed);
    this.#onChange?.();
  }

  // ---------- 生命周期 ----------

  #start(plugin: InstalledPlugin): void {
    const id = plugin.manifest.id;
    const running: Running = {
      worker: null,
      workerUrl: null,
      disposers: [],
      subscriptions: new Map(),
      document: null,
      decorations: new Map(),
      handles: new Map()
    };
    this.#running.set(id, running);
    if (!hostState.running.includes(id)) hostState.running.push(id);

    if (plugin.workerCode.trim() && typeof Worker !== 'undefined') {
      const url = URL.createObjectURL(
        new Blob([workerSource(plugin.workerCode)], { type: 'text/javascript' })
      );
      const worker = new Worker(url);
      worker.addEventListener('message', (event) => {
        this.#onCall(id, event.data, (reply) => worker.postMessage(reply));
      });
      worker.addEventListener('error', (event) => {
        errorState.byPlugin[id] = event.message || '插件运行出错';
        this.#kernel.events.emit('plugin.error', { pluginId: id, message: event.message });
      });
      running.worker = worker;
      running.workerUrl = url;
    }
    delete errorState.byPlugin[id];
    this.#kernel.events.emit('plugin.started', { pluginId: id });
  }

  #stop(id: string): void {
    const running = this.#running.get(id);
    if (!running) return;
    for (const dispose of running.disposers.reverse()) {
      try {
        dispose();
      } catch (error) {
        console.warn(`[plugins] disposer of "${id}" failed`, error);
      }
    }
    for (const off of running.subscriptions.values()) off();
    for (const dispose of running.decorations.values()) {
      try {
        dispose();
      } catch (error) {
        console.warn(`[plugins] decoration of "${id}" failed to undo`, error);
      }
    }
    running.worker?.terminate();
    if (running.workerUrl) URL.revokeObjectURL(running.workerUrl);
    this.#running.delete(id);
    this.#themeTokens.delete(id);
    const runningIndex = hostState.running.indexOf(id);
    if (runningIndex >= 0) hostState.running.splice(runningIndex, 1);
    for (const [frame, owner] of this.#frames) {
      if (owner.pluginId === id) this.#frames.delete(frame);
    }
    delete errorState.byPlugin[id];
    this.#kernel.events.emit('plugin.stopped', { pluginId: id });
  }

  // ---------- 沙箱通信 ----------

  /** 插件 UI 文档（srcdoc），按插件缓存。 */
  document(pluginId: string): string {
    const running = this.#running.get(pluginId);
    const plugin = this.get(pluginId);
    if (!running || !plugin) return '<!doctype html><title>插件未运行</title>';
    running.document ??= uiDocument(plugin.uiCode);
    return running.document;
  }

  /** iframe 就绪时由宿主组件调用：登记并把上下文发给插件。 */
  adoptFrame(pluginId: string, frame: Window, context: Record<string, unknown>): () => void {
    if (!this.#running.has(pluginId)) return () => {};
    this.#frames.set(frame, { pluginId });
    frame.postMessage({ __chatcraftInit: true, context }, '*');
    return () => {
      this.#frames.delete(frame);
    };
  }

  /** 处理 iframe 发来的消息。返回是否处理过。 */
  handleFrameMessage(source: MessageEventSource | null, data: unknown): boolean {
    if (!source || !isRecord(data)) return false;
    const owner = this.#frames.get(source as Window);
    if (!owner) return false;
    if (data.__chatcraftResize === true) {
      this.#kernel.events.emit('plugin.frame-resize', {
        pluginId: owner.pluginId,
        frame: source,
        height: Number(data.height)
      });
      return true;
    }
    if (data.__chatcraft !== true) return false;
    this.#onCall(owner.pluginId, data, (reply) => (source as Window).postMessage(reply, '*'));
    return true;
  }

  #onCall(pluginId: string, data: unknown, reply: (message: unknown) => void): void {
    if (!isRecord(data) || data.__chatcraft !== true) return;
    const id = data.id;
    this.#handle(pluginId, String(data.method), data.params).then(
      (result) => reply({ __chatcraftReply: true, id, ok: true, result }),
      (error: unknown) => reply({ __chatcraftReply: true, id, ok: false, error: messageOf(error) })
    );
  }

  #push(pluginId: string, message: unknown): void {
    const running = this.#running.get(pluginId);
    running?.worker?.postMessage(message);
    for (const [frame, owner] of this.#frames) {
      if (owner.pluginId === pluginId) frame.postMessage(message, '*');
    }
  }

  #audit(pluginId: string, method: string, capability: CapabilityId | null, allowed: boolean): void {
    this.#kernel.events.emit('plugin.audit', { pluginId, method, capability, allowed, at: Date.now() });
  }

  // ---------- RPC 网关 ----------

  async #handle(pluginId: string, method: string, params: unknown): Promise<unknown> {
    const running = this.#running.get(pluginId);
    const plugin = this.get(pluginId);
    if (!running || !plugin) throw new Error('插件未运行');
    // 查自己的身份不需要额外授权。
    if (method === 'session.whoami') {
      const result = await this.#dispatch(pluginId, plugin, running, method, {});
      this.#audit(pluginId, method, null, true);
      return result;
    }
    // 查会话加密状态也不需要额外授权：只回元信息，插件据此判断能否工作。
    // 不给密钥、不给明文，所以不构成新的数据出口。
    if (method === 'e2ee.status') {
      const args = isRecord(params) ? params : {};
      const result = await this.#dispatch(pluginId, plugin, running, method, args);
      this.#audit(pluginId, method, null, true);
      return result;
    }
    // undo 只认本插件自己拿到的句柄，句柄即凭证，不另占能力。
    if (method === 'undo') {
      const running2 = this.#running.get(pluginId);
      const handle = isRecord(params) ? String(params.handle ?? '') : '';
      const dispose = running2?.handles.get(handle);
      if (!dispose) return false;
      running2?.handles.delete(handle);
      dispose();
      this.#audit(pluginId, method, null, true);
      return true;
    }
    // 自己命名空间内的事件（「插件 id.」开头）不占额外能力：
    // 这是 ui ↔ worker 的内部通信，不涉及用户数据。跨插件/内核事件仍走能力校验。
    if (method === 'events.emit' || method === 'events.on') {
      const type = isRecord(params) ? String(params.type ?? '') : '';
      if (type.startsWith(`${pluginId}.`)) {
        const args = isRecord(params) ? params : {};
        const result = await this.#dispatch(pluginId, plugin, running, method, args);
        this.#audit(pluginId, method, null, true);
        return result;
      }
    }
    const capability = RPC_CAPABILITIES[method];
    if (!capability) {
      this.#audit(pluginId, method, null, false);
      throw new Error(`未知方法：${method}`);
    }
    if (!this.#require(plugin, method, capability)) {
      throw new Error(`未授权：${capability}`);
    }
    const args = isRecord(params) ? params : {};
    return this.#dispatch(pluginId, plugin, running, method, args);
  }

  /** 实际执行 RPC。授权已在 #handle 完成。 */
  async #dispatch(
    pluginId: string,
    plugin: InstalledPlugin,
    running: Running,
    method: string,
    args: Record<string, unknown>
  ): Promise<unknown> {
    const kernel = this.#kernel;

    switch (method) {
      case 'modules.register': {
        const id = String(args.id ?? '');
        if (!id.startsWith(`${pluginId}.`)) throw new Error(`模块 id 必须以 "${pluginId}." 开头`);
        const requestedSlot = String(args.slot ?? '');
        // 插件设置默认归到「设置 → 插件 → 该插件详情」里，不占侧边栏一级 tab。
        //
        // 想上侧边栏必须显式声明 topLevel: true —— 那是插件确实要做主导航
        // （比如一个独立的收件箱视图），而不是把自己的配置项塞进主导航。
        const wantsTopLevel = args.topLevel === true;
        // 两种写法都收：显式的 plugin.settings，或历史遗留的 sidebar.tab。
        const isSettingsPanel =
          requestedSlot === 'plugin.settings' ||
          (requestedSlot === 'sidebar.tab' && !wantsTopLevel);
        const slot = isSettingsPanel ? `plugin.settings.${pluginId}` : requestedSlot;
        return this.#track(
          running,
          `register:${id}`,
          kernel.modules.register({
            id,
            slot,
            title: args.title ? String(args.title) : undefined,
            order: typeof args.order === 'number' ? args.order : undefined,
            replaces: Array.isArray(args.replaces) ? args.replaces.map(String) : undefined,
            render: {
              kind: 'iframe',
              srcdoc: this.document(pluginId),
              pluginId,
              title: args.title ? String(args.title) : undefined,
              height: typeof args.height === 'number' ? args.height : undefined
            }
          })
        );
      }
      case 'modules.decorate': {
        const decoration = isRecord(args.decoration) ? args.decoration : {};
        return this.#track(
          running,
          `decorate:${String(args.target)}`,
          kernel.modules.decorate(String(args.target), {
            class: typeof decoration.class === 'string' ? decoration.class : undefined,
            tokens: stringRecord(decoration.tokens),
            css: typeof decoration.css === 'string' ? decoration.css : undefined,
            layout: isRecord(decoration.layout) ? (decoration.layout as ModuleLayout) : undefined
          })
        );
      }
      case 'modules.resize': {
        const layout = isRecord(args.layout) ? (args.layout as ModuleLayout) : {};
        return this.#track(running, `resize:${String(args.target)}`, kernel.modules.resize(String(args.target), layout));
      }
      case 'modules.list': {
        // 只给语义信息：id、标题、槽位、顺序。不含渲染实现。
        return kernel.modules.tree().map((module) => ({
          id: module.id,
          title: module.title ?? null,
          slot: module.slot,
          order: module.order
        }));
      }
      case 'modules.move': {
        return this.#track(
          running,
          `move:${String(args.target)}`,
          kernel.modules.move(
            String(args.target),
            String(args.slot),
            typeof args.order === 'number' ? args.order : undefined
          )
        );
      }
      case 'modules.hide':
        return this.#track(running, `visible:${String(args.target)}`, kernel.modules.hide(String(args.target)));
      case 'modules.show':
        return this.#track(running, `visible:${String(args.target)}`, kernel.modules.show(String(args.target)));

      case 'renderers.register': {
        const rendererId = `${pluginId}:${String(args.id ?? '')}`;
        const types = args.types === '*' ? '*' : Array.isArray(args.types) ? args.types.map(String) : [];
        // 插件可声明某些 type 不在时间线占位（纯数据消息，如投票记录）。
        const hidden = new Set(Array.isArray(args.hiddenTypes) ? args.hiddenTypes.map(String) : []);
        running.disposers.push(
          kernel.renderers.register({
            id: rendererId,
            pluginId,
            types,
            priority: typeof args.priority === 'number' ? args.priority : 0,
            render: (part) =>
              hidden.has(part.type)
                ? { kind: 'hidden', type: part.type }
                : {
                    kind: 'frame',
                    rendererId,
                    type: part.type,
                    srcdoc: this.document(pluginId),
                    pluginId
                  }
          })
        );
        return { id: rendererId };
      }

      case 'theme.contribute': {
        // 同一插件的配色贡献合并成一份，重复应用不叠加。
        const merged = { ...this.#themeTokens.get(pluginId), ...stringRecord(args) };
        this.#themeTokens.set(pluginId, merged);
        return this.#track(running, `theme:${pluginId}`, kernel.theme.contribute(pluginId, merged));
      }
      case 'theme.set': {
        const merged = { ...this.#themeTokens.get(pluginId), [String(args.name)]: String(args.value) };
        this.#themeTokens.set(pluginId, merged);
        return this.#track(running, `theme:${pluginId}`, kernel.theme.contribute(pluginId, merged));
      }
      case 'theme.reset': {
        const name = args.name ? String(args.name) : undefined;
        kernel.theme.withdraw(pluginId, name);
        const current = this.#themeTokens.get(pluginId);
        if (current) {
          if (name === undefined) this.#themeTokens.delete(pluginId);
          else {
            delete current[name];
            this.#themeTokens.set(pluginId, current);
          }
        }
        return true;
      }

      case 'automation.register': {
        const node = isRecord(args.node) ? args.node : args;
        running.disposers.push(
          kernel.automation.register({
            id: `${pluginId}:${String(node.id ?? '')}`,
            role: String(node.role ?? 'widget'),
            label: String(node.label ?? ''),
            actions: [],
            mutating: false,
            state: isRecord(node.state) ? node.state : undefined
          })
        );
        return true;
      }

      case 'events.on': {
        const type = String(args.type ?? '');
        // 插件自己命名空间内的事件（「插件 id.」开头）自由订阅，用于 ui ↔ worker 通信。
        // 跨插件/内核事件的授权已在 #handle 校验；这里只补「是否对插件开放」的判断。
        if (!type.startsWith(`${pluginId}.`) && !capabilityForEvent(type)) {
          throw new Error(`事件 ${type} 不对插件开放`);
        }
        if (running.subscriptions.has(type)) return true;
        running.subscriptions.set(
          type,
          kernel.events.on(type, (event) => {
            const payload = isRecord(event.payload) ? event.payload : { value: event.payload };
            this.#push(pluginId, {
              __chatcraftEvent: true,
              type,
              payload: { seq: event.seq, at: event.at, ...payload }
            });
          })
        );
        return true;
      }

      case 'events.emit': {
        const type = String(args.type ?? '');
        // 只允许发自己命名空间内的事件，不能冒充内核或其他插件。
        if (!type.startsWith(`${pluginId}.`)) {
          throw new Error(`只能发以「${pluginId}.」开头的事件`);
        }
        const payload = isRecord(args.payload) ? args.payload : {};
        kernel.events.emit(type, { ...payload, pluginId });
        // 同一插件的 worker 与 ui 都要收到（#push 会广播到两侧）。
        this.#push(pluginId, {
          __chatcraftEvent: true,
          type,
          payload: { at: Date.now(), ...payload, pluginId }
        });
        return true;
      }

      case 'call': {
        const target = String(args.target ?? '');
        const needed = capabilityForCall(target);
        if (!needed) throw new Error(`调用 ${target} 不对插件开放`);
        if (!this.#require(plugin, method, needed)) throw new Error(`未授权：${needed}`);
        const callArgs = Array.isArray(args.args) ? args.args : [];
        // 本地文件类服务不依赖会话，也不该被前置 server 参数。
        if (target.startsWith('localdata.')) {
          return kernel.call(target, callArgs);
        }
        const server = kernel.services.resolve<Transport>('transport').server;
        if (!server) throw new Error('未登录');
        return kernel.call(target, [server, ...callArgs]);
      }

      case 'session.whoami': {
        // 只回自己的身份，不涉及他人数据，因此不另占能力。
        const server = kernel.services.resolve<Transport>('transport').server;
        if (!server) return null;
        const viewer = server.viewerUser;
        return {
          userId: server.viewerId ?? null,
          login: viewer?.login ?? null,
          displayName: viewer?.displayName ?? null
        };
      }

      case 'e2ee.status': {
        // 会话加密状态：插件据此判断自己能不能工作。
        // 只回「是否加密 / 能否解密」这类元信息，绝不给密钥或明文。
        const roomId = String(args.roomId ?? '');
        const { e2ee } = await import('./e2ee.svelte');
        if (!roomId) {
          return { state: e2ee.state, enabledRooms: e2ee.enabledRooms() };
        }
        return {
          state: e2ee.state,
          enabled: e2ee.isEnabled(roomId),
          canDecrypt: e2ee.isEnabled(roomId) && e2ee.canEncrypt(roomId),
          hasPeerKey: Boolean(e2ee.peerOf(roomId))
        };
      }

      case 'undo': {
        const handle = String(args.handle ?? '');
        const dispose = running.handles.get(handle);
        if (!dispose) return false;
        running.handles.delete(handle);
        dispose();
        return true;
      }
      case 'storage.get':
        return this.#data.get(`${pluginId}:${String(args.key ?? '')}`, args.fallback);

      // ---- 音视频通话 ----
      // 只给状态与操作，不给 LiveKit 的 Room 实例、token 或密钥。
      // 插件能发起通话、开关设备、读参与者，但拿不到媒体流本身。
      case 'calls.state': {
        const { callState } = await import('../plugins/calls.svelte');
        return {
          phase: callState.phase,
          roomId: callState.roomId,
          microphone: callState.microphone,
          camera: callState.camera,
          screenShare: callState.screenShare,
          encrypted: callState.encrypted,
          peers: callState.peers.map((peer) => ({ ...peer })),
          error: callState.error
        };
      }
      case 'calls.activeIn': {
        const service = this.#kernel.services.resolve('calls') as {
          activeIn(server: unknown, roomId: string): boolean;
        };
        const server = (this.#kernel.services.resolve('transport') as { server: unknown }).server;
        return service.activeIn(server, String(args.roomId ?? ''));
      }
      case 'calls.join':
      case 'calls.leave':
      case 'calls.setMicrophone':
      case 'calls.setCamera':
      case 'calls.setScreenShare': {
        const service = this.#kernel.services.resolve('calls') as Record<string, (...a: unknown[]) => unknown>;
        const action = method.slice('calls.'.length);
        if (action === 'join') {
          const server = (this.#kernel.services.resolve('transport') as { server: unknown }).server;
          await service.join(server, String(args.roomId ?? ''), {
            audioOnly: args.audioOnly === true
          });
          return true;
        }
        if (action === 'leave') {
          await service.leave();
          return true;
        }
        const setter = `set${action.charAt(0).toUpperCase()}${action.slice(1)}`;
        await service[setter](args.on === true);
        return true;
      }
      case 'storage.set':
      case 'storage.set':
        this.#data.set(`${pluginId}:${String(args.key ?? '')}`, args.value);
        this.#onChange?.();
        return true;
      case 'storage.remove':
        this.#data.remove(`${pluginId}:${String(args.key ?? '')}`);
        this.#onChange?.();
        return true;

      default:
        throw new Error(`未知方法：${method}`);
    }
  }

  /**
   * 记一笔可撤销的装饰。同一目标同一种类只保留最新一次：
   * 先撤旧的再记新的，这样插件反复调整不会叠加，「还原」也能真的回到原样。
   */
  #track(running: Running, key: string, dispose: () => void): { __handle: string } {
    const previous = running.decorations.get(key);
    if (previous) {
      try {
        previous();
      } catch (error) {
        console.warn('[plugins] previous decoration failed to undo', error);
      }
    }
    running.decorations.set(key, dispose);
    running.disposers.push(dispose);
    const handle = `${key}#${++this.#handleSeq}`;
    running.handles.set(handle, () => {
      // 只撤这一笔；若已被后来的同类装饰替换，则不再重复撤销。
      if (running.decorations.get(key) === dispose) running.decorations.delete(key);
      const index = running.disposers.indexOf(dispose);
      if (index >= 0) running.disposers.splice(index, 1);
      dispose();
    });
    return { __handle: handle };
  }

  #require(plugin: InstalledPlugin, method: string, capability: CapabilityId): boolean {
    const allowed = plugin.granted.includes(capability);
    this.#audit(plugin.manifest.id, method, capability, allowed);
    return allowed;
  }
}

/**
 * 内置示例插件：新增一个侧边栏 tab，订阅消息事件并把计数存在本地存储。
 *
 * 这里显式声明 topLevel: true —— 它演示的就是「新增主导航 tab」。
 * 普通插件的设置面板应该用 slot: 'plugin.settings'，不占侧边栏。
 */
export const EXAMPLE_PLUGIN = {
  manifest: {
    id: 'com.example.demo',
    name: '示例插件',
    version: '1.0.0',
    description: '新增一个侧边栏 tab，统计收到的消息数。演示 topLevel 主导航；普通设置面板请用 plugin.settings。',
    permissions: ['ui.modules', 'messages.read', 'storage']
  },
  workerCode: `// 插件逻辑：没有 DOM、没有网络，只能通过 chatcraft 桥调用宿主
chatcraft.modules.register({
  id: 'com.example.demo.tab',
  slot: 'sidebar.tab',
  title: '示例',
  order: 30,
  // 显式声明要上主导航。不写这行会被归到「设置 → 插件 → 详情」里。
  topLevel: true
});
`,
  uiCode: `<div>
  <h3>示例插件</h3>
  <p class="muted">所在槽位：<span id="slot">-</span></p>
  <p>收到的消息事件：<b id="count">0</b></p>
</div>
<script>
  const countEl = document.getElementById('count');
  const slotEl = document.getElementById('slot');
  let count = 0;

  chatcraft.onInit((context) => {
    slotEl.textContent = context.slot ?? '-';
  });

  chatcraft.storage.get('count', 0).then((saved) => {
    count = Number(saved) || 0;
    countEl.textContent = String(count);
  });

  chatcraft.events.on('message.received', () => {
    count += 1;
    countEl.textContent = String(count);
    chatcraft.storage.set('count', count);
  });
</script>
`
};
