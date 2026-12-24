/**
 * 沙箱桥：注入到插件 Worker 与插件 UI（iframe）里的 `chatcraft` 对象。
 *
 * 桥只暴露面向插件的稳定接口。插件拿不到宿主对象、网络与底层驱动：
 * Worker 里禁掉 fetch / XHR / WebSocket / importScripts；
 * iframe 用 sandbox="allow-scripts"（无 allow-same-origin）并带 CSP default-src 'none'。
 */

const WORKER_PRELUDE = String.raw`
'use strict';
// 沙箱：插件没有网络，也没有 DOM。
self.fetch = undefined;
self.XMLHttpRequest = undefined;
self.WebSocket = undefined;
self.EventSource = undefined;
self.importScripts = undefined;

const __pending = new Map();
const __listeners = new Map();
let __seq = 0;

function __call(method, params) {
  return new Promise((resolve, reject) => {
    const id = ++__seq;
    __pending.set(id, { resolve, reject });
    self.postMessage({ __chatcraft: true, id, method, params });
  });
}

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;
  if (data.__chatcraftReply) {
    const entry = __pending.get(data.id);
    if (!entry) return;
    __pending.delete(data.id);
    if (data.ok) entry.resolve(data.result);
    else entry.reject(new Error(data.error || '调用失败'));
    return;
  }
  if (data.__chatcraftEvent) {
    const handlers = __listeners.get(data.type);
    if (!handlers) return;
    for (const handler of handlers) {
      try { handler(data.payload); } catch (error) { console.error(error); }
    }
  }
});

/**
 * 宿主对「可撤销的改动」返回一个句柄 id。
 * 这里包成函数：调用即撤销。
 *
 * 注意不能给它挂 then：那样它就成了 thenable，await 时会被 Promise 机制
 * 自动展开成句柄字符串，插件拿到的就不是函数了。所以用 async 包一层，
 * 返回值是普通函数（不带 then），await 后仍可调用。
 */
async function __undoable(promise) {
  const result = await promise;
  if (!result || typeof result !== 'object' || !result.__handle) return result;
  const handle = result.__handle;
  const undo = () => __call('undo', { handle });
  undo.handle = handle;
  return undo;
}

self.chatcraft = {
  modules: {
    register: (def) => __undoable(__call('modules.register', def)),
    decorate: (target, decoration) => __undoable(__call('modules.decorate', { target, decoration })),
    move: (target, slot, order) => __undoable(__call('modules.move', { target, slot, order })),
    resize: (target, layout) => __undoable(__call('modules.resize', { target, layout })),
    list: () => __call('modules.list', {}),
    hide: (target) => __undoable(__call('modules.hide', { target })),
    show: (target) => __undoable(__call('modules.show', { target }))
  },
  renderers: {
    register: (def) => __call('renderers.register', def)
  },
  theme: {
    contribute: (tokens) => __undoable(__call('theme.contribute', tokens)),
    set: (name, value) => __call('theme.set', { name, value }),
    reset: (name) => __call('theme.reset', { name })
  },
  automation: {
    register: (node) => __call('automation.register', node)
  },
  events: {
    /**
     * 订阅事件。返回值既能当取消函数用，也能 await（等待宿主确认授权）。
     * 未授权时 await 会抛错。
     */
    on(type, handler) {
      let ready;
      if (!__listeners.has(type)) {
        __listeners.set(type, new Set());
        ready = __call('events.on', { type });
      } else {
        ready = Promise.resolve(true);
      }
      __listeners.get(type).add(handler);
      const off = () => __listeners.get(type)?.delete(handler);
      off.then = (resolve, reject) => ready.then(resolve, reject);
      off.catch = (reject) => ready.catch(reject);
      return off;
    },
    /**
     * 发一个插件事件。类型必须以「插件 id.」开头，宿主会校验。
     * 用途：ui 侧通知 worker 侧（两者没有直接通道），或插件间协作。
     */
    emit(type, payload) {
      return __call('events.emit', { type, payload });
    }
  },
  call: (target, args) => __call('call', { target, args }),
  calls: {
    state: () => __call('calls.state', {}),
    activeIn: (roomId) => __call('calls.activeIn', { roomId }),
    join: (roomId, options) => __call('calls.join', { roomId, audioOnly: Boolean(options?.audioOnly) }),
    leave: () => __call('calls.leave', {}),
    setMicrophone: (on) => __call('calls.setMicrophone', { on: Boolean(on) }),
    setCamera: (on) => __call('calls.setCamera', { on: Boolean(on) }),
    setScreenShare: (on) => __call('calls.setScreenShare', { on: Boolean(on) })
  },
  storage: {
    get: (key, fallback) => __call('storage.get', { key, fallback }),
    set: (key, value) => __call('storage.set', { key, value }),
    remove: (key) => __call('storage.remove', { key })
  },
  /**
   * 本地文件目录（仅客户端可用，需要 localdata 授权）。
   * 路径必须由用户在系统对话框里选定：request() 会弹框，插件不能自己指定路径。
   */
  localdata: {
    available: () => __call('call', { target: 'localdata.isAvailable', args: [] }),
    list: () => __call('call', { target: 'localdata.list', args: [] }),
    request: (label, title) => __call('call', { target: 'localdata.request', args: [label, title] }),
    revoke: (label) => __call('call', { target: 'localdata.revoke', args: [label] }),
    check: (label) => __call('call', { target: 'localdata.check', args: [label] }),
    write: (label, relative, contents) =>
      __call('call', { target: 'localdata.write', args: [label, relative, contents] }),
    read: (label, relative) => __call('call', { target: 'localdata.read', args: [label, relative] }),
    writeJson: (label, relative, value) =>
      __call('call', { target: 'localdata.writeJson', args: [label, relative, value] }),
    readJson: (label, relative, fallback) =>
      __call('call', { target: 'localdata.readJson', args: [label, relative, fallback] }),
    listFiles: (label, relative) =>
      __call('call', { target: 'localdata.listFiles', args: [label, relative ?? ''] }),
    remove: (label, relative) => __call('call', { target: 'localdata.remove', args: [label, relative] })
  },
  /** 桌面通知（需要 notify 授权）。客户端走原生，网页走浏览器。 */
  notify: (title, body, roomId) =>
    __call('call', { target: 'notifications.notify', args: [title, body, roomId] }),
  /** 当前登录者身份（不需额外授权）。 */
  whoami: () => __call('session.whoami', {}),
  /**
   * 查会话的端到端加密状态。只回元信息（是否加密、能否解密），
   * 不给密钥也不给明文。插件据此判断自己能不能工作。
   */
  e2eeStatus: (roomId) => __call('e2ee.status', { roomId: roomId ?? '' }),
  /** 读一段历史消息做聚合（需要 messages.read）。 */
  history: (roomId, options) =>
    __call('call', { target: 'messages.history', args: [roomId, options ?? {}] })
};
`;

