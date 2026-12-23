/**
 * 更新检查：从 GitHub Releases 取最新版本。
 *
 * 三端同一套逻辑：
 * - Web / PWA：比对版本号，提示刷新（Service Worker 会拿到新静态文件）。
 * - 桌面（Tauri）：给出对应平台的安装包下载链接。
 * - 移动端：PWA 走刷新；原生壳未实现，走同一份版本信息。
 *
 * 只读公开 API，不需要 token。失败不阻塞使用。
 */

import type { Plugin } from '../kernel/plugins';

/** 仓库坐标。换仓库只改这里。 */
export const REPO = { owner: 'JJJJoker', name: 'chatcraft' };

/**
 * 应用版本号。构建时由 vite 从 package.json 注入，不手写——
 * 手写常量升版本时会漏改，界面就会显示旧版本。
 */
declare const __APP_VERSION__: string;
export const APP_VERSION: string =
  typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.0.0-dev';

export type ReleaseAsset = {
  name: string;
  url: string;
  size: number;
};

export type ReleaseInfo = {
  version: string;
  tag: string;
  url: string;
  notes: string;
  publishedAt: string | null;
  assets: ReleaseAsset[];
};

export type UpdateState = {
  status: 'idle' | 'checking' | 'current' | 'available' | 'error';
  latest: ReleaseInfo | null;
  message: string | null;
  checkedAt: number | null;
};

export type UpdateService = {
  readonly state: UpdateState;
  /** 当前应用版本。 */
  readonly version: string;
  /** 查最新 release。 */
  check(): Promise<UpdateState>;
  /** 适合当前平台的安装包（没有则 null）。 */
  assetForPlatform(): ReleaseAsset | null;
  /** 当前运行形态。 */
  platform(): 'macos' | 'windows' | 'linux' | 'ios' | 'android' | 'web' | 'pwa';
};

/** 语义化版本比较：a > b 返回正数。忽略前缀 v 与预发布后缀。 */
export function compareVersions(a: string, b: string): number {
  const parse = (value: string) =>
    value
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((part) => Number.parseInt(part, 10) || 0);
  const left = parse(a);
  const right = parse(b);
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const diff = (left[index] ?? 0) - (right[index] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function detectPlatform(): ReturnType<UpdateService['platform']> {
  if (typeof window === 'undefined') return 'web';
  const protocol = window.location.protocol;
  // Tauri 壳：页面 origin 不是 http(s)
  const isShell = protocol !== 'http:' && protocol !== 'https:';
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/i.test(ua)) return 'ios';
  if (/Android/i.test(ua)) return 'android';
  // 只有真的在壳里才按操作系统分客户端。
  // 之前把 UA 里的 Macintosh 也当客户端，导致 Mac 上开网页被误判成
  // 「macOS 客户端」，进而提示下载安装包——那是错的。
  if (isShell) {
    if (/Windows/i.test(ua)) return 'windows';
    if (/Linux/i.test(ua) && !/Android/i.test(ua)) return 'linux';
    return 'macos';
  }
  // 装到主屏的 PWA
  if (window.matchMedia?.('(display-mode: standalone)').matches) return 'pwa';
  return 'web';
}

/** 按平台挑安装包：优先 dmg/msi/AppImage，其次通用压缩包。 */
function pickAsset(assets: ReleaseAsset[], platform: string): ReleaseAsset | null {
  const patterns: Record<string, RegExp[]> = {
    macos: [/\.dmg$/i, /aarch64.*\.app\.tar\.gz$/i, /\.app\.tar\.gz$/i, /macos|darwin/i],
    windows: [/\.msi$/i, /setup\.exe$/i, /\.exe$/i, /windows|win64/i],
    linux: [/\.AppImage$/i, /\.deb$/i, /\.rpm$/i, /linux/i],
    ios: [/\.ipa$/i],
    android: [/\.apk$/i]
  };
  for (const pattern of patterns[platform] ?? []) {
    const hit = assets.find((asset) => pattern.test(asset.name));
    if (hit) return hit;
  }
  return null;
}

/**
 * 带超时的 GET。GitHub API 在部分网络下偶发不可达，
 * 这里给 12 秒超时并重试一次，避免界面一直卡在「检查中」。
 */
async function getJson(url: string, attempts = 2): Promise<{ status: number; data: unknown }> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch(url, {
        headers: { Accept: 'application/vnd.github+json' },
        credentials: 'omit',
        signal: controller.signal
      });
      const data = response.ok ? await response.json() : null;
      return { status: response.status, data };
    } catch (error) {
      lastError = error;
      if (attempt < attempts - 1) await new Promise((resolve) => setTimeout(resolve, 1200));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError instanceof Error ? lastError : new Error('网络不可达');
}

