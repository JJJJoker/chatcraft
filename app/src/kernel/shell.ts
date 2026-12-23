/**
 * 客户端外壳桥：把 Tauri 的原生能力接进内核。
 *
 * web 与客户端跑同一份前端，差异只在这里：
 * - web：`available()` 为 false，通知走浏览器 Notification / Web Push。
 * - 客户端：可用原生通知、Dock/任务栏角标、托盘常驻、开机自启、本地文件目录。
 *
 * 调用方式统一走 `window.__TAURI_INTERNALS__.invoke`，不引入额外 npm 依赖。
 */

export type ShellInfo = {
  kind: 'tauri';
  platform: string;
  arch: string;
  capabilities: string[];
};

export type GrantedDir = {
  label: string;
  path: string;
  granted_at: number;
};

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;

function invoker(): Invoke | null {
  if (typeof window === 'undefined') return null;
  const internals = (window as unknown as {
    __TAURI_INTERNALS__?: { invoke?: Invoke };
  }).__TAURI_INTERNALS__;
  return typeof internals?.invoke === 'function' ? internals.invoke.bind(internals) : null;
}

/** 是否跑在客户端壳里。 */
export function isShell(): boolean {
  return invoker() !== null;
}

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const invoke = invoker();
  if (!invoke) throw new Error('这个能力只在客户端里可用');
  return invoke<T>(command, args);
}

export const shell = {
  available: isShell,

  info(): Promise<ShellInfo> {
    return call<ShellInfo>('shell_info');
  },

  // ---------- 原生通知与常驻 ----------

  /** 系统通知：窗口隐藏或在后台也能弹。 */
  notify(title: string, body: string, roomId?: string): Promise<void> {
    return call<void>('native_notify', { title, body, roomId: roomId ?? null });
  },

  /** Dock / 任务栏角标未读数。0 表示清除。 */
  setBadge(count: number): Promise<void> {
    return call<void>('set_badge', { count });
  },

  focusWindow(): Promise<void> {
    return call<void>('focus_window');
  },

  getMinimizeToTray(): Promise<boolean> {
    return call<boolean>('get_minimize_to_tray');
  },

  setMinimizeToTray(enabled: boolean): Promise<boolean> {
    return call<boolean>('set_minimize_to_tray', { enabled });
  },

  /** 开机自启（走 autostart 插件的 JS API）。 */
  async autostart(enabled: boolean): Promise<void> {
    await call<void>(enabled ? 'plugin:autostart|enable' : 'plugin:autostart|disable');
  },

  async autostartEnabled(): Promise<boolean> {
    return call<boolean>('plugin:autostart|is_enabled');
  },

  // ---------- 本地数据目录 ----------

  listDirs(): Promise<GrantedDir[]> {
    return call<GrantedDir[]>('local_dirs');
  },

  /** 弹系统目录选择框，用户自己指定路径。取消返回 null。 */
  pickDirectory(title?: string, defaultPath?: string): Promise<string | null> {
    return call<string | null>('pick_directory', { title: title ?? null, defaultPath: defaultPath ?? null });
  },

  /** 记录授权。path 必须来自 pickDirectory 的结果。 */
  grant(label: string, path: string): Promise<GrantedDir> {
    return call<GrantedDir>('grant_directory', { label, path });
  },

  revoke(label: string): Promise<void> {
    return call<void>('revoke_directory', { label });
  },

  check(label: string): Promise<GrantedDir | null> {
    return call<GrantedDir | null>('check_directory', { label });
  },

  write(label: string, relative: string, contents: string): Promise<number> {
    return call<number>('local_write', { label, relative, contents });
  },

  read(label: string, relative: string): Promise<string> {
    return call<string>('local_read', { label, relative });
  },

  list(label: string, relative: string): Promise<string[]> {
    return call<string[]>('local_list', { label, relative });
  },

  remove(label: string, relative: string): Promise<void> {
    return call<void>('local_remove', { label, relative });
  }
};
