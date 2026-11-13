/**
 * WebSocketSubscriber —— 带「跨页选主」的 WebSocket 订阅 SDK
 *
 * 设计参考：
 *  - ahooks useWebSocket 的 API 形态与重连策略：
 *      · ReadyState 枚举（Connecting/Open/Closing/Closed）
 *      · reconnectLimit / reconnectInterval
 *      · onOpen / onClose / onMessage / onError 事件回调
 *      · connect / disconnect / sendMessage
 *      · 事件回调里的「旧连接保护」：websocketRef.current !== ws
 *      · disconnect 时把重连次数设为上限，防止死循环重连
 *  - 业界「单连接跨标签页复用」方案（等价于 tab-election 库、多篇工程博客）：
 *      · Web Locks API 独占锁做选主：拿到锁的标签页持有唯一 WebSocket
 *      · BroadcastChannel 做主 → 从 的数据与协调通道
 *      · 锁在标签页关闭时由浏览器自动释放，下一个等待的标签页自动接棒
 *
 * 能力：
 *  1. 选主：多标签页里只有「主」持有真正 WebSocket；其余是「跟随者」，经 BroadcastChannel 收数据。
 *  2. 超时推送：request() 带超时的 RPC；心跳超时检测；服务端推送可要求 ack（超时未确认上报）。
 *  3. 后台推送：主连接收到 push 消息后，若页面处于后台，由页面调用 Service Worker 弹系统通知（Web Push 见 sw.js）。
 */

export const ReadyState = {
  Connecting: 0,
  Open: 1,
  Closing: 2,
  Closed: 3,
};

export class TimeoutError extends Error {
  constructor(message, meta = {}) {
    super(message);
    this.name = 'TimeoutError';
    this.meta = meta;
  }
}

let uid = 0;
function genId(prefix = 'id') {
  return prefix + '-' + Date.now().toString(36) + '-' + (++uid).toString(36) + '-' + Math.random().toString(36).slice(2, 7);
}

export class WebSocketSubscriber {
  constructor(options = {}) {
    // ---- 连接参数（ahooks 风格）----
    this.url = options.url;
    this.protocols = options.protocols;
    this.reconnectLimit = options.reconnectLimit ?? 3;
    this.reconnectInterval = options.reconnectInterval ?? 3000;

    // ---- 心跳 ----
    this.heartbeatInterval = options.heartbeatInterval ?? 15000;
    this.heartbeatTimeout = options.heartbeatTimeout ?? 5000;

    // ---- 命名空间 / 标签页标识 ----
    this.namespace = options.namespace ?? 'ws-sub';
    this.tabId = options.tabId ?? genId('tab');

    // ---- 回调（ahooks 风格事件）----
    this.onOpen = options.onOpen;
    this.onClose = options.onClose;
    this.onMessage = options.onMessage; // (data, sdk) => void
    this.onError = options.onError;
    this.onLeaderChange = options.onLeaderChange; // (isLeader) => void
    this.onStatus = options.onStatus; // (status) => void，状态汇总通知

    // ---- 内部状态 ----
    this.isLeader = false;
    this.readyState = ReadyState.Closed;
    this.ws = null;
    this.reconnectTimes = 0;
    this.reconnectTimer = null;
    this.heartbeatTimer = null;
    this.lastPongAt = 0;
    this.electionMode = null;
    this.currentLeaderTabId = null;

    this._pending = new Map(); // id -> { resolve, reject, timer, relayTo }
    this._subscriptions = new Set();

    // 选主：用「永不 resolve 的 Promise」占住 Web Locks 的独占锁
    this._holdResolve = null;
    this._holdPromise = new Promise((res) => (this._holdResolve = res));

    // BroadcastChannel：主 → 从 的数据与协调通道
    this.channel = new BroadcastChannel(this.namespace + ':channel');
    this.channel.addEventListener('message', (e) => this._onChannelMessage(e));

    this._startElection();
  }

