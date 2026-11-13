/**
 * WebSocket 订阅服务（演示用）
 *
 * 能力：
 *  - 主题订阅/退订（subscribe / unsubscribe）
 *  - 心跳（ping/pong，客户端或服务端发起均可）
 *  - RPC（echo 立即响应 / slow 延迟响应 / never 永不响应 → 用于演示「超时推送」）
 *  - 服务端广播（broadcast → 推到某个主题的所有订阅者）
 *  - 服务端推送（server-push → 推给全部连接，可带 requireAck 演示「推送超时未确认」）
 *  - 周期「新闻」推送（订阅 news 主题即可看到实时流）
 *
 * 静态文件同时由本服务托管（public/ 目录），所以 `npm run dev` 一个命令即可跑起来。
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer, WebSocket } = require('ws');

const PORT = process.env.PORT || 8787;
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

// ---------- 静态文件服务 ----------
const server = http.createServer((req, res) => {
  let urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  if (urlPath === '/') urlPath = '/index.html';
  const safe = path.normalize(urlPath).replace(/^(\.\.[/\\])+/, '');
  const filePath = path.join(PUBLIC_DIR, safe);
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  });
});

// ---------- WebSocket 服务 ----------
const wss = new WebSocketServer({ server });
const clients = new Set(); // 全部连接
const topics = new Map(); // topic -> Set<ws>

function subscribe(ws, topic) {
  if (!topics.has(topic)) topics.set(topic, new Set());
  topics.get(topic).add(ws);
}
function unsubscribe(ws, topic) {
  const set = topics.get(topic);
  if (set) {
    set.delete(ws);
    if (set.size === 0) topics.delete(topic);
  }
}
function unsubscribeAll(ws) {
  for (const [topic, set] of topics) {
    set.delete(ws);
    if (set.size === 0) topics.delete(topic);
  }
}
function send(ws, msg) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}
function broadcastToTopic(topic, msg) {
  const set = topics.get(topic);
  if (!set) return 0;
  const data = JSON.stringify(msg);
  for (const ws of set) if (ws.readyState === WebSocket.OPEN) ws.send(data);
  return set.size;
}
function broadcastToAll(msg) {
  const data = JSON.stringify(msg);
  for (const ws of clients) if (ws.readyState === WebSocket.OPEN) ws.send(data);
}

// RPC 处理：echo / slow / never / time
function handleRpc(ws, msg) {
  const { id, action, payload } = msg;
  if (action === 'echo') {
    return send(ws, { type: 'rpc-response', id, data: { echo: payload, serverTime: Date.now() } });
  }
  if (action === 'time') {
    return send(ws, { type: 'rpc-response', id, data: { serverTime: Date.now() } });
  }
  if (action === 'slow') {
    const delay = typeof payload?.delay === 'number' ? payload.delay : 5000;
    setTimeout(() => send(ws, { type: 'rpc-response', id, data: { after: delay, echo: payload } }), delay);
    return;
  }
  if (action === 'never') {
    return; // 永不响应 → 触发客户端「超时推送」超时
  }
  send(ws, { type: 'rpc-error', id, error: 'unknown action: ' + action });
}

// 推送 ack 超时跟踪（演示「推送超时未确认」）
const pushAcks = new Map(); // id -> { acked, timer }
function trackPushAck(id, ttl) {
  const record = { acked: false };
  record.timer = setTimeout(() => {
    if (!record.acked) {
      broadcastToAll({ type: 'push-timeout', id, note: `推送 ${id} 在 ${ttl}ms 内未被确认（超时）` });
    }
    pushAcks.delete(id);
  }, ttl);
  pushAcks.set(id, record);
}
function onAck(id) {
  const record = pushAcks.get(id);
  if (record) {
    record.acked = true;
    clearTimeout(record.timer);
    pushAcks.delete(id);
    broadcastToAll({ type: 'push-acked', id });
  }
}

wss.on('connection', (ws) => {
  clients.add(ws);
  const clientId = 'c-' + Math.random().toString(36).slice(2, 8);
  send(ws, { type: 'welcome', clientId, serverTime: Date.now() });

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    switch (msg.type) {
      case 'subscribe':
        subscribe(ws, msg.topic);
        send(ws, { type: 'subscribed', topic: msg.topic });
        break;
      case 'unsubscribe':
        unsubscribe(ws, msg.topic);
        send(ws, { type: 'unsubscribed', topic: msg.topic });
        break;
      case 'ping':
        send(ws, { type: 'pong', ts: msg.ts });
        break;
      case 'pong':
        break;
      case 'rpc':
        handleRpc(ws, msg);
        break;
      case 'ack':
        onAck(msg.id);
        break;
      case 'broadcast':
        broadcastToTopic(msg.topic, { type: 'message', topic: msg.topic, data: msg.data, ts: Date.now() });
        break;
      case 'server-push': {
        const id = msg.id || 'push-' + Date.now();
        const ttl = msg.ttl || 3000;
        if (msg.requireAck) trackPushAck(id, ttl);
        broadcastToAll({
          type: 'push',
          id,
          title: msg.title || '服务器推送',
          body: msg.body || '',
          requireAck: !!msg.requireAck,
          ttl,
          ts: Date.now(),
        });
        break;
      }
      default:
        send(ws, { type: 'rpc-error', id: msg.id, error: 'unknown type: ' + msg.type });
    }
  });

  ws.on('close', () => {
    clients.delete(ws);
    unsubscribeAll(ws);
  });
  ws.on('error', () => {});
});

// 周期「新闻」推送：订阅 news 主题即可看到实时流（无人订阅时不广播）
setInterval(() => {
  broadcastToTopic('news', {
    type: 'message',
    topic: 'news',
    data: { text: '服务器实时推送 - ' + new Date().toLocaleTimeString('zh-CN'), seq: Date.now() },
    ts: Date.now(),
  });
}, 5000);

server.listen(PORT, () => {
  console.log('[websocket-subscribe-sdk-demo] 已启动: http://localhost:' + PORT);
  console.log('  打开多个标签页访问同一地址即可看到「选主」效果');
});
