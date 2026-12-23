/**
 * CEP v1：ChatCraft 可扩展通信协议的信封编解码。
 *
 * 承载于 Chatto 消息体的 fenced block 中：
 *
 *     可见的 fallback 文本
 *     ```chatcraft
 *     {"v":1,"type":"com.example.poll","schema":"…","payload":{…}}
 *     ```
 *
 * 协议只规定语义，表现由接收端本地渲染器决定。
 * 块外必须有人类可读的 fallback 文本——纯文本客户端、推送、服务端搜索都靠它。
 */

export const CEP_VERSION = 1;
export const CEP_FENCE = 'chatcraft';

export type TextPart = { kind: 'text'; text: string };
export type ExtPart = {
  kind: 'ext';
  v: number;
  type: string;
  schema?: string;
  payload: unknown;
  /** 原始 JSON 文本，解析失败或用于诊断时保留。 */
  source: string;
};
export type MessagePart = TextPart | ExtPart;

const FENCE_RE = /^```chatcraft[ \t]*\r?\n([\s\S]*?)\r?\n```[ \t]*$/gm;

/** 把 wire 上的消息体解析为 parts[]。无法解析的信封按原文保留为文本。 */
export function parseBody(body: string | null | undefined): MessagePart[] {
  if (!body) return [];
  const parts: MessagePart[] = [];
  let cursor = 0;
  for (const match of body.matchAll(FENCE_RE)) {
    const start = match.index ?? 0;
    pushText(parts, body.slice(cursor, start));
    const source = match[1];
    parts.push(parseEnvelope(source) ?? { kind: 'text', text: match[0] });
    cursor = start + match[0].length;
  }
  pushText(parts, body.slice(cursor));
  return parts;
}

function pushText(parts: MessagePart[], raw: string): void {
  if (!raw.trim()) return;
  parts.push({ kind: 'text', text: raw.replace(/^\n+|\n+$/g, '') });
}

function parseEnvelope(source: string): ExtPart | null {
  try {
    const value: unknown = JSON.parse(source);
    if (!value || typeof value !== 'object') return null;
    const envelope = value as Record<string, unknown>;
    if (typeof envelope.type !== 'string' || envelope.type === '') return null;
    return {
      kind: 'ext',
      v: typeof envelope.v === 'number' ? envelope.v : CEP_VERSION,
      type: envelope.type,
      schema: typeof envelope.schema === 'string' ? envelope.schema : undefined,
      payload: envelope.payload ?? null,
      source
    };
  } catch {
    return null;
  }
}

/** 编码：可见文本 + 可选信封。 */
export function encodeBody(text: string, ext?: { type: string; schema?: string; payload: unknown }): string {
  if (!ext) return text;
  const envelope: Record<string, unknown> = { v: CEP_VERSION, type: ext.type };
  if (ext.schema) envelope.schema = ext.schema;
  envelope.payload = ext.payload;
  const block = `\`\`\`${CEP_FENCE}\n${JSON.stringify(envelope)}\n\`\`\``;
  return text.trim() ? `${text}\n\n${block}` : block;
}

/** 可见文本（fallback）：只取文本 part，供通知、搜索、未装插件的客户端使用。 */
export function visibleText(parts: MessagePart[]): string {
  return parts
    .filter((part): part is TextPart => part.kind === 'text')
    .map((part) => part.text)
    .join('\n')
    .trim();
}
