/**
 * localdata：本地数据目录服务。
 *
 * 客户端独有的能力：让用户自己指定一个目录，内核与插件往里读写文件。
 * web 上这个服务不可用（浏览器没有任意路径访问权），调用会明确报错。
 *
 * 授权模型：
 * - 每个「用途标签」（label）对应一个目录，例如 data / export / cache。
 * - 路径必须由用户在系统对话框里选定，前端不能凭空塞路径。
 * - 授权记录存在应用配置目录，重启后仍有效；用户可随时撤销。
 * - 读写只接受相对路径，且校验落在授权目录内（挡 .. 与符号链接逃逸）。
 */

import type { Plugin } from '../kernel/plugins';
import { shell, type GrantedDir } from '../kernel/shell';

export type LocalDataService = {
  /** 是否可用（只有客户端可用）。 */
  readonly available: boolean;
  /** 与 available 同义的方法形式，方便插件经 RPC 调用。 */
  isAvailable(): boolean;
  /** 已授权目录列表。 */
  list(): Promise<GrantedDir[]>;
  /**
   * 申请一个目录：弹系统选择框 → 用户确认 → 记录授权。
   * 用户取消返回 null。
   */
  request(label: string, title?: string): Promise<GrantedDir | null>;
  /** 撤销授权（不删文件）。 */
  revoke(label: string): Promise<void>;
  /** 某个用途当前是否已授权且目录仍存在。 */
  check(label: string): Promise<GrantedDir | null>;
  write(label: string, relative: string, contents: string): Promise<number>;
  read(label: string, relative: string): Promise<string>;
  /** 写 JSON（自动序列化）。 */
  writeJson(label: string, relative: string, value: unknown): Promise<number>;
  /** 读 JSON；文件不存在或损坏返回 fallback。 */
  readJson<T>(label: string, relative: string, fallback: T): Promise<T>;
  listFiles(label: string, relative?: string): Promise<string[]>;
  remove(label: string, relative: string): Promise<void>;
};

const UNAVAILABLE = '本地数据目录只在客户端里可用；网页版请用插件的本地存储';

export const localData: Plugin = {
  manifest: { id: 'localdata', version: '0.1.0' },
  setup({ kernel, provide }) {
    const requireShell = () => {
      if (!shell.available()) throw new Error(UNAVAILABLE);
    };

    const service: LocalDataService = {
      get available() {
        return shell.available();
      },
      isAvailable() {
        return shell.available();
      },
      async list() {
        if (!shell.available()) return [];
        return shell.listDirs();
      },
      async request(label: string, title?: string) {
        requireShell();
        const picked = await shell.pickDirectory(title ?? `选择「${label}」的数据目录`);
        if (!picked) return null;
        const granted = await shell.grant(label, picked);
        kernel.events.emit('localdata.granted', { label, path: granted.path });
        return granted;
      },
      async revoke(label: string) {
        requireShell();
        await shell.revoke(label);
        kernel.events.emit('localdata.revoked', { label });
      },
      async check(label: string) {
        if (!shell.available()) return null;
        return shell.check(label);
      },
      async write(label: string, relative: string, contents: string) {
        requireShell();
        return shell.write(label, relative, contents);
      },
      async read(label: string, relative: string) {
        requireShell();
        return shell.read(label, relative);
      },
      async writeJson(label: string, relative: string, value: unknown) {
        return service.write(label, relative, JSON.stringify(value, null, 2));
      },
      async readJson<T>(label: string, relative: string, fallback: T): Promise<T> {
        try {
          const text = await service.read(label, relative);
          return JSON.parse(text) as T;
        } catch {
          return fallback;
        }
      },
      async listFiles(label: string, relative = '') {
        requireShell();
        return shell.list(label, relative);
      },
      async remove(label: string, relative: string) {
        requireShell();
        await shell.remove(label, relative);
      }
    };

    provide('localdata', service);
  }
};
