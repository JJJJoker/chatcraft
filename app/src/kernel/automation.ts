/**
 * Automation 注册表：UI 即 API。
 *
 * 每个部件挂载时注册 {id, role, label, state, actions, mutating, scope}。
 * 语义树（tree()）与外部控制入口（invoke()）出自同一份声明，
 * 所以「AI 看到的」和「用户看到的」不会分叉。
 */

export type AutomationNode = {
  id: string;
  role: string;
  label: string;
  state?: Record<string, unknown>;
  actions: string[];
  /** 该部件的动作是否会改变状态。 */
  mutating: boolean;
  /** 影响范围，例如 `room:<id>`。 */
  scope?: string;
  /**
   * 敏感输入（密码、令牌等）。
   * 语义树里不暴露它的值，也不接受自动化写入——避免凭据经语义树外泄。
   */
  sensitive?: boolean;
  invoke?: (action: string, params?: Record<string, unknown>) => unknown | Promise<unknown>;
};

export class AutomationRegistry {
  #nodes = new Map<string, AutomationNode>();

  /** 注册部件，返回注销函数。 */
  register(node: AutomationNode): () => void {
    if (this.#nodes.has(node.id)) {
      console.warn(`[automation] duplicate node id "${node.id}"，后注册者覆盖`);
    }
    this.#nodes.set(node.id, node);
    return () => {
      if (this.#nodes.get(node.id) === node) this.#nodes.delete(node.id);
    };
  }

  /** 语义树：所有已注册部件，按 id 排序。 */
  tree(): AutomationNode[] {
    return [...this.#nodes.values()]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((node) => (node.sensitive ? redact(node) : node));
  }

  get(id: string): AutomationNode | undefined {
    return this.#nodes.get(id);
  }

  /** 按角色或标签做简单查询。 */
  query(filter: { role?: string; label?: string }): AutomationNode[] {
    return this.tree().filter((node) => {
      if (filter.role && node.role !== filter.role) return false;
      if (filter.label && !node.label.includes(filter.label)) return false;
      return true;
    });
  }

  /** 调用部件动作。部件未声明该动作时抛错。 */
  async invoke(id: string, action: string, params?: Record<string, unknown>): Promise<unknown> {
    const node = this.#nodes.get(id);
    if (!node) throw new Error(`[automation] no node "${id}"`);
    // 敏感输入不接受自动化写入：密码只能由人亲手输入。
    if (node.sensitive) {
      throw new Error(`[automation] node "${id}" 是敏感输入，不接受自动化操作`);
    }
    if (!node.actions.includes(action)) {
      throw new Error(`[automation] node "${id}" has no action "${action}"`);
    }
    if (!node.invoke) throw new Error(`[automation] node "${id}" is not invocable`);
    return node.invoke(action, params);
  }
}

/** 敏感节点对外只留身份与角色，不带值也不带调用入口。 */
function redact(node: AutomationNode): AutomationNode {
  return {
    id: node.id,
    role: node.role,
    label: node.label,
    actions: [],
    mutating: node.mutating,
    sensitive: true,
    ...(node.scope ? { scope: node.scope } : {})
  };
}
