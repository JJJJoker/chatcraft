/**
 * UI 模块注册表：一切内容都是模块。
 *
 * 模块 = 一个可挂载的 UI 单元 + 挂载槽位 + 顺序。ChatCraft 的界面不是写死的组件树，
 * 而是一棵由模块叠出来的槽位树：
 *
 *   app ─ core.layout
 *         ├─ sidebar ─ core.sidebar ─ sidebar.header / sidebar.actions / sidebar.tabs / sidebar.footer
 *         │                          └─ sidebar.tab ─ core.tab.rooms / core.tab.friends（多 tab）
 *         ├─ main ─ core.room ─ room.header / room.body / room.side
 *         └─ overlay ─ core.dialog.*
 *
 * 插件加载 = 往槽位里添加模块，或对已有模块做四类修改：
 *   - 覆盖：模块声明 replaces，替换掉某个基础模块；
 *   - 装饰：decorate() 给模块加 class、局部 token、作用域 CSS；
 *   - 移动：move() 改槽位或顺序；
 *   - 隐藏：hide() / show()。
 *
 * 渲染方式三种：内置组件（Svelte）、iframe（插件沙箱 UI）、html（shadow DOM）。
 */

import type { Component } from 'svelte';
import type { AutomationRegistry } from './automation';
import type { EventBus } from './events';

/**
 * 注册表的版本号放在模块级 $state 里：组件读 resolve() 时会读它，
 * 于是注册、覆盖、装饰、移动、隐藏都会让界面重新渲染。
 */
const registryState = $state({ version: 0 });

export type ModuleRender =
  | { kind: 'component'; component: Component<Record<string, unknown>>; props?: Record<string, unknown> }
  | {
      kind: 'iframe';
      /** 插件 UI 用 srcdoc（sandboxed，不给 allow-same-origin）。 */
      url?: string;
      srcdoc?: string;
      pluginId?: string;
      title?: string;
      height?: number;
    }
  | { kind: 'html'; html: string };

export type ModuleDefinition = {
  /** 全局唯一 id，反向域名命名，例如 `com.example.poll.panel`。 */
  id: string;
  /** 标题：tab、面板等场景会显示。 */
  title?: string;
  /** 挂载槽位。 */
  slot: string;
  /** 同一槽位内的叠放顺序，小的在前。 */
  order?: number;
  render: ModuleRender;
  /** 显示条件；返回 false 时不渲染。 */
  when?: () => boolean;
  /** 覆盖的模块 id。 */
  replaces?: string[];
  /** 模块贡献的主题 token（局部覆盖，作用域到模块根节点）。 */
  tokens?: Record<string, string>;
  /** 模块根节点的附加 class。 */
  class?: string;
};

export type ModuleDecoration = {
  class?: string;
  tokens?: Record<string, string>;
  /** 作用域到该模块的 CSS，注入到文档头部。 */
  css?: string;
  hidden?: boolean;
  slot?: string;
  order?: number;
  /** 布局：尺寸与间距。值原样写进 style，只允许白名单属性（见 sanitizeLayout）。 */
  layout?: ModuleLayout;
};

/**
 * 模块布局：让插件调整大小、间距、对齐等。
 * 只接受这些属性，避免插件借 style 注入任意声明。
 */
export type ModuleLayout = {
  width?: string;
  minWidth?: string;
  maxWidth?: string;
  height?: string;
  minHeight?: string;
  maxHeight?: string;
  padding?: string;
  margin?: string;
  gap?: string;
  flexGrow?: string;
  flexBasis?: string;
  alignSelf?: string;
  justifySelf?: string;
  order?: string;
};

const LAYOUT_KEYS: Record<keyof ModuleLayout, string> = {
  width: 'width',
  minWidth: 'min-width',
  maxWidth: 'max-width',
  height: 'height',
  minHeight: 'min-height',
  maxHeight: 'max-height',
  padding: 'padding',
  margin: 'margin',
  gap: 'gap',
  flexGrow: 'flex-grow',
  flexBasis: 'flex-basis',
  alignSelf: 'align-self',
  justifySelf: 'justify-self',
  order: 'order'
};

