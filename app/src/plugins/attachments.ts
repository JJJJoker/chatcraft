/**
 * attachments：附件上传与读取。
 *
 * 上传走 SDK 的分块校验通道（createAssetUploadAPI），拿到 assetId 后
 * 随消息一起提交（CreateMessageRequest.attachmentAssetIds）。
 * 展示用时间线里的签名 URL，过期前刷新。
 */

import type { Server } from '@chatto/client';
import { createAssetUploadAPI } from '@chatto/client/api/assetUploads';
import {
  attachmentUploadRejection,
  MAX_MESSAGE_ATTACHMENTS,
  type AttachmentUploadLimits
} from '@chatto/client/util/attachmentUpload';
import type { Plugin } from '../kernel/plugins';

export type UploadedAttachment = {
  assetId: string;
  filename: string;
  contentType: string;
  size: number;
  width: number;
  height: number;
};

export type AttachmentsService = {
  /** 单条消息最多能带几个附件。 */
  readonly maxPerMessage: number;
  /** 上传一个文件，返回可随消息提交的 assetId。 */
  upload(
    server: Server,
    roomId: string,
    file: File,
    onProgress?: (done: number, total: number) => void
  ): Promise<UploadedAttachment>;
  /** 读附件内容（下载用）。 */
  read(server: Server, roomId: string, attachmentId: string): Promise<{ filename: string; contentType: string; data: Uint8Array }>;
  /** 本地预检：太大或视频未开启时给出原因。 */
  reject(file: { type: string; size: number }, limits: AttachmentUploadLimits): string | null;
};

const REJECT_TEXT: Record<string, string> = {
  too_large: '文件超过服务器允许的大小',
  video_disabled: '服务器未开启视频处理'
};

export const attachments: Plugin = {
  manifest: { id: 'attachments', version: '0.1.0' },
  setup({ kernel, provide }) {
    provide('attachments', {
      maxPerMessage: MAX_MESSAGE_ATTACHMENTS,
      async upload(server: Server, roomId: string, file: File, onProgress) {
        const api = createAssetUploadAPI(server.connection.apiConfig);
        const uploaded = await api.uploadAttachment({ roomId, file, onProgress });
        const result: UploadedAttachment = {
          assetId: uploaded.assetId,
          filename: uploaded.filename,
          contentType: uploaded.contentType,
          size: Number(uploaded.size),
          width: uploaded.width,
          height: uploaded.height
        };
        kernel.events.emit('attachment.uploaded', { roomId, assetId: result.assetId, filename: result.filename });
        return result;
      },
      async read(server: Server, roomId: string, attachmentId: string) {
        const content = await server.readAttachment({ roomId, attachmentId });
        return { filename: content.filename, contentType: content.contentType, data: content.data };
      },
      reject(file, limits) {
        const reason = attachmentUploadRejection(file, limits);
        return reason ? (REJECT_TEXT[reason] ?? reason) : null;
      }
    } satisfies AttachmentsService);
  }
};
