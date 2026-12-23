/**
 * 界面状态：当前 tab、当前会话、打开的对话框等。
 *
 * 放在内核而不是某个组件里，插件与 automation 都能读写。
 */

export const ui = $state<{
  /** 登录页显示哪个表单。 */
  authMode: 'login' | 'register';
  /** 侧边栏当前 tab 的模块 id。 */
  activeTab: string;
  /** 当前会话的房间 id。 */
  currentRoomId: string | null;
  /** 打开的对话框模块 id。 */
  dialog: string | null;
  /** 群管理面板是否展开。 */
  roomSide: boolean;
  /** 设置页是否打开（盖在主区上）。 */
  settings: boolean;
  /** 设置页当前 tab。 */
  settingsTab: 'profile' | 'general' | 'client' | 'market' | 'plugins' | 'advanced';
  /** 消息搜索面板是否打开。 */
  searchOpen: boolean;
  /** 窄屏（手机）下当前显示哪一栏：会话列表还是聊天内容。 */
  mobilePane: 'list' | 'chat';
}>({
  authMode: 'login',
  activeTab: 'core.tab.rooms',
  currentRoomId: null,
  dialog: null,
  roomSide: false,
  settings: false,
  settingsTab: 'general',
  searchOpen: false,
  mobilePane: 'list'
});

export type UiState = typeof ui;