  get webSocketIns() {
    return this.ws;
  }

  // ============ 选主 ============
  _startElection() {
    if (typeof navigator !== 'undefined' && navigator.locks && navigator.locks.request) {
      this.electionMode = 'web-locks';
      navigator.locks
        .request(this.namespace + ':leader', { mode: 'exclusive' }, async () => {
          // 拿到锁 → 本页成为「主」
          this._becomeLeader();
          // 占住锁，直到 relinquishLeadership() 或标签页关闭
          await this._holdPromise;
          // 锁在此释放，浏览器会交给下一个等待的标签页
        })
        .catch(() => {
          // 标签页关闭 / 主动放弃导致 request 中止，属正常流程
          this._becomeFollower();
        });
    } else {
      // 降级：不支持 Web Locks 的旧浏览器，本页即主，无跨页选主
      this.electionMode = 'none';
      this._becomeLeader();
      this.onStatus?.({ type: 'warn', message: '浏览器不支持 Web Locks，已降级为单页直连（无跨页选主）' });
    }
  }

  _becomeLeader() {
    if (this.isLeader) return;
    this.isLeader = true;
    this.currentLeaderTabId = this.tabId;
    this.onLeaderChange?.(true);
    this.onStatus?.({ type: 'leader', isLeader: true });
    this.channel.postMessage({ type: 'leader-announce', tabId: this.tabId });
    this._connectSocket();
  }