const UI_PRELUDE = String.raw`
'use strict';
const __parent = window.parent;
const __pending = new Map();
const __listeners = new Map();
const __initHandlers = [];
let __seq = 0;
let __context = null;

function __call(method, params) {
  return new Promise((resolve, reject) => {
    const id = ++__seq;
    __pending.set(id, { resolve, reject });
    __parent.postMessage({ __chatcraft: true, id, method, params }, '*');
  });
}

window.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;
  if (data.__chatcraftInit) {
    __context = data.context;
    for (const handler of __initHandlers) {
      try { handler(__context); } catch (error) { console.error(error); }
    }
    return;
  }
  if (data.__chatcraftReply) {
    const entry = __pending.get(data.id);
    if (!entry) return;
    __pending.delete(data.id);
    if (data.ok) entry.resolve(data.result);
    else entry.reject(new Error(data.error || '调用失败'));
    return;
  }
  if (data.__chatcraftEvent) {
    const handlers = __listeners.get(data.type);
    if (!handlers) return;
    for (const handler of handlers) {
      try { handler(data.payload); } catch (error) { console.error(error); }
    }
  }
});

/** 与 worker 侧一致：把宿主的撤销句柄包成可调用函数（不挂 then，避免被 await 展开）。 */
async function __undoable(promise) {
  const result = await promise;
  if (!result || typeof result !== 'object' || !result.__handle) return result;
  const handle = result.__handle;
  const undo = () => __call('undo', { handle });
  undo.handle = handle;
  return undo;
}

window.chatcraft = {
  /** 宿主在 iframe 就绪后发来的上下文（所在槽位、渲染的消息等）。 */
  get context() { return __context; },
  onInit(handler) { __initHandlers.push(handler); if (__context) handler(__context); },
  /** 告诉宿主自己的高度。 */
  resize(height) { __parent.postMessage({ __chatcraftResize: true, height }, '*'); },
  modules: {
    register: (def) => __undoable(__call('modules.register', def)),
    decorate: (target, decoration) => __undoable(__call('modules.decorate', { target, decoration })),
    move: (target, slot, order) => __undoable(__call('modules.move', { target, slot, order })),
    resize: (target, layout) => __undoable(__call('modules.resize', { target, layout })),
    list: () => __call('modules.list', {}),
    hide: (target) => __undoable(__call('modules.hide', { target })),
    show: (target) => __undoable(__call('modules.show', { target }))
  },
  renderers: {
    register: (def) => __call('renderers.register', def)
  },
  theme: {
    contribute: (tokens) => __undoable(__call('theme.contribute', tokens)),
    set: (name, value) => __call('theme.set', { name, value }),
    reset: (name) => __call('theme.reset', { name })
  },
  automation: {
    register: (node) => __call('automation.register', node)
  },
  events: {
    /**
     * 订阅事件。返回值既能当取消函数用，也能 await（等待宿主确认授权）。
     * 未授权时 await 会抛错。
     */
    on(type, handler) {
      let ready;
      if (!__listeners.has(type)) {
        __listeners.set(type, new Set());
        ready = __call('events.on', { type });
      } else {
        ready = Promise.resolve(true);
      }
      __listeners.get(type).add(handler);
      const off = () => __listeners.get(type)?.delete(handler);
      off.then = (resolve, reject) => ready.then(resolve, reject);
      off.catch = (reject) => ready.catch(reject);
      return off;
    },
    /**
     * 发一个插件事件。类型必须以「插件 id.」开头，宿主会校验。
     * 用途：ui 侧通知 worker 侧（两者没有直接通道），或插件间协作。
     */
    emit(type, payload) {
      return __call('events.emit', { type, payload });
    }
  },
  call: (target, args) => __call('call', { target, args }),
  calls: {
    state: () => __call('calls.state', {}),
    activeIn: (roomId) => __call('calls.activeIn', { roomId }),
    join: (roomId, options) => __call('calls.join', { roomId, audioOnly: Boolean(options?.audioOnly) }),
    leave: () => __call('calls.leave', {}),
    setMicrophone: (on) => __call('calls.setMicrophone', { on: Boolean(on) }),
    setCamera: (on) => __call('calls.setCamera', { on: Boolean(on) }),
    setScreenShare: (on) => __call('calls.setScreenShare', { on: Boolean(on) })
  },
  storage: {
    get: (key, fallback) => __call('storage.get', { key, fallback }),
    set: (key, value) => __call('storage.set', { key, value }),
    remove: (key) => __call('storage.remove', { key })
  },
  /**
   * 本地文件目录（仅客户端可用，需要 localdata 授权）。
   * 路径必须由用户在系统对话框里选定：request() 会弹框，插件不能自己指定路径。
   */
  localdata: {
    available: () => __call('call', { target: 'localdata.isAvailable', args: [] }),
    list: () => __call('call', { target: 'localdata.list', args: [] }),
    request: (label, title) => __call('call', { target: 'localdata.request', args: [label, title] }),
    revoke: (label) => __call('call', { target: 'localdata.revoke', args: [label] }),
    check: (label) => __call('call', { target: 'localdata.check', args: [label] }),
    write: (label, relative, contents) =>
      __call('call', { target: 'localdata.write', args: [label, relative, contents] }),
    read: (label, relative) => __call('call', { target: 'localdata.read', args: [label, relative] }),
    writeJson: (label, relative, value) =>
      __call('call', { target: 'localdata.writeJson', args: [label, relative, value] }),
    readJson: (label, relative, fallback) =>
      __call('call', { target: 'localdata.readJson', args: [label, relative, fallback] }),
    listFiles: (label, relative) =>
      __call('call', { target: 'localdata.listFiles', args: [label, relative ?? ''] }),
    remove: (label, relative) => __call('call', { target: 'localdata.remove', args: [label, relative] })
  },
  /** 桌面通知（需要 notify 授权）。客户端走原生，网页走浏览器。 */
  notify: (title, body, roomId) =>
    __call('call', { target: 'notifications.notify', args: [title, body, roomId] }),
  /** 当前登录者身份（不需额外授权）。 */
  whoami: () => __call('session.whoami', {}),
  /**
   * 查会话的端到端加密状态。只回元信息（是否加密、能否解密），
   * 不给密钥也不给明文。插件据此判断自己能不能工作。
   */
  e2eeStatus: (roomId) => __call('e2ee.status', { roomId: roomId ?? '' }),
  /** 读一段历史消息做聚合（需要 messages.read）。 */
  history: (roomId, options) =>
    __call('call', { target: 'messages.history', args: [roomId, options ?? {}] })
};
`;

