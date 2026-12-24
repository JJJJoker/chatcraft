/**
 * 内核单例、官方默认插件与默认模块。
 *
 * 这些默认插件和模块都可以被覆盖、包装、装饰、禁用——它们只是默认装上的那一套。
 */

import { createKernel } from './index';
import { ui } from './ui.svelte';
import { accounts } from '../plugins/accounts';
import { attachments } from '../plugins/attachments';
import { localData } from '../plugins/localdata';
import { notifications } from '../plugins/notifications';
import { profile } from '../plugins/profile';
import { reactions } from '../plugins/reactions';
import { search } from '../plugins/search';
import { updates } from '../plugins/updates.svelte';
import { contactsPlugin } from '../plugins/contacts';
import { messages } from '../plugins/messages';
import { defaultRenderers } from '../plugins/renderers';
import { e2eePlugin } from '../plugins/e2ee';
import { calls } from '../plugins/calls.svelte';
import { rooms } from '../plugins/rooms';
import { transportChatto } from '../plugins/transport-chatto';
import { registerCoreModules } from '../ui/modules';

export const kernel = createKernel();

kernel.plugins.register(transportChatto);
kernel.plugins.register(accounts);
kernel.plugins.register(rooms);
kernel.plugins.register(messages);
kernel.plugins.register(contactsPlugin);
kernel.plugins.register(attachments);
kernel.plugins.register(reactions);
kernel.plugins.register(search);
kernel.plugins.register(profile);
kernel.plugins.register(notifications);
kernel.plugins.register(localData);
kernel.plugins.register(updates);
kernel.plugins.register(defaultRenderers);
kernel.plugins.register(e2eePlugin);
kernel.plugins.register(calls);

registerCoreModules(kernel);

// 领域事件驱动界面状态。
kernel.events.on('room.opened', (event) => {
  ui.currentRoomId = (event.payload as { roomId: string }).roomId;
  ui.roomSide = false;
  // 窄屏下打开会话就切到聊天栏；宽屏两栏并排，这个状态不影响布局。
  ui.mobilePane = 'chat';
  ui.settings = false;
});

// 自动化与 AI 的入口：语义树与调用都经同一个内核。
declare global {
  interface Window {
    __chatcraft?: typeof kernel;
    __chatcraftMarketDigest?: (pkg: { manifest: unknown; workerCode: string; uiCode: string }) => Promise<string>;
  }
}
if (typeof window !== 'undefined') {
  window.__chatcraft = kernel;
  // 包指纹算法：安装本地插件时要用同一套规则，测试也用它。
  void import('./market').then((m) => {
    window.__chatcraftMarketDigest = m.packageDigest;
  });
}
