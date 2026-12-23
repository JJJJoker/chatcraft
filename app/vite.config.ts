import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vite';
// 直接 import JSON：vite 原生支持，且不需要 @types/node。
import pkg from './package.json';

/**
 * 版本号单一来源：package.json。
 *
 * 之前 APP_VERSION 是手写常量，升版本时容易漏改，导致界面显示旧版本。
 * 现在构建时注入，改 package.json 就全端一致。
 */

export default defineConfig({
  plugins: [svelte()],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version)
  },
  server: {
    port: 5173,
    strictPort: true,
    /**
     * 开发时也走同源：附件签名 URL 由 SDK 按服务器 origin 生成，
     * 跨源会被浏览器的 ORB 拦掉（图片加载失败）。代理后与生产链路一致。
     */
    proxy: {
      '/api': { target: 'http://127.0.0.1:4000', changeOrigin: false, ws: true },
      '/auth': { target: 'http://127.0.0.1:4000', changeOrigin: false },
      '/oauth': { target: 'http://127.0.0.1:4000', changeOrigin: false },
      '/.well-known': { target: 'http://127.0.0.1:4000', changeOrigin: false },
      // 附件在 /assets/files/，头像在 /assets/server/public/，整个前缀都要代理。
      '/assets': { target: 'http://127.0.0.1:4000', changeOrigin: false },
      '/market': { target: 'http://127.0.0.1:13700', changeOrigin: false },
      '/chatcraft-api': { target: 'http://127.0.0.1:13700', changeOrigin: false }
    }
  }
});
