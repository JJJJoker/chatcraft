/**
 * 群可见性：公开 / 私密 / 隐秘三级。
 *
 * Chatto 没有「可见性」字段，但它的权限系统支持**房间级**决策，
 * 用两个权限就能表达三级：
 *
 * | 级别 | room.list | room.join | 效果 |
 * |---|---|---|---|
 * | 公开 public | ALLOW | ALLOW | 目录里人人可见、可直接加入 |
 * | 私密 private | DENY | ALLOW | 目录里隐藏；知道群号才能加入 |
 * | 隐秘 secret | DENY | DENY | 目录里隐藏；只有受邀/被拉才能进 |
 *
 * 成员不受这些限制影响——服务端对成员单独放行，所以已在群里的人照常收发。
 *
 * 【安全】管理权只授到**房间**作用域。给分组授 room.manage 会让任何普通用户
 * 改掉整个分组的权限（实测可让全服群消失），绝不能那么做。
 */

import type { Server } from '@chatto/client';
import { PermissionDecision } from '../../node_modules/@chatto/client/api-types/src/chatto/admin/v1/permissions_pb.js';

export type RoomVisibility = 'public' | 'private' | 'secret';

export const VISIBILITY_LABELS: Record<RoomVisibility, string> = {
  public: '公开群',
  private: '私人群',
  secret: '隐秘群'
};

export const VISIBILITY_HINTS: Record<RoomVisibility, string> = {
  public: '所有人都能在「发现群」里看到并加入',
  private: '不出现在列表里，凭群号或邀请链接加入',
  secret: '不出现在列表里，只有受邀成员能进入'
};

const DECISION = {
  allow: PermissionDecision.ALLOW,
  deny: PermissionDecision.DENY,
  none: PermissionDecision.NONE
} as const;


/** 每个级别对应的两条权限决策。 */
const MATRIX: Record<RoomVisibility, { list: PermissionDecision; join: PermissionDecision }> = {
  public: { list: DECISION.none, join: DECISION.none },
  private: { list: DECISION.deny, join: DECISION.allow },
  secret: { list: DECISION.deny, join: DECISION.deny }
};

/** 枚举到 wire 字符串。 */
const WIRE: Record<number, string> = {
  [PermissionDecision.ALLOW]: 'PERMISSION_DECISION_ALLOW',
  [PermissionDecision.DENY]: 'PERMISSION_DECISION_DENY',
  [PermissionDecision.NONE]: 'PERMISSION_DECISION_NONE'
};

/**
 * 写权限走网关代理。
 *
 * 普通用户没有 room.manage，直接调 AdminPermissionService 会被拒。
 * 而给 everyone 授组级 room.manage 是严重漏洞（任何人都能改全服权限）。
 * 所以由网关校验「调用者是该群成员」后，用服务端凭据代为设置房间级权限。
 */
async function setPermission(
  server: Server,
  roomId: string,
  permission: string,
  decision: PermissionDecision,
  bootstrap = false
): Promise<void> {
  const config = server.connection.apiConfig;
  // 优先用续期接口拿最新 token，避免过期。
  const token =
    (config.renewBearerToken ? await config.renewBearerToken(false) : null) ??
    config.bearerToken ??
    '';
  const response = await fetch('/chatcraft-api/room-permission', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    body: JSON.stringify({ roomId, permission, decision: WIRE[decision], ...(bootstrap ? { bootstrap: true } : {}) })
  });
  if (!response.ok) {
    let message = `权限服务返回 ${response.status}`;
    try {
      const data = (await response.json()) as { error?: string };
      if (data?.error) message = data.error;
    } catch {
      // 保留默认文案
    }
    throw new Error(message);
  }
}

/**
 * 建群后把管理权授给这个房间，让群主能改自己群的设置与可见性。
 * 只授房间作用域——群主拿不到分组或实例级的任何权力。
 */
export async function grantRoomOwnership(server: Server, roomId: string): Promise<void> {
  for (const permission of ['room.manage', 'room.invite', 'room.remove-member']) {
    try {
      // bootstrap=true：按**用户**授给创建者本人，不碰 everyone 角色。
      // 授给角色会让所有成员都拿到管理权——那是越权漏洞。
      await setPermission(server, roomId, permission, DECISION.allow, true);
    } catch (error) {
      // 授权失败不该让建群整体失败；群仍然可用，只是不能改设置。
      console.warn('[visibility] grant failed', permission, error);
    }
  }
}

/** 设置群可见性。需要该房间的 room.manage。 */
export async function setVisibility(
  server: Server,
  roomId: string,
  visibility: RoomVisibility
): Promise<void> {
  const target = MATRIX[visibility];
  await setPermission(server, roomId, 'room.list', target.list);
  await setPermission(server, roomId, 'room.join', target.join);
}

/**
 * 读当前可见性。读不到决策时按「公开」处理——那是默认状态。
 */
export async function getVisibility(server: Server, roomId: string): Promise<RoomVisibility> {
  try {
    const config = server.connection.apiConfig;
    const token =
      (config.renewBearerToken ? await config.renewBearerToken(false) : null) ??
      config.bearerToken ??
      '';
    const response = await fetch(
      `/chatcraft-api/room-permission?roomId=${encodeURIComponent(roomId)}`,
      { headers: token ? { Authorization: `Bearer ${token}` } : {} }
    );
    if (!response.ok) return 'public';
    const data = (await response.json()) as { visibility?: RoomVisibility };
    return data.visibility ?? 'public';
  } catch {
    return 'public';
  }
}
