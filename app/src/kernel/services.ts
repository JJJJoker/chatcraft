/**
 * 服务表：提供（provide）、覆盖（replaces）、包装（wraps）。
 *
 * - 覆盖：后注册的插件声明 replaces 后，resolve() 返回它的实现。
 *   多个插件同时覆盖同一服务时发 `plugin.conflict` 事件，不静默吞掉。
 * - 包装：对 `service.method` 形式的调用插入拦截器，可改参数、否决、追加副作用。
 *   调用方一律走 kernel.call()，包装链才会生效。
 */

import type { EventBus } from './events';

export type ServiceProvider = {
  serviceId: string;
  pluginId: string;
  replaces: boolean;
};

export type Wrapper = {
  target: string;
  pluginId: string;
  priority: number;
  /** next 继续调用，args 是参数数组。返回 false 之类由调用方解释；不调用 next 即否决。 */
  run: (next: (args: unknown[]) => unknown, args: unknown[]) => unknown;
};

export class ServiceRegistry {
  #providers = new Map<string, ServiceProvider[]>();
  #impls = new Map<string, unknown>();
  #wrappers = new Map<string, Wrapper[]>();
  #events: EventBus;

  constructor(events: EventBus) {
    this.#events = events;
  }

  /** 注册服务实现。replaces 声明这是对已有服务的覆盖。 */
  provide(serviceId: string, pluginId: string, impl: unknown, options: { replaces?: boolean } = {}): void {
    const list = this.#providers.get(serviceId) ?? [];
    const replaces = options.replaces ?? false;
    list.push({ serviceId, pluginId, replaces });
    this.#providers.set(serviceId, list);
    this.#impls.set(`${serviceId}@${pluginId}`, impl);
    const overriders = list.filter((p) => p.replaces);
    if (overriders.length > 1) {
      this.#events.emit('plugin.conflict', {
        serviceId,
        pluginIds: overriders.map((p) => p.pluginId)
      });
    }
  }

  /** 解析服务当前生效的实现：最后一个覆盖者胜出，否则取原始提供者。 */
  resolve<T>(serviceId: string): T {
    const list = this.#providers.get(serviceId);
    if (!list || list.length === 0) throw new Error(`[kernel] no service "${serviceId}"`);
    const active = list.filter((p) => p.replaces).at(-1) ?? list[0];
    return this.#impls.get(`${serviceId}@${active.pluginId}`) as T;
  }

  has(serviceId: string): boolean {
    return (this.#providers.get(serviceId)?.length ?? 0) > 0;
  }

  /** 当前生效的提供者。 */
  activeProvider(serviceId: string): ServiceProvider | null {
    const list = this.#providers.get(serviceId);
    if (!list || list.length === 0) return null;
    return list.filter((p) => p.replaces).at(-1) ?? list[0];
  }

  providers(): ServiceProvider[] {
    return [...this.#providers.values()].flat();
  }

  /** 包装 `service.method`。priority 大的先执行。 */
  wrap(wrapper: Wrapper): () => void {
    const list = this.#wrappers.get(wrapper.target) ?? [];
    list.push(wrapper);
    list.sort((a, b) => b.priority - a.priority);
    this.#wrappers.set(wrapper.target, list);
    return () => {
      const current = this.#wrappers.get(wrapper.target);
      if (!current) return;
      const index = current.indexOf(wrapper);
      if (index >= 0) current.splice(index, 1);
    };
  }

  wrappers(target: string): readonly Wrapper[] {
    return this.#wrappers.get(target) ?? [];
  }

  /** 经包装链调用 `service.method(...args)`。 */
  call<T = unknown>(target: string, args: unknown[] = []): T {
    const dot = target.lastIndexOf('.');
    if (dot < 0) throw new Error(`[kernel] call target must be "service.method", got "${target}"`);
    const serviceId = target.slice(0, dot);
    const method = target.slice(dot + 1);
    const service = this.resolve<Record<string, unknown>>(serviceId);
    const fn = service[method];
    if (typeof fn !== 'function') throw new Error(`[kernel] "${target}" is not a function`);
    const base = (a: unknown[]) => (fn as (...x: unknown[]) => unknown).apply(service, a);
    const chain = this.#wrappers.get(target) ?? [];
    const invoke = chain.reduceRight<(a: unknown[]) => unknown>(
      (next, wrapper) => (a) => wrapper.run(next, a),
      base
    );
    return invoke(args) as T;
  }
}
