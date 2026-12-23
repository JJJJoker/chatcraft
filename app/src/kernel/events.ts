/**
 * 内核事件总线：append-only 日志 + 订阅 + 拦截与否决。
 *
 * 所有状态变化都写成事件；插件通过 on() 挂钩，通过 intercept() 拦截或否决。
 * 拦截器同步执行，返回 false 即否决（事件不写入日志，也不通知监听器）。
 */

export type KernelEvent<T = unknown> = {
  seq: number;
  type: string;
  at: number;
  payload: T;
};

export type EventListener = (event: KernelEvent) => void | Promise<void>;
export type EventInterceptor = (event: { type: string; payload: unknown }) => boolean | void;

export class EventBus {
  #log: KernelEvent[] = [];
  #seq = 0;
  #listeners = new Map<string, Set<EventListener>>();
  #interceptors = new Map<string, Set<EventInterceptor>>();

  /** 订阅事件。type 支持 `*` 订阅全部。返回取消订阅函数。 */
  on(type: string, listener: EventListener): () => void {
    let set = this.#listeners.get(type);
    if (!set) this.#listeners.set(type, (set = new Set()));
    set.add(listener);
    return () => set.delete(listener);
  }

  /** 拦截事件。返回 false 否决。返回取消拦截函数。 */
  intercept(type: string, interceptor: EventInterceptor): () => void {
    let set = this.#interceptors.get(type);
    if (!set) this.#interceptors.set(type, (set = new Set()));
    set.add(interceptor);
    return () => set.delete(interceptor);
  }

  /** 发出事件。被否决时返回 null。 */
  emit<T>(type: string, payload: T): KernelEvent<T> | null {
    for (const key of [type, '*']) {
      const interceptors = this.#interceptors.get(key);
      if (!interceptors) continue;
      for (const interceptor of interceptors) {
        if (interceptor({ type, payload }) === false) return null;
      }
    }
    const event: KernelEvent<T> = { seq: ++this.#seq, type, at: Date.now(), payload };
    this.#log.push(event);
    for (const key of [type, '*']) {
      const listeners = this.#listeners.get(key);
      if (!listeners) continue;
      for (const listener of listeners) {
        void Promise.resolve(listener(event)).catch((error) => {
          console.error(`[kernel] listener for "${type}" failed`, error);
        });
      }
    }
    return event;
  }

  /** 完整事件日志（只读）。 */
  get log(): readonly KernelEvent[] {
    return this.#log;
  }
}
