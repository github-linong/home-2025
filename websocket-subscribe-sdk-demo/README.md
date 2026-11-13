# WebSocket 订阅 SDK 测试页

一个可运行的演示，展示「WebSocket 订阅 SDK」的三大能力：

1. **选主（Leader Election）** —— 多个标签页里只有「主」持有真实 WebSocket，其余页经 BroadcastChannel 收数据。
2. **超时推送（Timeout Push）** —— 带超时的 RPC、心跳超时检测、服务端推送的 ack 超时。
3. **后台推送（Background → Foreground）** —— 页面处于后台时经 Service Worker 弹系统通知，点击回前台。

## 快速开始

```bash
cd websocket-subscribe-sdk-demo
npm install
npm run dev
# 打开 http://localhost:8787
```

**验证选主**：再开 2~3 个标签页访问同一地址 → 只有一个显示「主（Leader）」，其余是「跟随者」。关掉「主」标签页 → 另一页自动接棒。点「放弃主位」可主动让位。

## 架构

```
┌──────────────┐   Web Locks 独占锁（选主）   ┌──────────────┐
│  标签页 A    │ ──────────────────────────── │  标签页 B    │
│  （主）      │                               │  （跟随者）  │
│              │ ◄── BroadcastChannel ──►      │              │
│  WebSocket   │   主把数据转发给跟随者          │  (无 socket) │
└──────┬───────┘                               └──────────────┘
       │ ws://
       ▼
┌──────────────┐         ┌──────────────────┐
│  server.js   │  push   │  Service Worker  │──► 系统通知
│  (订阅/推送)  │ ──────► │  (sw.js)         │
└──────────────┘         └──────────────────┘
```

## 文件说明

| 文件 | 职责 |
| --- | --- |
| `server.js` | 演示服务：静态托管 + WS 订阅/心跳/RPC/推送 + 周期 news 推送 |
| `public/sdk.js` | SDK 本体：`WebSocketSubscriber`（选主 / 重连 / 心跳 / 超时 RPC） |
| `public/sw.js` | Service Worker：系统通知 + 通知点击回前台 |
| `public/index.html` | 测试页（五个面板 + 可复制日志面板） |

## SDK 用法

```js
import WebSocketSubscriber, { ReadyState, TimeoutError } from './sdk.js';

const sdk = new WebSocketSubscriber({
  url: 'ws://localhost:8787',
  reconnectLimit: 5,        // ahooks 同款：重连上限
  reconnectInterval: 2000,  // ahooks 同款：重连间隔
  onOpen: () => {},         // ahooks 同款事件回调
  onMessage: (data) => {},
  onLeaderChange: (isLeader) => {},
});

sdk.subscribe('news');                    // 订阅主题
sdk.request('echo', { text: 'hi' }, { timeout: 3000 }) // 带超时 RPC
  .then(console.log)
  .catch(e => e instanceof TimeoutError && console.warn('超时'));

sdk.serverPush({ title: '提醒', body: '…', requireAck: true }); // 服务端推送
sdk.relinquishLeadership();  // 主动让位
```

## 设计参考

### ahooks `useWebSocket`（`packages/hooks/src/useWebSocket`）
本 SDK 复刻了它的 API 形态与重连策略：

- `ReadyState` 枚举（`Connecting=0 / Open=1 / Closing=2 / Closed=3`）
- `reconnectLimit`（默认 3）、`reconnectInterval`（默认 3s）、`manual`、`protocols`
- 事件回调 `onOpen/onClose/onMessage/onError`，统一签名 `(event, instance)`
- 返回 `connect/disconnect/sendMessage/readyState/webSocketIns`
- 关键手法：
  - 事件回调里用 `websocketRef.current !== ws` 做「旧连接保护」，避免过期连接的迟到事件污染状态
  - `onopen` 时把重连次数归零；`disconnect` 时把重连次数置为 `reconnectLimit`，从而阻止自动重连

### 选主：Web Locks + BroadcastChannel（业界标准）
多篇工程博客与 `tab-election` 库采用同一方案：

- `navigator.locks.request(name, { mode: 'exclusive' }, () => new Promise(() => {}))`
  —— 用「永不 resolve 的 Promise」占住独占锁，锁随标签页关闭由浏览器自动释放，下一个等待页自动接棒。
- `BroadcastChannel` 做主 → 从的数据与协调通道，主把服务端数据转发给跟随者，跟随者的请求经主代理转发。
- 生产可用的替代/增强：**SharedWorker** 持有 socket（不随标签页死亡、后台限流更轻），但兼容性与调试成本更高；
  **Service Worker 不适合持有长连接**（空闲即被回收）。

### 后台推送：Service Worker + Web Push（VAPID）
- 浏览器 Push 服务 → `push` 事件 → `showNotification` → `notificationclick` → `focus/openWindow`。
- 生产需 HTTPS + VAPID 密钥对 + 服务器用 `web-push` 库加密推送；localhost 可直接跑通 SW。

## 关键边界（诚实说明）

- 选主依赖 **Web Locks**（Chrome 69+ / Edge 79+ / Firefox 96+ / Safari 15.4+），旧浏览器自动降级为「单页直连」。
- 后台推送依赖 **Service Worker**，需 HTTPS 或 localhost；首次注册后需刷新一次页面才被接管（`controller` 就绪）。
- 主标签页在后台被极端限流（CPU 饥饿）时，锁仍被占用、无法自动让位，可加「心跳主动释放锁」兜底（README 未实现）。
- 订阅是「跟随者代理转发 + 主统一订阅」；多标签页同主题的引用计数（最后一个退订才真正退订服务端）留作生产增强。
