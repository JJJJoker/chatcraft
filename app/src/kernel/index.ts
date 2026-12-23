/**
 * 内核：只提供机制，不提供形态。
 *
 * 事件总线、服务表（覆盖/包装）、插件宿主、automation 注册表、渲染管线、KV 存储、
 * 模块注册表、主题 token、界面状态。聊天本身由插件提供，界面由模块叠出来。
 */

import { AutomationRegistry } from './automation';
import { EventBus } from './events';
import { ModuleRegistry } from './modules.svelte';
import { PluginHost } from './plugin-host.svelte';
import { PluginRegistry } from './plugins';
import { RendererRegistry } from './renderers';
import { ServiceRegistry } from './services';
import { AccountSync } from './sync.svelte';
import { e2ee, type E2eeManager } from './e2ee.svelte';
import { KeyValueStore } from './storage';
import { ThemeRegistry } from './theme.svelte';
import { ui, type UiState } from './ui.svelte';

export type Kernel = {
  events: EventBus;
  services: ServiceRegistry;
  plugins: PluginRegistry;
  automation: AutomationRegistry;
  renderers: RendererRegistry;
  /** UI 模块注册表：添加、覆盖、装饰、移动、隐藏。 */
  modules: ModuleRegistry;
  /** 主题 token：样式调整的统一入口。 */
  theme: ThemeRegistry;
  /** 第三方插件宿主：安装、授权、启用 / 关闭、热加载。 */
  pluginHost: PluginHost;
  /** 账号同步：安装记录与设置跨设备跟随账号。 */
  sync: AccountSync;
  /** 端到端加密（私聊）。 */
  e2ee: E2eeManager;
  /** 界面状态：当前 tab、当前会话、对话框。 */
  ui: UiState;
  /** 经包装链调用 `service.method(...args)`。 */
  call: (target: string, args?: unknown[]) => unknown;
  /** 取一个带命名空间的 KV 存储。 */
  storage: (namespace: string) => KeyValueStore;
};

export function createKernel(): Kernel {
  const events = new EventBus();
  const services = new ServiceRegistry(events);
  const stores = new Map<string, KeyValueStore>();
  const automation = new AutomationRegistry();
  const kernel: Kernel = {
    events,
    services,
    plugins: undefined as unknown as PluginRegistry,
    automation,
    renderers: new RendererRegistry(),
    modules: new ModuleRegistry(events, automation),
    theme: new ThemeRegistry(),
    pluginHost: undefined as unknown as PluginHost,
    sync: new AccountSync(),
    e2ee,
    ui,
    call: (target, args = []) => services.call(target, args),
    storage: (namespace) => {
      let store = stores.get(namespace);
      if (!store) stores.set(namespace, (store = new KeyValueStore(namespace)));
      return store;
    }
  };
  kernel.plugins = new PluginRegistry(kernel);
  kernel.pluginHost = new PluginHost(kernel);
  return kernel;
}

export { AutomationRegistry } from './automation';
export { EventBus } from './events';
export { ModuleRegistry } from './modules.svelte';
export { PluginRegistry } from './plugins';
export { RendererRegistry } from './renderers';
export { ServiceRegistry } from './services';
export { KeyValueStore } from './storage';
export { ThemeRegistry } from './theme.svelte';
export { ui } from './ui.svelte';
export type { AutomationNode } from './automation';
export type { ModuleDecoration, ModuleDefinition, ModuleRender, ResolvedModule } from './modules.svelte';
export type { Plugin, PluginManifest } from './plugins';
export type { RenderAction, RenderContext, RenderOutput, Renderer } from './renderers';
export type { ExtPart, MessagePart, TextPart } from './cep';
export { CEP_VERSION, encodeBody, parseBody, visibleText } from './cep';
