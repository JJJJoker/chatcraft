/**
 * 会话状态：登录、登出、当前服务器。
 *
 * 界面状态（当前 tab、当前会话、对话框）在 kernel/ui.svelte.ts，
 * 这里的 session 只管认证。server 用 $state.raw 保存：Chatto 的 store 带私有字段与
 * 响应式结构，不能被 Svelte 的深层代理包起来。
 */

import type { Server } from '@chatto/client';
import { friendOf, setFriendRoom } from './contacts.svelte';
import { exportContacts, importContacts, onContactsChange } from './contacts.svelte';
import { kernel } from './kernel/instance';
import { ui } from './kernel/ui.svelte';
import type { ContactsService } from './plugins/contacts';
import type { Transport } from './plugins/transport-chatto';
import { clearRoomPrefs, exportRoomPrefs, importRoomPrefs, initRoomPrefs, onRoomPrefsChange } from './kernel/room-prefs.svelte';
import { e2ee } from './kernel/e2ee.svelte';
import { setViewerIdForNames } from './kernel/display-name';

type Status = 'loading' | 'signed-out' | 'signed-in';

export const session = $state<{ status: Status; error: string | null }>({
  status: 'loading',
  error: null
});

let server = $state.raw<Server | null>(null);

/** 当前连接。导出函数而不是变量：Svelte 不允许导出被重新赋值的 $state。 */
export function currentServer(): Server | null {
  return server;
}

function transport(): Transport {
  return kernel.services.resolve<Transport>('transport');
}

function contacts(): ContactsService {
  return kernel.services.resolve<ContactsService>('contacts');
}

/** 接入一个已认证的服务器：挂上好友库，进入主界面。 */
export function adoptServer(next: Server): void {
  server = next;
  contacts().attach(next);
  initRoomPrefs(kernel.storage(`room-prefs:${next.viewerId ?? next.serverId}`));
  setViewerIdForNames(next.viewerId ?? '');
  kernel.pluginHost.attach(kernel.storage(`plugins:${next.viewerId ?? next.serverId}`));
  session.status = 'signed-in';
  session.error = null;
  void startSync(next);
}

/**
 * 账号同步：把插件安装记录、主题设置、插件数据放到「与自己的私聊」里，
 * 换设备登录同一账号即可恢复。
 */
async function startSync(next: Server): Promise<void> {
  const accountStore = kernel.storage(`sync:${next.viewerId ?? next.serverId}`);
  await kernel.sync.attach(next, accountStore, {
    collect: () => ({
      plugins: kernel.pluginHost.exportInstalled(),
      theme: kernel.theme.overrides(),
      pluginData: kernel.pluginHost.exportData(),
      contacts: exportContacts(),
      roomPrefs: exportRoomPrefs(),
      // 加密身份随账号走：换设备输口令即可解开历史。
      ...(e2ee.exportIdentity() ? { e2eeIdentity: e2ee.exportIdentity() } : {})
    }),
    apply: async (payload) => {
      kernel.pluginHost.importInstalled(
        payload.plugins as Parameters<typeof kernel.pluginHost.importInstalled>[0],
        payload.pluginData ?? {}
      );
      kernel.theme.replaceOverrides(payload.theme ?? {});
      if (payload.contacts) {
        importContacts(payload.contacts as Parameters<typeof importContacts>[0]);
      }
      if (payload.roomPrefs) {
        importRoomPrefs(payload.roomPrefs as Parameters<typeof importRoomPrefs>[0]);
      }
      if (payload.e2eeIdentity) {
        e2ee.importIdentity(payload.e2eeIdentity as Parameters<typeof e2ee.importIdentity>[0]);
      }
    }
  });
  // 本地任何改动都推一次（防抖在 sync 内部）。
  kernel.pluginHost.onChange(() => kernel.sync.schedulePush());
  kernel.theme.onChange(() => kernel.sync.schedulePush());
  onContactsChange(() => kernel.sync.schedulePush());
  onRoomPrefsChange(() => kernel.sync.schedulePush());
  e2ee.onChange(() => kernel.sync.schedulePush());
  // 身份的云端读写：读走已拉取的快照，写触发一次推送。
  e2ee.bindPersistence(
    async () => kernel.sync.remoteE2eeIdentity(),
    async () => {
      await kernel.sync.push();
    }
  );
  // 同步 attach 内部会 pull 远端快照；之后再把身份挂上，
  // 这样换设备时能从快照里取到被口令包裹的私钥。
  await e2ee.attach(next.viewerId ?? '');
}

export async function restore(): Promise<void> {
  session.status = 'loading';
  session.error = null;
  try {
    const restored = await transport().restore();
    if (restored) {
      adoptServer(restored);
    } else {
      session.status = 'signed-out';
    }
  } catch (error) {
    server = null;
    session.status = 'signed-out';
    session.error = error instanceof Error ? error.message : String(error);
  }
}

export async function signIn(serverUrl: string, login: string, password: string): Promise<void> {
  session.status = 'loading';
  session.error = null;
  try {
    adoptServer(await transport().signIn({ serverUrl, login, password }));
  } catch (error) {
    server = null;
    session.status = 'signed-out';
    session.error = error instanceof Error ? error.message : String(error);
  }
}

export function signOut(): void {
  transport().signOut();
  contacts().detach();
  kernel.pluginHost.onChange(null);
  kernel.theme.onChange(null);
  onContactsChange(null);
  onRoomPrefsChange(null);
  clearRoomPrefs();
  e2ee.detach();
  kernel.sync.detach();
  kernel.pluginHost.detach();
  server = null;
  resetUi();
  session.status = 'signed-out';
}

export function resetUi(): void {
  ui.authMode = 'login';
  ui.activeTab = 'core.tab.rooms';
  ui.currentRoomId = null;
  ui.dialog = null;
  ui.roomSide = false;
  ui.settings = false;
  ui.settingsTab = 'general';
}

export function openRoom(roomId: string): void {
  kernel.call('rooms.open', [roomId]);
}

/** 打开与某人的私聊。 */
export async function openDirectMessage(userId: string): Promise<void> {
  const active = server;
  if (!active) return;
  const known = friendOf(userId)?.dmRoomId;
  if (known) {
    ui.activeTab = 'core.tab.rooms';
    openRoom(known);
    return;
  }
  const room = (await kernel.call('rooms.startDM', [active, [userId]])) as { id: string } | null;
  if (!room) throw new Error('无法发起私聊');
  setFriendRoom(userId, room.id);
  ui.activeTab = 'core.tab.rooms';
  openRoom(room.id);
}
