/**
 * 官方插件市场客户端：浏览索引、下载包、校验完整性、交给插件宿主安装。
 *
 * 市场只读。下载后先按同样规则重算 sha256，不一致就拒绝安装。
 */

import type { PluginManifest } from './plugin-host.svelte';

/** 评分汇总。 */
export type RatingSummary = {
  average: number;
  count: number;
  /** 下标 0 对应 1 星。 */
  distribution: number[];
};

export type MarketCategory = { id: string; label: string };

export type MarketComment = {
  id: string;
  userId: string;
  author: string;
  text: string;
  at: number;
};

export type MarketEntry = {
  id: string;
  name: string;
  version: string;
  description: string;
  author: string;
  publisherId?: string;
  permissions: string[];
  tags: string[];
  /** 分类：ui / tool / ai / protocol / integration / other */
  category: string;
  official: boolean;
  /** 官方插件为 true；社区插件未经审核。 */
  verified?: boolean;
  sha256: string;
  size: number;
  download: string;
  screenshots: string[];
  readme?: string;
  createdAt?: number;
  updatedAt?: number;
  rating: RatingSummary;
  installs: number;
  commentCount: number;
};

export type MarketDetail = MarketEntry & { comments: MarketComment[] };

export type UploadInput = {
  manifest: {
    id: string;
    name: string;
    version: string;
    description: string;
    permissions: string[];
    tags: string[];
  };
  category: string;
  workerCode: string;
  uiCode: string;
  readme: string;
  /** data URL 数组。 */
  screenshots: string[];
};

export type MarketIndex = {
  format: string;
  generatedAt?: string;
  categories?: MarketCategory[];
  plugins: MarketEntry[];
};

export type PluginPackage = {
  format: string;
  manifest: PluginManifest;
  workerCode: string;
  uiCode: string;
  sha256: string;
  publisher: string;
  official: boolean;
};

/** 市场基址：与页面同源（部署时经 nginx 与隧道回到本机网关）。 */
export function marketBase(): string {
  if (typeof window === 'undefined') return 'http://127.0.0.1:13700';
  const { protocol, origin, port } = window.location;
  if (protocol !== 'http:' && protocol !== 'https:') return 'https://yuntan.tth-test.top';
  if (new Set(['5173', '4173', '5174']).has(port)) return 'http://127.0.0.1:13700';
  return origin;
}

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`市场请求失败（${response.status}）`);
  return (await response.json()) as T;
}

export async function fetchIndex(): Promise<MarketIndex> {
  const index = await getJson<MarketIndex>(`${marketBase()}/market/index.json`);
  if (!Array.isArray(index.plugins)) throw new Error('市场索引格式不对');
  return index;
}

export async function fetchPackage(entry: MarketEntry): Promise<PluginPackage> {
  const pkg = await getJson<PluginPackage>(`${marketBase()}${entry.download}`);
  if (pkg.format !== 'ccplugin/1') throw new Error('插件包格式不支持');
  const digest = await packageDigest(pkg);
  if (digest !== pkg.sha256) throw new Error('插件包校验失败：内容与发布时不一致');
  if (entry.sha256 && digest !== entry.sha256) throw new Error('插件包校验失败：与索引记录不一致');
  return pkg;
}

/** 与服务端同样的规则：manifest JSON + worker + ui，换行分隔。 */
export async function packageDigest(pkg: {
  manifest: unknown;
  workerCode: string;
  uiCode: string;
}): Promise<string> {
  const text = `${JSON.stringify(pkg.manifest)}\n${pkg.workerCode}\n${pkg.uiCode}`;
  const bytes = new TextEncoder().encode(text);
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}


/** 取当前登录 token（写操作要带）。 */
async function bearer(): Promise<string> {
  const { kernel } = await import('./instance');
  const transport = kernel.services.resolve<{
    server: { connection: { apiConfig: { baseUrl: string; bearerToken: string | null; renewBearerToken?: (force: boolean) => Promise<string | null> } } } | null;
  }>('transport');
  const config = transport.server?.connection.apiConfig;
  if (!config) throw new Error('尚未登录');
  return (config.renewBearerToken ? await config.renewBearerToken(false) : null) ?? config.bearerToken ?? '';
}

async function postJson<T>(path: string, body: unknown): Promise<T> {
  const token = await bearer();
  const response = await fetch(`${marketBase()}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    body: JSON.stringify(body)
  });
  const data = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) throw new Error(data?.error ?? `请求失败（${response.status}）`);
  return data as T;
}

export async function fetchDetail(id: string): Promise<MarketDetail> {
  return getJson<MarketDetail>(`${marketBase()}/market/detail/${encodeURIComponent(id)}`);
}

export async function uploadPlugin(input: UploadInput): Promise<{ id: string; updated: boolean }> {
  return postJson('/market/upload', input);
}

export async function ratePlugin(
  pluginId: string,
  stars: number
): Promise<{ rating: RatingSummary; mine: number }> {
  return postJson('/market/rate', { pluginId, stars });
}

export async function commentPlugin(
  pluginId: string,
  text: string
): Promise<{ comment: MarketComment }> {
  return postJson('/market/comment', { pluginId, text });
}

export async function deleteComment(pluginId: string, commentId: string): Promise<void> {
  await postJson('/market/comment-delete', { pluginId, commentId });
}

/** 安装成功后报一次；同一账号同一插件服务端只计一次。 */
export async function reportInstall(pluginId: string): Promise<void> {
  try {
    await postJson('/market/install-report', { pluginId });
  } catch {
    // 统计失败不该影响安装本身。
  }
}

export async function withdrawPlugin(pluginId: string): Promise<void> {
  await postJson('/market/withdraw', { pluginId });
}

/** 截图绝对地址（索引里给的是相对路径）。 */
export function shotUrl(relative: string): string {
  return `${marketBase()}${relative}`;
}


/** id 可用性预检结果。 */
export type IdCheck = {
  available: boolean;
  reason?: string;
  owner?: string;
  ownedByYou?: boolean;
  currentVersion?: string;
};

/** 上传前先查 id 能不能用，避免填完一大张表才被拒。 */
export async function checkPluginId(id: string): Promise<IdCheck> {
  const trimmed = id.trim();
  if (!trimmed) return { available: false, reason: '请填写插件 id' };
  try {
    let token = '';
    try {
      token = await bearer();
    } catch {
      // 未登录也能查格式与占用，只是分不清是不是自己的。
    }
    const response = await fetch(
      `${marketBase()}/market/check-id?id=${encodeURIComponent(trimmed)}`,
      { headers: token ? { Authorization: `Bearer ${token}` } : {} }
    );
    if (!response.ok) return { available: false, reason: `检查失败（${response.status}）` };
    return (await response.json()) as IdCheck;
  } catch (error) {
    return { available: false, reason: error instanceof Error ? error.message : String(error) };
  }
}
