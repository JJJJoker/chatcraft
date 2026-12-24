/**
 * 能力（capability）：插件的授信范围。
 *
 * 插件只能做 manifest 里声明、并且用户明确授权过的事。
 * 每次调用都在 RPC 网关逐次校验，并写审计事件。
 * 底层的驱动与通信协议不在能力表里——插件没有任何途径接触它们。
 */

export type CapabilityId =
  | 'ui.modules'
  | 'ui.layout'
  | 'ui.renderers'
  | 'ui.theme'
  | 'ui.automation'
  | 'messages.read'
  | 'messages.send'
  | 'rooms.read'
  | 'rooms.manage'
  | 'contacts.read'
  | 'storage'
  | 'notify'
  | 'calls'
  | 'localdata';

export type CapabilityInfo = {
  label: string;
  description: string;
  risk: 'low' | 'medium' | 'high';
};

export const CAPABILITIES: Record<CapabilityId, CapabilityInfo> = {
  'ui.modules': {
    label: '增删改界面模块',
    description: '新增、覆盖、装饰、移动、隐藏界面模块（包括新增 tab）',
    risk: 'medium'
  },
  'ui.layout': {
    label: '调整模块尺寸与位置',
    description: '改模块的宽高、间距、叠放顺序，以及把它挪到别的槽位',
    risk: 'medium'
  },
  'ui.renderers': {
    label: '自定义消息呈现',
    description: '为指定类型的消息提供自己的呈现方式',
    risk: 'medium'
  },
  'ui.theme': {
    label: '修改主题样式',
    description: '贡献或修改主题变量',
    risk: 'low'
  },
  'ui.automation': {
    label: '注册自动化节点',
    description: '把自己的界面部件暴露给自动化与 AI',
    risk: 'low'
  },
  calls: {
    label: '音视频通话',
    description: '发起/加入通话、开关麦克风摄像头、读参与者状态。能听到看到通话内容',
    risk: 'high'
  },
  'messages.read': {
    label: '读取消息',
    description: '订阅消息事件、读取会话内容',
    risk: 'high'
  },
  'messages.send': {
    label: '发送消息',
    description: '向会话发送消息',
    risk: 'high'
  },
  'rooms.read': {
    label: '读取会话与成员',
    description: '订阅房间事件、读取会话与成员列表',
    risk: 'medium'
  },
  'rooms.manage': {
    label: '管理会话',
    description: '建群、改群名、邀请与移除成员',
    risk: 'high'
  },
  'contacts.read': {
    label: '读取好友',
    description: '订阅好友事件、读取好友列表',
    risk: 'medium'
  },
  storage: {
    label: '本地存储',
    description: '读写插件自己的本地存储空间',
    risk: 'low'
  },
  notify: {
    label: '发送通知',
    description: '弹桌面通知（页面不在前台时）；不能读通知内容',
    risk: 'low'
  },
  localdata: {
    label: '本地文件目录',
    description: '在用户明确授权过的目录内读写文件（仅客户端可用）。不能自行选路径，只能请求用户选择',
    risk: 'high'
  }
};

export const CAPABILITY_IDS = Object.keys(CAPABILITIES) as CapabilityId[];

export function isCapability(value: unknown): value is CapabilityId {
  return typeof value === 'string' && value in CAPABILITIES;
}

/** 服务调用 → 需要的能力。未登记的调用一律拒绝。 */
const CALL_CAPABILITIES: Record<string, CapabilityId> = {
  'messages.send': 'messages.send',
  'messages.history': 'messages.read',
  'rooms.open': 'rooms.read',
  'rooms.list': 'rooms.read',
  'rooms.details': 'rooms.read',
  'rooms.members': 'rooms.read',
  'rooms.directory': 'rooms.read',
  'rooms.groups': 'rooms.read',
  'rooms.searchUsers': 'contacts.read',
  'rooms.userByLogin': 'contacts.read',
  'rooms.create': 'rooms.manage',
  'rooms.update': 'rooms.manage',
  'rooms.join': 'rooms.manage',
  'rooms.leave': 'rooms.manage',
  'rooms.addMember': 'rooms.manage',
  'rooms.removeMember': 'rooms.manage',
  'rooms.startDM': 'messages.send',
  'contacts.search': 'contacts.read',
  'notifications.notify': 'notify',
  'localdata.isAvailable': 'localdata',
  'localdata.list': 'localdata',
  'localdata.request': 'localdata',
  'localdata.revoke': 'localdata',
  'localdata.check': 'localdata',
  'localdata.write': 'localdata',
  'localdata.read': 'localdata',
  'localdata.writeJson': 'localdata',
  'localdata.readJson': 'localdata',
  'localdata.listFiles': 'localdata',
  'localdata.remove': 'localdata'
};

export function capabilityForCall(target: string): CapabilityId | null {
  return CALL_CAPABILITIES[target] ?? null;
}

/** 事件订阅 → 需要的能力。未登记的事件一律不推送。 */
const EVENT_CAPABILITIES: Record<string, CapabilityId> = {
  'message.received': 'messages.read',
  'message.send.requested': 'messages.read',
  'message.sent': 'messages.read',
  'room.opened': 'rooms.read',
  'room.created': 'rooms.read',
  'room.updated': 'rooms.read',
  'room.joined': 'rooms.read',
  'room.left': 'rooms.read',
  'room.member-added': 'rooms.read',
  'room.member-removed': 'rooms.read',
  'contacts.changed': 'contacts.read',
  'session.signed-in': 'rooms.read',
  'session.signed-out': 'rooms.read',
  'attachment.uploaded': 'messages.read',
  'reaction.added': 'messages.read',
  'reaction.removed': 'messages.read',
  'search.performed': 'messages.read',
  'localdata.granted': 'localdata',
  'localdata.revoked': 'localdata'
};

export function capabilityForEvent(type: string): CapabilityId | null {
  return EVENT_CAPABILITIES[type] ?? null;
}
