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

export const APP_VERSION = '0.1.0';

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
  if (isShell || /Macintosh|Mac OS X/i.test(ua)) {
    if (/Windows/i.test(ua)) return 'windows';
    if (/Linux/i.test(ua) && !/Android/i.test(ua)) return 'linux';
    return 'macos';
  }
  if (/Windows/i.test(ua)) return 'windows';
  if (/Linux/i.test(ua)) return 'linux';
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

/** 没有 release 时退回到最新 tag（只有源码，没有安装包）。 */
async function latestTag(): Promise<ReleaseInfo | null> {
  try {
    const response = await fetch(
      `https://api.github.com/repos/${REPO.owner}/${REPO.name}/tags?per_page=1`,
      { headers: { Accept: 'application/vnd.github+json' }, credentials: 'omit' }
    );
    if (!response.ok) return null;
    const list = (await response.json()) as Record<string, unknown>[];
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
          const response = await fetch(
            `https://api.github.com/repos/${REPO.owner}/${REPO.name}/releases/latest`,
            { headers: { Accept: 'application/vnd.github+json' }, credentials: 'omit' }
          );
          if (response.status === 404) {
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
          if (!response.ok) throw new Error(`GitHub 返回 ${response.status}`);
          const data = (await response.json()) as Record<string, unknown>;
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
          state.message = error instanceof Error ? error.message : String(error);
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
