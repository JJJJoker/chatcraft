/**
 * 主题 token 注册表：样式调整的统一入口。
 *
 * 所有颜色、圆角、间距都走 CSS 变量（`--cc-*`）。模块贡献 token（contribute），
 * 运行时可以临时覆盖（set），也可以还原（reset）。模块还可以只在自己范围内覆盖
 * （见 ModuleDefinition.tokens）。
 */

const BASE_TOKENS: Record<string, string> = {
  '--cc-bg': '#f6f7f9',
  '--cc-panel': '#ffffff',
  '--cc-border': '#e2e5ea',
  '--cc-text': '#1c1f26',
  '--cc-muted': '#6b7280',
  '--cc-accent': '#3b6fe0',
  '--cc-error': '#d93a3a',
  '--cc-danger': '#c9302c',
  '--cc-radius': '8px',
  '--cc-sidebar-width': '260px',
  '--cc-panel-width': '280px'
};

/** token 状态放在模块级 $state 里，组件读 get()/all() 时会建立依赖。 */
const themeState = $state<{
  base: Record<string, string>;
  contributions: Record<string, Record<string, string>>;
  overrides: Record<string, string>;
}>({
  base: { ...BASE_TOKENS },
  contributions: {},
  overrides: {}
});

export class ThemeRegistry {
  #onChange: (() => void) | null = null;

  /** 注册设置层变更回调（账号同步用）。 */
  onChange(handler: (() => void) | null): void {
    this.#onChange = handler;
  }

  /** 当前生效的 token 值。 */
  get(name: string): string | undefined {
    return themeState.overrides[name] ?? this.#contributed(name) ?? themeState.base[name];
  }

  #contributed(name: string): string | undefined {
    for (const tokens of Object.values(themeState.contributions)) {
      if (tokens[name] !== undefined) return tokens[name];
    }
    return undefined;
  }

  all(): Record<string, string> {
    const result: Record<string, string> = { ...themeState.base };
    for (const tokens of Object.values(themeState.contributions)) Object.assign(result, tokens);
    return { ...result, ...themeState.overrides };
  }

  /** 只取用户/设置层的覆盖（不含插件贡献），用于账号同步。 */
  overrides(): Record<string, string> {
    return { ...themeState.overrides };
  }

  /** 用一份覆盖替换设置层（账号同步落地时用）。 */
  replaceOverrides(tokens: Record<string, string>): void {
    themeState.overrides = { ...tokens };
    this.apply();
  }

  /** 运行时覆盖一个 token。 */
  set(name: string, value: string): void {
    themeState.overrides[name] = value;
    this.apply();
    this.#onChange?.();
  }

  /** 还原：传名字只还原一个，不传还原全部覆盖。 */
  reset(name?: string): void {
    if (name === undefined) themeState.overrides = {};
    else delete themeState.overrides[name];
    this.apply();
    this.#onChange?.();
  }

  /** 模块贡献一组 token；返回撤销函数。 */
  contribute(source: string, tokens: Record<string, string>): () => void {
    themeState.contributions[source] = { ...themeState.contributions[source], ...tokens };
    this.apply();
    return () => {
      this.withdraw(source);
    };
  }

  /** 撤回某个来源贡献的 token（可只撤一个）。 */
  withdraw(source: string, name?: string): void {
    const tokens = themeState.contributions[source];
    if (!tokens) return;
    if (name === undefined) {
      delete themeState.contributions[source];
    } else {
      delete tokens[name];
      if (Object.keys(tokens).length === 0) delete themeState.contributions[source];
    }
    this.apply();
  }

  /** 把生效的 token 写到目标元素（默认文档根）。 */
  apply(target?: HTMLElement): void {
    const element = target ?? (typeof document === 'undefined' ? null : document.documentElement);
    if (!element) return;
    for (const [name, value] of Object.entries(this.all())) {
      element.style.setProperty(name, value);
    }
  }
}
