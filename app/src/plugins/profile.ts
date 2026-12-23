/**
 * profile：个人资料与头像。
 *
 * 昵称、简介、头像都是服务端账号数据（不是本地设置），改完所有设备可见。
 * 头像走 UserService.UploadAvatar，服务端存为资产并给出签名 URL。
 */

import type { Server } from '@chatto/client';
import { createUserAPI } from '@chatto/client/api/users';
import { createAccountAPI } from '@chatto/client/api/account';
import type { Plugin } from '../kernel/plugins';

export type ProfileInput = {
  displayName?: string;
  bio?: string;
};

export type ProfileService = {
  /** 当前账号的资料快照。 */
  me(server: Server): {
    id: string;
    login: string;
    displayName: string;
    bio: string;
    avatarUrl: string | null;
  } | null;
  /** 改昵称 / 简介。 */
  update(server: Server, input: ProfileInput): Promise<void>;
  /** 上传头像（浏览器 File）。 */
  uploadAvatar(server: Server, file: File): Promise<void>;
  /** 移除头像。 */
  removeAvatar(server: Server): Promise<void>;
  /** 任意用户的头像与显示名（消息列表用）。 */
  avatarOf(server: Server, userId: string): string | null;
  /**
   * 改密码。必须带当前密码——服务端据此校验，防止会话被劫持后直接改密。
   *
   * 注意：Chatto 改密后会吊销**所有**会话（含当前设备），旧 token 立即 401。
   * 所以调用方成功后必须用新密码重新登录，不能继续用旧连接。
   */
  changePassword(server: Server, currentPassword: string, nextPassword: string): Promise<void>;
};

/** 密码强度下限：与注册保持一致。 */
export const PASSWORD_MIN = 8;

/** 本地预检，返回错误文案；通过则 null。 */
export function passwordRejection(
  current: string,
  next: string,
  confirm: string
): string | null {
  if (!current) return '请输入当前密码';
  if (next.length < PASSWORD_MIN) return `新密码至少 ${PASSWORD_MIN} 位`;
  if (next !== confirm) return '两次输入的新密码不一致';
  if (next === current) return '新密码不能和当前密码相同';
  return null;
}

/** 头像文件预检：只收图片，限制大小以免上传超时。 */
export const AVATAR_MAX_BYTES = 8 * 1024 * 1024;

export function avatarRejection(file: { type: string; size: number }): string | null {
  if (!file.type.startsWith('image/')) return '头像必须是图片';
  if (file.size > AVATAR_MAX_BYTES) return '头像不能超过 8 MB';
  return null;
}

export const profile: Plugin = {
  manifest: { id: 'profile', version: '0.1.0' },
  setup({ kernel, provide }) {
    const api = (server: Server) => createUserAPI(server.connection.apiConfig);

    provide('profile', {
      me(server: Server) {
        const userId = server.viewerId;
        if (!userId) return null;
        // currentUser 是登录时的快照，改完资料不会自动更新；
        // projection.users 由 realtime 驱动，是最新的公开资料。两者合并。
        const viewer = server.viewerUser;
        const live = server.projection.users.view(userId);
        return {
          id: userId,
          login: live?.login ?? viewer?.login ?? '',
          displayName: live?.displayName ?? viewer?.displayName ?? '',
          bio: live?.bio ?? viewer?.bio ?? '',
          avatarUrl: live?.avatarUrl ?? viewer?.avatarUrl ?? null
        };
      },
      async update(server: Server, input: ProfileInput) {
        const userId = server.viewerId;
        if (!userId) throw new Error('尚未登录');
        const patch: ProfileInput = {};
        if (input.displayName !== undefined) {
          const name = input.displayName.trim();
          if (!name) throw new Error('昵称不能为空');
          if (name.length > 64) throw new Error('昵称最多 64 个字');
          patch.displayName = name;
        }
        if (input.bio !== undefined) patch.bio = input.bio.slice(0, 500);
        if (Object.keys(patch).length === 0) return;
        await api(server).updateUserProfile(userId, patch);
        kernel.events.emit('profile.updated', { userId, ...patch });
      },
      async uploadAvatar(server: Server, file: File) {
        const userId = server.viewerId;
        if (!userId) throw new Error('尚未登录');
        const reason = avatarRejection(file);
        if (reason) throw new Error(reason);
        await api(server).uploadAvatar(userId, file);
        kernel.events.emit('profile.avatar-changed', { userId });
      },
      async removeAvatar(server: Server) {
        const userId = server.viewerId;
        if (!userId) throw new Error('尚未登录');
        await api(server).deleteAvatar(userId);
        kernel.events.emit('profile.avatar-changed', { userId });
      },
      avatarOf(server: Server, userId: string) {
        // 用户资料在投影里（消息与成员读取时自动 hydrate）。
        return server.projection.users.view(userId)?.avatarUrl ?? null;
      },
      async changePassword(server: Server, currentPassword: string, nextPassword: string) {
        if (!server.viewerId) throw new Error('尚未登录');
        if (!currentPassword) throw new Error('请输入当前密码');
        if (nextPassword.length < PASSWORD_MIN) {
          throw new Error(`新密码至少 ${PASSWORD_MIN} 位`);
        }
        // 改密成功会立刻吊销所有会话，SDK 把随后的响应当成「隐私重置」丢弃，
        // 于是明明成功却抛 canceled。这里直接发 RPC，自己判断结果。
        const config = server.connection.apiConfig;
        const token =
          (config.renewBearerToken ? await config.renewBearerToken(false) : null) ??
          config.bearerToken ??
          '';
        const response = await fetch(
          `${config.baseUrl}/chatto.api.v1.MyAccountService/ChangePassword`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(token ? { Authorization: `Bearer ${token}` } : {})
            },
            body: JSON.stringify({ password: nextPassword, currentPassword })
          }
        );
        if (!response.ok) {
          let raw = '';
          try {
            const data = (await response.json()) as { message?: string; code?: string };
            raw = `${data?.code ?? ''} ${data?.message ?? ''}`;
          } catch {
            raw = `HTTP ${response.status}`;
          }
          if (/unauthenticated|invalid.*credential|password|permission_denied|unauthorized/i.test(raw)) {
            throw new Error('当前密码不正确');
          }
          if (/failed_precondition|too.*short|invalid_argument/i.test(raw)) {
            throw new Error(`新密码不符合要求（至少 ${PASSWORD_MIN} 位）`);
          }
          throw new Error(raw.trim() || `修改失败（${response.status}）`);
        }
        kernel.events.emit('profile.password-changed', { userId: server.viewerId });
      }
    } satisfies ProfileService);
  }
};
