/**
 * 官方插件市场客户端：浏览索引、下载包、校验完整性、交给插件宿主安装。
 *
 * 市场只读。下载后先按同样规则重算 sha256，不一致就拒绝安装。
 */

import type { PluginManifest } from './plugin-host.svelte';

export type MarketEntry = {
  id: string;
  name: string;
  version: string;
  description: string;
  author: string;
  permissions: string[];
  tags: string[];
  official: boolean;
  sha256: string;
  size: number;
  download: string;
};

export type MarketIndex = {
  format: string;
  generatedAt?: string;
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
