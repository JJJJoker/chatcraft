/**
 * Svelte attachment：部件挂载时注册进 automation 注册表，卸载或依赖变化时注销。
 * 同时把 node id 写到 DOM 的 data-cc-id 上，外部自动化可以据此定位元素。
 * 语义树与调用入口出自同一份声明。
 */

import type { AutomationNode } from '../kernel/automation';
import { kernel } from '../kernel/instance';

export function ccNode(params: AutomationNode) {
  return (element: HTMLElement) => {
    element.dataset.ccId = params.id;
    return kernel.automation.register(params);
  };
}
