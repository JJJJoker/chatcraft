/**
 * 内核 KV 存储：插件的本地持久化。
 *
 * 浏览器里用 localStorage，其他环境回退到内存。键带命名空间前缀，值按 JSON 存。
 * 隐私边界由宿主负责：登出或切换账号时调用 clearNamespace()。
 */

export class KeyValueStore {
  #prefix: string;
  #memory = new Map<string, string>();

  constructor(namespace: string) {
    this.#prefix = `chatcraft:${namespace}:`;
  }

  #storage(): Storage | null {
    try {
      return typeof localStorage === 'undefined' ? null : localStorage;
    } catch {
      return null;
    }
  }

  get<T>(key: string, fallback: T): T {
    const raw = this.#storage()?.getItem(this.#prefix + key) ?? this.#memory.get(this.#prefix + key);
    if (raw === null || raw === undefined) return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }

  set(key: string, value: unknown): void {
    const raw = JSON.stringify(value);
    this.#memory.set(this.#prefix + key, raw);
    try {
      this.#storage()?.setItem(this.#prefix + key, raw);
    } catch {
      // 存储已满或被禁用：内存副本仍然有效。
    }
  }

  remove(key: string): void {
    this.#memory.delete(this.#prefix + key);
    this.#storage()?.removeItem(this.#prefix + key);
  }

  /** 本命名空间下的全部键（去掉前缀），用于导出与同步。 */
  keys(): string[] {
    const result = new Set<string>();
    for (const key of this.#memory.keys()) {
      if (key.startsWith(this.#prefix)) result.add(key.slice(this.#prefix.length));
    }
    const storage = this.#storage();
    if (storage) {
      for (let index = 0; index < storage.length; index++) {
        const key = storage.key(index);
        if (key?.startsWith(this.#prefix)) result.add(key.slice(this.#prefix.length));
      }
    }
    return [...result].sort();
  }

  /** 导出本命名空间的全部数据。 */
  export(): Record<string, unknown> {
    const result: Record<string, unknown> = {};
    for (const key of this.keys()) result[key] = this.get(key, null);
    return result;
  }

  /** 用一份导出数据替换本命名空间的内容。 */
  import(data: Record<string, unknown>): void {
    this.clear();
    for (const [key, value] of Object.entries(data)) this.set(key, value);
  }

  /** 清空本命名空间的全部键。 */
  clear(): void {
    const storage = this.#storage();
    if (storage) {
      const keys: string[] = [];
      for (let index = 0; index < storage.length; index++) {
        const key = storage.key(index);
        if (key?.startsWith(this.#prefix)) keys.push(key);
      }
      for (const key of keys) storage.removeItem(key);
    }
    this.#memory.clear();
  }
}
