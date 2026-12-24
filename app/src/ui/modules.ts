/**
 * 官方默认模块。
 *
 * 整个界面就是这些模块叠出来的；插件与它们地位平等——往槽位里加模块，
 * 或覆盖、装饰、移动、隐藏已有模块。
 */

import type { Component } from 'svelte';
import type { Kernel, ModuleDefinition } from '../kernel/index';
import { ui } from '../kernel/ui.svelte';
import { currentServer } from '../session.svelte';
import AddFriendDialog from './AddFriendDialog.svelte';
import CallBar from './CallBar.svelte';
import DiscoverRoomsDialog from './DiscoverRoomsDialog.svelte';
import JoinByLink from './JoinByLink.svelte';
import Toast from './Toast.svelte';
import Composer from './Composer.svelte';
import ActionButton from './core/ActionButton.svelte';
import AuthGate from './core/AuthGate.svelte';
import Brand from './core/Brand.svelte';
import Layout from './core/Layout.svelte';
import MobileBack from './core/MobileBack.svelte';
import RoomManageToggle from './core/RoomManageToggle.svelte';
import RoomTitle from './core/RoomTitle.svelte';
import RoomView from './core/RoomView.svelte';
import SearchToggle from './core/SearchToggle.svelte';
import Sidebar from './core/Sidebar.svelte';
import Tabs from './core/Tabs.svelte';
import FriendsPanel from './FriendsPanel.svelte';
import Login from './Login.svelte';
import MessageList from './MessageList.svelte';
import NewGroupDialog from './NewGroupDialog.svelte';
import Register from './Register.svelte';
import RoomList from './RoomList.svelte';
import RoomManage from './RoomManage.svelte';
import DmEncryption from './DmEncryption.svelte';
import { isChannelRoom, isDirectRoom } from './roomTitle';
import SettingsEntry from './core/SettingsEntry.svelte';
import Advanced from './settings/Advanced.svelte';
import Client from './settings/Client.svelte';
import General from './settings/General.svelte';
import Market from './settings/Market.svelte';
import Plugins from './settings/Plugins.svelte';
import Profile from './settings/Profile.svelte';
import E2ee from './settings/E2ee.svelte';
import SearchPanel from './settings/SearchPanel.svelte';
import Settings from './settings/Settings.svelte';

export const DIALOG_ADD_FRIEND = 'core.dialog.add-friend';
export const DIALOG_NEW_GROUP = 'core.dialog.new-group';
export const DIALOG_DISCOVER = 'core.dialog.discover';
export const TAB_ROOMS = 'core.tab.rooms';
export const TAB_FRIENDS = 'core.tab.friends';

/** 模块的其他字段；props 是组件的静态参数，会合进 render。 */
type ModuleExtra = Omit<ModuleDefinition, 'id' | 'slot' | 'render'> & {
  props?: Record<string, unknown>;
};

export function registerCoreModules(kernel: Kernel): void {
  const add = (
    id: string,
    slot: string,
    component: Component<Record<string, unknown>>,
    extra: ModuleExtra = {}
  ) => {
    const { props, ...rest } = extra;
    kernel.modules.register({
      id,
      slot,
      render: { kind: 'component', component, ...(props ? { props } : {}) },
      ...rest
    });
  };

  const currentRoom = () =>
    currentServer()?.roomList.rooms.find((room) => room.id === ui.currentRoomId) ?? null;

  // 根与布局
  add('core.root', 'root', AuthGate);
  add('core.layout', 'app', Layout);
  add('core.sidebar', 'sidebar', Sidebar);
  add('core.brand', 'sidebar.header', Brand);

  // 侧边栏操作
  add('core.action.new-group', 'sidebar.actions', ActionButton, {
    order: 0,
    props: { label: '新建群', dialog: DIALOG_NEW_GROUP, automationId: 'sidebar.new-group' }
  });
  add('core.action.add-friend', 'sidebar.actions', ActionButton, {
    order: 10,
    props: { label: '加好友', dialog: DIALOG_ADD_FRIEND, automationId: 'sidebar.add-friend' }
  });
  add('core.action.discover', 'sidebar.actions', ActionButton, {
    order: 20,
    props: { label: '发现群', dialog: DIALOG_DISCOVER, automationId: 'sidebar.discover' }
  });

  // 设置入口与设置页（三个 tab 的内容也是槽位，插件可以往里加）
  add('core.settings-entry', 'sidebar.footer', SettingsEntry);
  add('core.settings', 'settings', Settings);
  add('core.settings.profile', 'settings.profile', Profile);
  add('core.settings.e2ee', 'settings.e2ee', E2ee);
  add('core.settings.general', 'settings.general', General);
  add('core.settings.client', 'settings.client', Client);
  add('core.settings.market', 'settings.market', Market);
  add('core.settings.plugins', 'settings.plugins', Plugins);
  add('core.settings.advanced', 'settings.advanced', Advanced);

  // 多 tab：tab 本身是模块
  add('core.tabs', 'sidebar.tabs', Tabs);
  add(TAB_ROOMS, 'sidebar.tab', RoomList, { title: '会话', order: 0 });
  add(TAB_FRIENDS, 'sidebar.tab', FriendsPanel, { title: '好友', order: 10 });

  // 房间
  add('core.room', 'main', RoomView);
  // 窄屏返回（宽屏由 CSS 隐藏）
  add('core.mobile-back', 'room.header', MobileBack, { order: -10 });
  add('core.callbar', 'room.body', CallBar, { order: -20 });
  add('core.room-title', 'room.header', RoomTitle);
  add('core.search-toggle', 'room.header', SearchToggle, { order: 20 });
  add('core.room-manage-toggle', 'room.header', RoomManageToggle, {
    when: () =>
      isChannelRoom(currentRoom()) ||
      isDirectRoom(currentRoom(), currentServer()?.viewerId ?? '')
  });
  add('core.message-list', 'room.body', MessageList, { order: 0 });
  add('core.composer', 'room.body', Composer, { order: 10 });
  add('core.room-manage', 'room.side', RoomManage, {
    when: () => ui.roomSide && isChannelRoom(currentRoom())
  });
  add('core.dm-encryption', 'room.side', DmEncryption, {
    when: () =>
      ui.roomSide && isDirectRoom(currentRoom(), currentServer()?.viewerId ?? '')
  });

  // 浮层：搜索面板与对话框
  add('core.search', 'overlay', SearchPanel, { when: () => ui.searchOpen });
  add(DIALOG_ADD_FRIEND, 'overlay', AddFriendDialog, { when: () => ui.dialog === DIALOG_ADD_FRIEND });
  add(DIALOG_NEW_GROUP, 'overlay', NewGroupDialog, { when: () => ui.dialog === DIALOG_NEW_GROUP });
  add(DIALOG_DISCOVER, 'overlay', DiscoverRoomsDialog, { when: () => ui.dialog === DIALOG_DISCOVER });

  // 邀请链接落地页：常驻挂载，自己判断 hash 与登录状态。
  add('core.join-by-link', 'overlay', JoinByLink, {});
  add('core.toast', 'overlay', Toast, {});

  // 登录与注册
  add('core.auth.login', 'auth.form', Login, { when: () => ui.authMode === 'login' });
  add('core.auth.register', 'auth.form', Register, { when: () => ui.authMode === 'register' });

  // 把主题 token 写到文档根。
  kernel.theme.apply();
}
