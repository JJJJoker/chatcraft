/**
 * 渲染管线：语义与表现分离。
 *
 * 协议只规定语义（type + schema + payload），表现由接收端本地渲染器决定。
 * 匹配顺序：用户显式选择 > 插件渲染器（priority 高者先） > 通用渲染器 > fallback 文本。
 * 渲染器只读语义，不得改写 payload；需要交互时返回 card，并在 invoke 里实现动作。
 */

import type { ExtPart } from './cep';

export type RenderContext = {
  roomId: string;
  messageId: string;
  /** 整条消息只有信封、没有可见文本：说明它是纯数据消息。 */
  onlyEnvelope?: boolean;
};

export type RenderAction = {
  id: string;
  label: string;
  mutating: boolean;
};

export type RenderOutput =
  | { kind: 'text'; text: string }
  | { kind: 'json'; type: string; payload: unknown; note?: string }
  /** 插件渲染器：在 sandboxed iframe 里呈现。 */
  | { kind: 'frame'; rendererId: string; type: string; srcdoc: string; pluginId: string }
  | {
      kind: 'card';
      rendererId: string;
      type: string;
      title: string;
      lines: string[];
      actions: RenderAction[];
      /** E2EE 卡片：明文要在视图层异步解密后填入。 */
      e2ee?: { roomId: string; payload: unknown };
    }
  | { kind: 'unsupported'; type: string; reason: string }
  /** 不在时间线里占位（例如投票记录这类纯数据消息）。 */
  | { kind: 'hidden'; type: string };

export type Renderer = {
  id: string;
  pluginId: string;
  /** 处理的 type，`'*'` 表示任意。 */
  types: string[] | '*';
  priority: number;
  render(part: ExtPart, context: RenderContext): RenderOutput;
  /** card 上按钮的动作实现。 */
  invoke?(action: string, part: ExtPart, context: RenderContext): unknown | Promise<unknown>;
};

export class RendererRegistry {
  #renderers = new Map<string, Renderer>();
  /** 用户显式选择的渲染器：type → rendererId。 */
  #preferred = new Map<string, string>();

  register(renderer: Renderer): () => void {
    this.#renderers.set(renderer.id, renderer);
    return () => this.#renderers.delete(renderer.id);
  }

  /** 用户显式选择某 type 的渲染器；传 null 清除。 */
  prefer(type: string, rendererId: string | null): void {
    if (rendererId === null) this.#preferred.delete(type);
    else this.#preferred.set(type, rendererId);
  }

  get(id: string): Renderer | undefined {
    return this.#renderers.get(id);
  }

  list(): Renderer[] {
    return [...this.#renderers.values()].sort((a, b) => b.priority - a.priority);
  }

  /** 为一个 ext part 选渲染器。找不到返回 null，由调用方退到 fallback 文本。 */
  match(type: string): Renderer | null {
    const preferredId = this.#preferred.get(type);
    if (preferredId) {
      const preferred = this.#renderers.get(preferredId);
      if (preferred) return preferred;
    }
    for (const renderer of this.list()) {
      if (renderer.types === '*' || renderer.types.includes(type)) return renderer;
    }
    return null;
  }

  /** 渲染一个 ext part；无匹配渲染器时退到 fallback 文本。 */
  render(part: ExtPart, context: RenderContext): RenderOutput {
    const renderer = this.match(part.type);
    if (!renderer) {
      return { kind: 'unsupported', type: part.type, reason: 'no local renderer' };
    }
    return renderer.render(part, context);
  }

  /** 执行渲染器动作（card 上的按钮）。 */
  invoke(rendererId: string, action: string, part: ExtPart, context: RenderContext): unknown {
    const renderer = this.#renderers.get(rendererId);
    if (!renderer?.invoke) throw new Error(`[renderers] "${rendererId}" has no invoke`);
    return renderer.invoke(action, part, context);
  }
}
