/**
 * 登录页默认的服务器地址。
 *
 * - 本地开发（vite / preview 端口）：本机 Chatto。
 * - Tauri 客户端：页面 origin 是 tauri://localhost，不是聊天服务，用公网部署地址。
 * - 公网 web：页面所在的 origin 就是入口。
 */

/** 客户端与离线场景的默认服务器。 */
export const PUBLIC_SERVER = 'https://yuntan.tth-test.top';

/**
 * 一律用页面自己的 origin：vite dev 已把 API 与附件路径代理到本机 Chatto，
 * 生产由网关合成同一入口。这样附件签名 URL 与页面同源，不会被 ORB 拦掉。
 */
export function defaultServerUrl(): string {
  if (typeof window === 'undefined') return PUBLIC_SERVER;
  const { protocol, origin } = window.location;
  // Tauri（tauri: / asset: / file:）与任何非 http(s) 壳都不能把自身 origin 当服务器。
  if (protocol !== 'http:' && protocol !== 'https:') return PUBLIC_SERVER;
  return origin;
}
