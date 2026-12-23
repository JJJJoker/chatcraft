/**
 * 插件宿主：注册、生命周期、依赖声明。
 *
 * 官方默认功能也是插件（transport.chatto / rooms / messages / core.renderers），
 * 第三方插件与它们地位平等：可覆盖服务、包装调用、挂钩事件。
 *
 * 第一版没有第三方插件加载器与沙箱——这里只有注册与生命周期。
 */

import type { Kernel } from './index';
import type { EventInterceptor, EventListener } from './events';
import type { Wrapper } from './services';

export type PluginManifest = {
  id: string;
  version: string;
  /** 覆盖的服务 id。 */
  replaces?: string[];
  /** 包装的调用目标 `service.method`。 */
  wraps?: { target: string; priority?: number }[];
  /** 订阅的事件类型。 */
  on?: string[];
  permissions?: { cap: string; scope: string; why?: string }[];
};

export type PluginSetupContext = {
  kernel: Kernel;
  /** 提供服务。manifest.replaces 里声明过的 id 按覆盖处理。 */
  provide(serviceId: string, impl: unknown): void;
  /** 包装调用。 */
  wrap(
    target: string,
    run: Wrapper['run'],
    priority?: number
  ): () => void;
  on(type: string, listener: EventListener): () => void;
  intercept(type: string, interceptor: EventInterceptor): () => void;
};

export type Plugin = {
  manifest: PluginManifest;
  setup(context: PluginSetupContext): void | (() => void);
};

type Loaded = { plugin: Plugin; dispose?: () => void };

export class PluginRegistry {
  #loaded = new Map<string, Loaded>();
  #kernel: Kernel;

  constructor(kernel: Kernel) {
    this.#kernel = kernel;
  }

  register(plugin: Plugin): void {
    const { manifest } = plugin;
    if (this.#loaded.has(manifest.id)) {
      throw new Error(`[kernel] plugin "${manifest.id}" is already registered`);
    }
    const kernel = this.#kernel;
    const declaredReplaces = new Set(manifest.replaces ?? []);
    const context: PluginSetupContext = {
      kernel,
      provide: (serviceId, impl) =>
        kernel.services.provide(serviceId, manifest.id, impl, { replaces: declaredReplaces.has(serviceId) }),
      wrap: (target, run, priority) =>
        kernel.services.wrap({ target, pluginId: manifest.id, priority: priority ?? 0, run }),
      on: (type, listener) => kernel.events.on(type, listener),
      intercept: (type, interceptor) => kernel.events.intercept(type, interceptor)
    };
    const dispose = plugin.setup(context);
    this.#loaded.set(manifest.id, { plugin, dispose: typeof dispose === 'function' ? dispose : undefined });
    kernel.events.emit('plugin.loaded', { id: manifest.id, version: manifest.version });
  }

  unregister(id: string): void {
    const loaded = this.#loaded.get(id);
    if (!loaded) return;
    loaded.dispose?.();
    this.#loaded.delete(id);
    this.#kernel.events.emit('plugin.unloaded', { id });
  }

  list(): PluginManifest[] {
    return [...this.#loaded.values()].map((entry) => entry.plugin.manifest);
  }

  has(id: string): boolean {
    return this.#loaded.has(id);
  }
}