/** 没有 release 时退回到最新 tag（只有源码，没有安装包）。 */
async function latestTag(): Promise<ReleaseInfo | null> {
  try {
    const { status, data } = await getJson(
      `https://api.github.com/repos/${REPO.owner}/${REPO.name}/tags?per_page=1`
    );
    if (status !== 200 || !Array.isArray(data)) return null;
    const list = data as Record<string, unknown>[];
    const first = list[0];
    if (!first?.name) return null;
    const tag = String(first.name);
    return {
      version: tag.replace(/^v/i, ''),
      tag,
      url: `https://github.com/${REPO.owner}/${REPO.name}/releases/tag/${tag}`,
      notes: '',
      publishedAt: null,
      assets: []
    };
  } catch {
    return null;
  }
}

export const updates: Plugin = {
  manifest: { id: 'updates', version: '0.1.0' },
  setup({ provide }) {
    const state: UpdateState = $state({
      status: 'idle',
      latest: null,
      message: null,
      checkedAt: null
    });

    const service: UpdateService = {
      state,
      version: APP_VERSION,
      platform: detectPlatform,
      async check() {
        state.status = 'checking';
        state.message = null;
        try {
          const { status, data: payload } = await getJson(
            `https://api.github.com/repos/${REPO.owner}/${REPO.name}/releases/latest`
          );
          if (status === 404) {
            // 还没建 release，但有 tag 也算一个版本（只打了 tag 的情况）。
            const tagged = await latestTag();
            if (!tagged) {
              state.status = 'current';
              state.latest = null;
              state.message = '还没有发布正式版本';
              state.checkedAt = Date.now();
              return state;
            }
            state.latest = tagged;
            state.checkedAt = Date.now();
            state.status = compareVersions(tagged.version, APP_VERSION) > 0 ? 'available' : 'current';
            if (state.status === 'current') state.message = '已经是最新版本';
            return state;
          }
          if (status !== 200) throw new Error(`GitHub 返回 ${status}`);
          const data = (payload ?? {}) as Record<string, unknown>;
          const info: ReleaseInfo = {
            version: String(data.tag_name ?? '').replace(/^v/i, ''),
            tag: String(data.tag_name ?? ''),
            url: String(data.html_url ?? ''),
            notes: String(data.body ?? ''),
            publishedAt: typeof data.published_at === 'string' ? data.published_at : null,
            assets: Array.isArray(data.assets)
              ? (data.assets as Record<string, unknown>[]).map((asset) => ({
                  name: String(asset.name ?? ''),
                  url: String(asset.browser_download_url ?? ''),
                  size: Number(asset.size ?? 0)
                }))
              : []
          };
          state.latest = info;
          state.checkedAt = Date.now();
          state.status = compareVersions(info.version, APP_VERSION) > 0 ? 'available' : 'current';
          return state;
        } catch (error) {
          state.status = 'error';
          const raw = error instanceof Error ? error.message : String(error);
          state.message = /fetch|abort|network|不可达/i.test(raw) ? '暂时连不上 GitHub，稍后再试或到仓库页面查看' : raw;
          state.checkedAt = Date.now();
          return state;
        }
      },
      assetForPlatform() {
        if (!state.latest) return null;
        return pickAsset(state.latest.assets, detectPlatform());
      }
    };

    provide('updates', service);
  }
};