const UI_BASE_STYLE = String.raw`
:root { color-scheme: light; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body {
  font: 14px/1.5 system-ui, -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif;
  background: var(--cc-bg, #f6f7f9);
  color: var(--cc-text, #1c1f26);
}
a { color: var(--cc-accent, #3b6fe0); }
button, input, textarea, select {
  font: inherit; color: inherit; background: var(--cc-panel, #ffffff);
  border: 1px solid var(--cc-border, #e2e5ea); border-radius: var(--cc-radius, 8px); padding: 6px 10px;
}
button { cursor: pointer; }
.muted { color: var(--cc-muted, #6b7280); font-size: 12px; }
`;

/** Worker 源码 = 禁网 + 桥 + 插件代码。 */
export function workerSource(pluginCode: string): string {
  return `${WORKER_PRELUDE}\n${pluginCode}`;
}

/**
 * 把插件写的 HTML 拆成标记与脚本。
 *
 * 不能直接把整段塞进 srcdoc：插件代码里只要出现 `</script`（哪怕在字符串里），
 * 就会提前闭合宿主的 script 标签。所以脚本一律抽出来，用 textContent 注入。
 */
function splitUi(source: string): { markup: string; scripts: string[] } {
  const scripts: string[] = [];
  const markup = source.replace(
    /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi,
    (_match, attrs: string, body: string) => {
      // 外链脚本一律丢弃：沙箱里没有网络。
      if (/\bsrc\s*=/i.test(attrs)) return '';
      scripts.push(body);
      return '';
    }
  );
  // 没有闭合标签的裸 <script> 也去掉，避免污染文档结构。
  return { markup: markup.replace(/<script\b[^>]*>[\s\S]*$/i, ''), scripts };
}

/** 插件 UI 文档：srcdoc，脚本只允许内联，不允许任何网络请求。 */
export function uiDocument(pluginUi: string): string {
  const { markup, scripts } = splitUi(pluginUi);
  // 引导脚本先装桥，再按顺序执行插件脚本；用 JSON 传递源码，避开标签闭合问题。
  const payload = JSON.stringify(scripts).replace(/</g, '\\u003c');
  const bootstrap = `
(function () {
  var sources = ${payload};
  for (var i = 0; i < sources.length; i++) {
    var el = document.createElement('script');
    el.textContent = sources[i];
    document.body.appendChild(el);
  }
})();
`;
  return [
    '<!doctype html>',
    '<html lang="zh-CN"><head><meta charset="utf-8">',
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src data:">',
    `<style>${UI_BASE_STYLE}</style>`,
    '</head><body>',
    markup,
    `<script>${UI_PRELUDE}</script>`,
    `<script>${bootstrap}</script>`,
    '</body></html>'
  ].join('');
}