/** 把布局对象转成 style 文本；非法值（含分号、url、expression 等）一律丢弃。 */
export function layoutStyle(layout: ModuleLayout | undefined): string {
  if (!layout) return '';
  const parts: string[] = [];
  for (const [key, cssName] of Object.entries(LAYOUT_KEYS)) {
    const value = layout[key as keyof ModuleLayout];
    if (typeof value !== 'string' || value === '') continue;
    if (/[;{}]|url\s*\(|expression|@import/i.test(value)) continue;
    parts.push(`${cssName}:${value}`);
  }
  return parts.join(';');
}

export type ResolvedModule = ModuleDefinition & {
  order: number;
  className: string;
  tokens: Record<string, string>;
  css: string;
  hidden: boolean;
  /** 合并后的布局 style 文本。 */
  style: string;
};

export class ModuleRegistry {
  #events: EventBus;
  #automation: AutomationRegistry;
  #definitions = new Map<string, ModuleDefinition>();
  #decorations = new Map<string, ModuleDecoration[]>();
  #styles = new Map<string, HTMLStyleElement>();

  constructor(events: EventBus, automation: AutomationRegistry) {
    this.#events = events;
    this.#automation = automation;
  }

  /** 每次变化递增，组件读它建立响应式依赖。 */
  get version(): number {
    return registryState.version;
  }

  #bump(): void {
    registryState.version++;
  }

  register(definition: ModuleDefinition): () => void {
    if (this.#definitions.has(definition.id)) {
      throw new Error(`[modules] "${definition.id}" is already registered`);
    }
    this.#definitions.set(definition.id, definition);
    // 模块的 automation 节点挂在内核而不是 DOM 上：隐藏的模块也能被 show 回来。
    const disposeNode = this.#automation.register({
      id: `module:${definition.id}`,
      role: 'module',
      label: definition.title ?? definition.id,
      actions: ['hide', 'show', 'move'],
      mutating: false,
      get state() {
        return { slot: definition.slot, order: definition.order ?? 0 };
      },
      invoke: (action, params) => {
        if (action === 'hide') this.hide(definition.id);
        else if (action === 'show') this.show(definition.id);
        else if (action === 'move' && typeof params?.slot === 'string') {
          this.move(definition.id, params.slot, typeof params.order === 'number' ? params.order : undefined);
        }
      }
    });
    const overriders = [...this.#definitions.values()].filter((other) =>
      other.replaces?.includes(definition.id)
    );
    if (overriders.length > 1) {
      this.#events.emit('module.conflict', {
        target: definition.id,
        overrides: overriders.map((other) => other.id)
      });
    }
    this.#bump();
    return () => {
      disposeNode();
      this.#definitions.delete(definition.id);
      this.#decorations.delete(definition.id);
      this.#styles.get(definition.id)?.remove();
      this.#styles.delete(definition.id);
      this.#bump();
    };
  }

  /** 给已有模块加装饰：class、局部 token、作用域 CSS。返回撤销函数。 */
  decorate(target: string, decoration: ModuleDecoration): () => void {
    const list = this.#decorations.get(target) ?? [];
    list.push(decoration);
    this.#decorations.set(target, list);
    this.#syncStyle(target, decoration.css);
    this.#bump();
    return () => {
      const current = this.#decorations.get(target);
      if (!current) return;
      const index = current.indexOf(decoration);
      if (index >= 0) current.splice(index, 1);
      if (decoration.css) this.#syncStyle(target, undefined);
      this.#bump();
    };
  }

  hide(target: string): () => void {
    return this.decorate(target, { hidden: true });
  }

  show(target: string): () => void {
    return this.decorate(target, { hidden: false });
  }

  /** 移动到别的槽位或调整顺序。 */
  move(target: string, slot: string, order?: number): () => void {
    return this.decorate(target, order === undefined ? { slot } : { slot, order });
  }

  /** 调整尺寸与间距。 */
  resize(target: string, layout: ModuleLayout): () => void {
    return this.decorate(target, { layout });
  }

  #syncStyle(target: string, css: string | undefined): void {
    if (typeof document === 'undefined') return;
    if (!css) {
      this.#styles.get(target)?.remove();
      this.#styles.delete(target);
      return;
    }
    let element = this.#styles.get(target);
    if (!element) {
      element = document.createElement('style');
      element.dataset.moduleStyle = target;
      document.head.append(element);
      this.#styles.set(target, element);
    }
    element.textContent = css;
  }

  #resolved(definition: ModuleDefinition, overridden: Set<string>): ResolvedModule | null {
    if (overridden.has(definition.id)) return null;
    const decorations = this.#decorations.get(definition.id) ?? [];
    const merged: ModuleDecoration = {};
    for (const decoration of decorations) {
      if (decoration.class) merged.class = [merged.class, decoration.class].filter(Boolean).join(' ');
      if (decoration.css) merged.css = decoration.css;
      if (decoration.hidden !== undefined) merged.hidden = decoration.hidden;
      if (decoration.slot) merged.slot = decoration.slot;
      if (decoration.order !== undefined) merged.order = decoration.order;
      merged.tokens = { ...merged.tokens, ...decoration.tokens };
      merged.layout = { ...merged.layout, ...decoration.layout };
    }
    const module: ResolvedModule = {
      ...definition,
      slot: merged.slot ?? definition.slot,
      order: merged.order ?? definition.order ?? 0,
      className: [definition.class, merged.class].filter(Boolean).join(' '),
      tokens: { ...definition.tokens, ...merged.tokens },
      css: merged.css ?? '',
      hidden: merged.hidden ?? false,
      style: layoutStyle(merged.layout)
    };
    if (module.hidden) return null;
    if (definition.when && !definition.when()) return null;
    return module;
  }

  #effective(): ResolvedModule[] {
    void registryState.version;
    const definitions = [...this.#definitions.values()];
    // 先找出未被覆盖的定义，只有它们的 replaces 才生效。
    const replaced = new Set<string>();
    for (const definition of definitions) {
      for (const target of definition.replaces ?? []) replaced.add(target);
    }
    const overridden = new Set<string>();
    for (const definition of definitions) {
      if (replaced.has(definition.id)) continue;
      for (const target of definition.replaces ?? []) overridden.add(target);
    }
    return definitions
      .map((definition) => this.#resolved(definition, overridden))
      .filter((module): module is ResolvedModule => module !== null)
      .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  }

  /** 某个槽位里当前要渲染的模块，按叠放顺序。 */
  resolve(slot: string): ResolvedModule[] {
    return this.#effective().filter((module) => module.slot === slot);
  }

  get(id: string): ResolvedModule | undefined {
    return this.#effective().find((module) => module.id === id);
  }

  /** 全部生效模块（给 automation / 调试看）。 */
  tree(): ResolvedModule[] {
    return this.#effective();
  }

  slots(): string[] {
    return [...new Set(this.#effective().map((module) => module.slot))].sort();
  }

  has(id: string): boolean {
    return this.#definitions.has(id);
  }
}