  _becomeFollower() {
    if (!this.isLeader) return;
    this.isLeader = false;
    this.onLeaderChange?.(false);
    this.onStatus?.({ type: 'leader', isLeader: false });
    this.stopHeartbeat();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      ws.onclose = null;
      try {
        ws.close();
      } catch {}
    }
    this._setReadyState(ReadyState.Closed);
  }

  /** 主动放弃主位：释放锁，让其它标签页接棒（演示用） */
  relinquishLeadership() {
    if (!this.isLeader) return;
    this._holdResolve?.();
    this._holdResolve = null;
    this._holdPromise = new Promise((res) => (this._holdResolve = res));
    this._becomeFollower();
    this.currentLeaderTabId = null;
    this._startElection(); // 重新排队参与下一轮选主
  }

  // ============ 连接 / 重连（ahooks 风格）============
  connect() {
    this.reconnectTimes = 0;
    this._connectSocket();
  }

  _connectSocket() {
    if (!this.isLeader) return; // 只有主才持有连接
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      ws.onclose = null;
      try {
        ws.close();
      } catch {}
    }

    this._setReadyState(ReadyState.Connecting);

    let ws;
    try {
      ws = new WebSocket(this.url, this.protocols);
    } catch (err) {
      this.onError?.(err, null);
      this._reconnect();
      return;
    }
    this.ws = ws;

    ws.onopen = (event) => {
      if (this.ws !== ws) return; // 旧连接保护（ahooks 手法）
      this._setReadyState(ReadyState.Open);
      this.reconnectTimes = 0;
      this._startHeartbeat();
      this._resubscribe();
      this.onOpen?.(event, ws);
      this.onStatus?.({ type: 'open' });
    };

    ws.onmessage = (event) => {
      if (this.ws !== ws) return;
      this._handleServerMessage(event);
    };

    ws.onerror = (event) => {
      if (this.ws !== ws) return;
      this.onError?.(event, ws);
    };

    ws.onclose = (event) => {
      this.onClose?.(event, ws);
      this.stopHeartbeat();
      if (this.ws === ws) {
        this._setReadyState(ReadyState.Closed);
        if (this.isLeader) this._reconnect();
      }
    };
  }

  _reconnect() {
    // 达到重连上限则不再尝试（disconnect 时会把次数设为上限，从而阻止重连）
    if (this.reconnectTimes >= this.reconnectLimit) return;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      this._connectSocket();
      this.reconnectTimes++;
    }, this.reconnectInterval);
  }

  disconnect() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.reconnectTimes = this.reconnectLimit; // ahooks：置为上限，阻止自动重连
    this.stopHeartbeat();
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      ws.onclose = null;
      try {
        ws.close();
      } catch {}
    }
    this._setReadyState(ReadyState.Closed);
  }

  _setReadyState(state) {
    this.readyState = state;
    this.onStatus?.({ type: 'readyState', readyState: state });
  }

  // ============ 心跳 ============
  _startHeartbeat() {
    this.stopHeartbeat();
    this.lastPongAt = Date.now();
    this.heartbeatTimer = setInterval(() => {
      if (this.readyState !== ReadyState.Open) return;
      if (Date.now() - this.lastPongAt > this.heartbeatTimeout) {
        // 心跳超时 → 判定连接已死
        this.onStatus?.({ type: 'heartbeat-timeout', since: this.lastPongAt });
        try {
          this.ws?.close();
        } catch {}
      } else {
        this._rawSend({ type: 'ping', ts: Date.now() });
      }
    }, this.heartbeatInterval);
  }

  stopHeartbeat() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  // ============ 订阅 ============
  subscribe(topic) {
    this._subscriptions.add(topic);
    this._send({ type: 'subscribe', topic });
  }

  unsubscribe(topic) {
    this._subscriptions.delete(topic);
    this._send({ type: 'unsubscribe', topic });
  }

  _resubscribe() {
    for (const topic of this._subscriptions) {
      this._rawSend({ type: 'subscribe', topic });
    }
  }

  // ============ 超时推送：带超时的 RPC ============
  /**
   * 发送一个请求并等待响应，超过 timeout 毫秒未响应则抛 TimeoutError。
   * 跟随者会自动经「主」代理转发。
   */
  request(action, payload, { timeout = 5000 } = {}) {
    const id = genId('rpc');
    const req = { type: 'rpc', id, action, payload };
    if (this.isLeader) {
      return this._rpcDirect(req, timeout);
    }
    return this._rpcViaLeader(req, timeout);
  }

  _rpcDirect(req, timeout) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this._pending.delete(req.id);
        reject(new TimeoutError(`请求超时: ${req.action} (${timeout}ms)`, { action: req.action, timeout }));
      }, timeout);
      this._pending.set(req.id, { resolve, reject, timer, relayTo: null });
      this._rawSend(req);
    });
  }

  _rpcViaLeader(req, timeout) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this._pending.delete(req.id);
        reject(new TimeoutError(`请求超时: ${req.action} (${timeout}ms)`, { action: req.action, timeout }));
      }, timeout);
      this._pending.set(req.id, { resolve, reject, timer, relayTo: null });
      this.channel.postMessage({ type: 'rpc', from: this.tabId, id: req.id, action: req.action, payload: req.payload, timeout });
    });
  }

  // ============ 消息发布 ============
  /** 向某个主题发布一条消息（服务端会广播给该主题的所有订阅者） */
  publish(topic, data) {
    this._send({ type: 'broadcast', topic, data });
  }

  /** 触发服务端向所有连接推送（可用于演示「后台推送」） */
  serverPush({ title, body, requireAck = false, ttl = 3000 } = {}) {
    this._send({ type: 'server-push', title, body, requireAck, ttl, id: genId('push') });
  }

  /** ahooks 兼容：发送原始字符串（跟随者会经主代理） */
  sendMessage(message) {
    if (this.readyState !== ReadyState.Open) {
      throw new Error('WebSocket disconnected');
    }
    if (this.isLeader) {
      this.ws?.send(message);
    } else {
      this.channel.postMessage({ type: 'raw', from: this.tabId, data: message });
    }
  }

  // ============ 内部发送路由 ============
  _send(obj) {
    if (this.isLeader) {
      this._rawSend(obj);
    } else {
      this.channel.postMessage({ type: 'forward', from: this.tabId, obj });
    }
  }

  _rawSend(obj) {
    if (this.ws && this.ws.readyState === ReadyState.Open) {
      this.ws.send(JSON.stringify(obj));
    }
  }

  // ============ 服务端消息处理 ============
  _handleServerMessage(event) {
    let data;
    try {
      data = JSON.parse(event.data);
    } catch {
      data = { type: 'raw', data: event.data };
    }

    // RPC 响应
    if (data.type === 'rpc-response' || data.type === 'rpc-error') {
      const pending = this._pending.get(data.id);
      if (pending) {
        clearTimeout(pending.timer);
        this._pending.delete(data.id);
        if (data.type === 'rpc-error') {
          if (pending.relayTo) this.channel.postMessage({ type: 'rpc-error', id: data.id, error: data.error });
          else pending.reject(new Error(data.error));
        } else {
          if (pending.relayTo) this.channel.postMessage({ type: 'rpc-response', id: data.id, data: data.data });
          else pending.resolve(data.data);
        }
      }
      return;
    }

    // 服务端心跳探测
    if (data.type === 'ping') {
      this.lastPongAt = Date.now();
      this._rawSend({ type: 'pong', ts: data.ts });
      return;
    }
    if (data.type === 'pong') {
      this.lastPongAt = Date.now();
      return;
    }

    // 推送：需要 ack 的先回 ack
    if (data.type === 'push' && data.requireAck) {
      this._rawSend({ type: 'ack', id: data.id });
    }

    // 通知本页
    this.onMessage?.(data, this);

    // 广播给跟随者（排除 RPC 响应，因为它已精确路由）
    if (data.type !== 'rpc-response' && data.type !== 'rpc-error') {
      this.channel.postMessage({ type: 'data', from: this.tabId, payload: data });
    }
  }

  // ============ 跨标签页消息处理 ============
  _onChannelMessage(event) {
    const msg = event.data || {};
    switch (msg.type) {
      case 'leader-announce':
        if (msg.tabId !== this.tabId) this.currentLeaderTabId = msg.tabId;
        break;
      case 'data':
        // 跟随者收到主转发的服务端数据
        if (msg.from !== this.tabId) this.onMessage?.(msg.payload, this);
        break;
      case 'forward':
        // 主收到跟随者的指令，代为发送
        if (this.isLeader) this._rawSend(msg.obj);
        break;
      case 'raw':
        if (this.isLeader && this.ws && this.ws.readyState === ReadyState.Open) this.ws.send(msg.data);
        break;
      case 'rpc':
        // 主收到跟随者的 RPC，代为转发到服务端
        if (this.isLeader) this._relayRpc(msg);
        break;
      case 'rpc-response':
      case 'rpc-error': {
        const pending = this._pending.get(msg.id);
        if (pending) {
          clearTimeout(pending.timer);
          this._pending.delete(msg.id);
          if (msg.type === 'rpc-error') pending.reject(new Error(msg.error));
          else pending.resolve(msg.data);
        }
        break;
      }
      default:
        break;
    }
  }

  _relayRpc(msg) {
    const req = { type: 'rpc', id: msg.id, action: msg.action, payload: msg.payload };
    const timeout = msg.timeout || 5000;
    const timer = setTimeout(() => {
      this._pending.delete(msg.id);
      this.channel.postMessage({ type: 'rpc-error', id: msg.id, error: '主代理转发超时' });
    }, timeout);
    this._pending.set(msg.id, {
      resolve: () => {},
      reject: () => {},
      timer,
      relayTo: msg.from,
    });
    this._rawSend(req);
  }

  // ============ 销毁 ============
  destroy() {
    this._holdResolve?.();
    this.stopHeartbeat();
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      ws.onclose = null;
      try {
        ws.close();
      } catch {}
    }
    this.channel.close();
  }
}

export default WebSocketSubscriber;
