/**
 * reactions：表情回应。
 *
 * 服务端只认「反应名」（如 thumbsup），不认 Unicode 字符本身；
 * 所以提交前用 emojiNameFromUnicode 转名，显示时用 resolveEmoji 转回字符。
 * 计数由时间线 store 经 realtime 自动更新，这里只做命令。
 */

import type { Server } from '@chatto/client';
import { createReactionAPI } from '@chatto/client/api/reactions';
import { emojiNameFromUnicode, resolveEmoji } from '@chatto/client/messaging/emojiShortcodes';
import type { Plugin } from '../kernel/plugins';

export type ReactionsService = {
  /** 常用表情，供快捷栏用。 */
  readonly quick: string[];
  /** 反应名 → 可显示字符；不认识的名字原样返回。 */
  display(name: string): string;
  add(server: Server, roomId: string, messageEventId: string, emoji: string): Promise<void>;
  remove(server: Server, roomId: string, messageEventId: string, emoji: string): Promise<void>;
  /** 已回应过就取消，没回应过就加上。emoji 传显示字符。 */
  toggle(
    server: Server,
    roomId: string,
    messageEventId: string,
    emoji: string,
    hasReacted: boolean
  ): Promise<void>;
};

/** Unicode 字符 → 服务端认的反应名。 */
function reactionName(emoji: string): string {
  const name = emojiNameFromUnicode(emoji);
  if (!name) throw new Error(`不支持的表情：${emoji}`);
  return name;
}

export const reactions: Plugin = {
  manifest: { id: 'reactions', version: '0.1.0' },
  setup({ kernel, provide }) {
    const api = (server: Server) => createReactionAPI(server.connection.apiConfig);

    const service: ReactionsService = {
      quick: ['👍', '❤️', '😂', '🎉', '😮', '😢', '🙏', '👀'],
      display(name: string) {
        const resolved = resolveEmoji(name);
        return resolved.kind === 'unicode' ? resolved.emoji : name;
      },
      async add(server, roomId, messageEventId, emoji) {
        await api(server).addReaction({ roomId, messageEventId, emoji: reactionName(emoji) });
        kernel.events.emit('reaction.added', { roomId, messageEventId, emoji });
      },
      async remove(server, roomId, messageEventId, emoji) {
        await api(server).removeReaction({ roomId, messageEventId, emoji: reactionName(emoji) });
        kernel.events.emit('reaction.removed', { roomId, messageEventId, emoji });
      },
      async toggle(server, roomId, messageEventId, emoji, hasReacted) {
        if (hasReacted) await service.remove(server, roomId, messageEventId, emoji);
        else await service.add(server, roomId, messageEventId, emoji);
      }
    };

    provide('reactions', service);
  }
};
